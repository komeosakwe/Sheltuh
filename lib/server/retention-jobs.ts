import { PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";
import { raiseOpsNotice } from "./ops-notice";

/**
 * The database's data retention jobs (docs/schedules.md, "Supabase Cron"):
 * the daily purges that delete what is past its retention period, scheduled
 * with pg_cron by supabase/migrations/20261231000100_retention_jobs.sql (and
 * 20270101000200_retention_jobs_account_deletions.sql, which adds the fourth).
 * They run inside the database, where nothing else would notice one that is
 * gone or failing, so the hourly payouts cron (handlers/payouts.ts) looks at
 * pg_cron's own tables and raises an ops notice (log, Sentry, email) when a
 * job is missing, switched off, scheduled differently, or hasn't succeeded
 * within twice its interval.
 *
 * Without pg_cron (PGlite, CI's Postgres, a project where Supabase Cron
 * isn't enabled), or when the connection's role can't read its tables, the
 * check does nothing.
 */

/** One retention job as it should be in cron.job. */
export interface RetentionJob {
  /** pg_cron's job name. */
  name: string;
  /** Its schedule (UTC). */
  schedule: string;
  /** The command it runs. */
  command: string;
  /** Hours between two runs on that schedule. */
  intervalHours: number;
}

/**
 * The jobs, exactly as private.retention_jobs() lists them (the migration
 * schedules from that list; tests/server/retention-jobs.test.ts holds the
 * two together).
 */
export const RETENTION_JOBS: readonly RetentionJob[] = [
  { name: "purge-social-data", schedule: "17 3 * * *", command: "select private.purge_social_data()", intervalHours: 24 },
  { name: "purge-analytics", schedule: "27 3 * * *", command: "select private.purge_analytics()", intervalHours: 24 },
  { name: "purge-operational-data", schedule: "37 3 * * *", command: "select private.purge_operational_data()", intervalHours: 24 },
  // Added to the list by supabase/migrations/20270101000200_retention_jobs_account_deletions.sql.
  { name: "purge-account-deletions", schedule: "47 3 * * *", command: "select private.purge_account_deletions()", intervalHours: 24 },
  // Event chats 90 days after their event (EVENT_MEDIA_KEEP_DAYS): supabase/migrations/20270107000100_retention_jobs_event_media.sql.
  { name: "purge-event-media", schedule: "57 3 * * *", command: "select private.purge_event_media()", intervalHours: 24 },
];

/** A job is overdue when it hasn't succeeded within this many of its intervals. */
export const RETENTION_OVERDUE_INTERVALS = 2;

/** How long the whole check may take: it runs at the end of the payouts cron, which has its own time limit. */
export const RETENTION_CHECK_TIMEOUT_MS = 3_000;

/** The ops notice is emailed (and Sentry told) at most this often while something is wrong; every check logs. */
export const RETENTION_ALERT_EVERY = "1 day";

/**
 * What can be wrong with a job: not in cron.job; there but switched off; there
 * with another schedule or command than the repo's; or scheduled as expected
 * with no successful run in RETENTION_OVERDUE_INTERVALS of its interval.
 */
export type RetentionJobProblem = "missing" | "inactive" | "changed" | "overdue";

export interface RetentionJobsReport {
  /** False when pg_cron's tables aren't there (or can't be read): nothing was checked. */
  available: boolean;
  problems: { name: string; problem: RetentionJobProblem }[];
}

/**
 * Whether cron.job and cron.job_run_details exist and this connection may
 * read them. By OID, so a role without USAGE on the schema gets "no" rather
 * than an error.
 */
const PROBE_SQL = `
  select coalesce(bool_or(c.relname = 'job'), false) as jobs,
         coalesce(bool_or(c.relname = 'job_run_details'), false) as runs
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'cron' and c.relname in ('job', 'job_run_details') and c.relkind in ('r', 'p', 'v')
     and has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select')`;

interface JobRow {
  name: string;
  schedule: string;
  command: string;
  active: boolean;
}

/** `db`, with every query cancelled when `signal` aborts. */
function cancellable(db: Db, signal: AbortSignal | undefined): Db {
  return signal ? { query: (text, params) => db.query(text, params, { signal }) } : db;
}

/**
 * Which of `names` have waited their whole overdue window since the check
 * first saw them scheduled (private.retention_job_watch): a job scheduled
 * minutes ago has no run yet, and isn't overdue. A job seen now for the first
 * time is recorded; one no longer scheduled is forgotten, so it starts again
 * if it comes back. Without the table (the code deployed before its
 * migration) every job counts as having waited.
 */
async function waitedJobs(db: Db, names: string[], hours: number[]): Promise<Set<string>> {
  try {
    await db.query(`delete from private.retention_job_watch where not (job_name = any($1::text[]))`, [names]);
    await db.query(
      `insert into private.retention_job_watch (job_name) select unnest($1::text[]) on conflict (job_name) do nothing`,
      [names],
    );
    const rows = await db.query<{ name: string }>(
      `select w.name
         from unnest($1::text[], $2::int[]) as w(name, hours)
         join private.retention_job_watch t on t.job_name = w.name
        where t.first_seen_at <= now() - make_interval(hours => w.hours)`,
      [names, hours],
    );
    return new Set(rows.map((row) => row.name));
  } catch (err) {
    if (pgErrorCode(err) === PG_UNDEFINED_TABLE) return new Set(names);
    throw err;
  }
}

/**
 * Looks at pg_cron's tables for each of `jobs`. Reads only, except its own
 * private.retention_job_watch rows. `signal` cancels its queries.
 */
export async function checkRetentionJobs(
  database: Db,
  options: { jobs?: readonly RetentionJob[]; signal?: AbortSignal } = {},
): Promise<RetentionJobsReport> {
  const { jobs = RETENTION_JOBS, signal } = options;
  const db = cancellable(database, signal);
  const [probe] = await db.query<{ jobs: boolean; runs: boolean }>(PROBE_SQL);
  if (!probe?.jobs) return { available: false, problems: [] };

  const rows = await db.query<JobRow>(
    `select jobname as name, schedule, command, active from cron.job where jobname = any($1::text[])`,
    [jobs.map((job) => job.name)],
  );
  const problems: RetentionJobsReport["problems"] = [];
  // Scheduled as the repo has them: the ones whose runs are worth judging.
  const sound: RetentionJob[] = [];
  for (const job of jobs) {
    const found = rows.filter((row) => row.name === job.name);
    const asExpected = found.filter((row) => row.schedule === job.schedule && row.command === job.command);
    if (found.length === 0) problems.push({ name: job.name, problem: "missing" });
    else if (asExpected.length === 0) problems.push({ name: job.name, problem: "changed" });
    else if (!asExpected.some((row) => row.active)) problems.push({ name: job.name, problem: "inactive" });
    else sound.push(job);
  }

  const present = jobs.filter((job) => rows.some((row) => row.name === job.name));
  const overdueHours = (job: RetentionJob) => job.intervalHours * RETENTION_OVERDUE_INTERVALS;
  const waited = await waitedJobs(
    db,
    present.map((job) => job.name),
    present.map(overdueHours),
  );
  // Without pg_cron's run history there is nothing to judge a run by.
  if (probe.runs && sound.length > 0) {
    const succeeded = await db.query<{ name: string }>(
      `select w.name
         from unnest($1::text[], $2::int[]) as w(name, hours)
        where exists (
          select 1 from cron.job j
            join cron.job_run_details d on d.jobid = j.jobid
           where j.jobname = w.name and d.status = 'succeeded'
             and coalesce(d.end_time, d.start_time) > now() - make_interval(hours => w.hours))`,
      [sound.map((job) => job.name), sound.map(overdueHours)],
    );
    const fine = new Set(succeeded.map((row) => row.name));
    for (const job of sound) {
      if (!fine.has(job.name) && waited.has(job.name)) problems.push({ name: job.name, problem: "overdue" });
    }
  }
  return { available: true, problems };
}

/** A problem as a line of the ops notice. */
function describeProblem(job: RetentionJob | undefined, problem: RetentionJobProblem): string {
  switch (problem) {
    case "missing":
      return "not scheduled";
    case "inactive":
      return "scheduled, but switched off";
    case "changed":
      return "scheduled with another schedule or command than the repo's";
    case "overdue":
      return `no successful run in the last ${(job?.intervalHours ?? 24) * RETENTION_OVERDUE_INTERVALS} hours`;
  }
}

/**
 * The cron's check: looks at the jobs and raises one ops notice naming every
 * job with a problem (at most once per RETENTION_ALERT_EVERY; each check that
 * finds one logs). Never throws and never takes longer than
 * RETENTION_CHECK_TIMEOUT_MS on the production driver: the run it rides on
 * has already done its work, and must still answer. Returns what it found
 * (null when the check itself failed).
 */
export async function watchRetentionJobs(deps: Deps, jobs: readonly RetentionJob[] = RETENTION_JOBS): Promise<RetentionJobsReport | null> {
  let report: RetentionJobsReport;
  try {
    report = await checkRetentionJobs(deps.db, { jobs, signal: AbortSignal.timeout(RETENTION_CHECK_TIMEOUT_MS) });
  } catch (err) {
    // The SQLSTATE or the error's name only: a driver's message can quote the connection string's host.
    console.error(`Retention jobs: the check failed (${pgErrorCode(err) ?? (err instanceof Error ? err.name : "unknown error")}).`);
    return null;
  }
  if (!report.available || report.problems.length === 0) return report;
  await raiseOpsNotice(deps, "retention-jobs", RETENTION_ALERT_EVERY, {
    title: "Data retention jobs need a look",
    lead: "A scheduled clean-up in the database is missing or hasn't finished lately, so some data may be kept longer than it should be.",
    facts: report.problems.map(({ name, problem }) => `${name}: ${describeProblem(jobs.find((job) => job.name === name), problem)}`),
    todo: [
      "Supabase, SQL editor: run supabase/migrations/20261231000100_retention_jobs.sql again (it is safe to repeat). Then: select private.retention_jobs_scheduled(); should answer true.",
      "For a job that is scheduled but not finishing: select jobid, status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;",
      "docs/schedules.md, \"Supabase Cron\", has the jobs and what each deletes.",
    ],
    area: { banner: "Data retention", status: "Data retention · Needs a look", path: "Supabase → Integrations → Cron" },
    button: { label: "Open Admin", path: "/admin" },
    raisedAt: new Date(),
  });
  return report;
}
