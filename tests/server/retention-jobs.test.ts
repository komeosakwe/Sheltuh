import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/db";
import { runPayoutsCron } from "@/lib/server/handlers/payouts";
import { checkRetentionJobs, RETENTION_JOBS, RETENTION_OVERDUE_INTERVALS, watchRetentionJobs } from "@/lib/server/retention-jobs";
import { CRON_SECRET, OPS_ALERT_EMAIL, TestApi } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

/**
 * The data retention jobs (docs/schedules.md, "Supabase Cron"):
 * supabase/migrations/20261231000100_retention_jobs.sql schedules the daily
 * purges with pg_cron, and the payouts cron checks they are there and
 * running (lib/server/retention-jobs.ts). Neither does anything on a
 * database without pg_cron, which is every test database: the second half
 * stands a `cron` schema in for it, with the columns and the
 * cron.schedule(name, schedule, command) upsert the real one has.
 */
// The later ones add the account deletion log's and the event chats' purges to the first's list, and schedule them the same way.
const MIGRATIONS = [
  "20261231000100_retention_jobs.sql",
  "20270101000200_retention_jobs_account_deletions.sql",
  "20270107000100_retention_jobs_event_media.sql",
];
const MIGRATION_SQL = MIGRATIONS.map((file) => readFileSync(path.resolve(import.meta.dirname, "../../supabase/migrations", file), "utf8")).join("\n");

const cronHeaders = { authorization: `Bearer ${CRON_SECRET}` };
/** The payouts cron's answer with nothing due: its own counts, and nothing about this check. */
const IDLE_RUN = { claimed: 0, sent: 0, retrying: 0, failed: 0, held: 0, leaseLost: 0 };

/** pg_cron's tables and its named schedule, as far as the migration and the check use them. */
const FAKE_PG_CRON = [
  `create schema cron`,
  `create table cron.job (
     jobid bigint generated always as identity primary key,
     schedule text not null,
     command text not null,
     nodename text not null default 'localhost',
     nodeport integer not null default 5432,
     database text not null default current_database(),
     username text not null default current_user,
     active boolean not null default true,
     jobname text,
     constraint jobname_username_uniq unique (jobname, username)
   )`,
  `create table cron.job_run_details (
     jobid bigint,
     runid bigint generated always as identity primary key,
     job_pid integer,
     database text,
     username text,
     command text,
     status text,
     return_message text,
     start_time timestamptz,
     end_time timestamptz
   )`,
  `create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
     insert into cron.job (jobname, schedule, command) values ($1, $2, $3)
     on conflict on constraint jobname_username_uniq do update set schedule = excluded.schedule, command = excluded.command
     returning jobid
   $$`,
];

const expectedJobs = RETENTION_JOBS.map(({ name, schedule, command }) => ({ name, schedule, command, active: true }));

describe("without pg_cron (every test database, CI's Postgres, a project without Supabase Cron)", () => {
  let api: TestApi;
  let reset: () => Promise<void>;

  beforeAll(async () => {
    // Built from every migration, this one included: it applied without pg_cron, without an error.
    const testDb = await createTestDb();
    reset = testDb.reset;
    api = new TestApi(testDb.db);
  });

  beforeEach(async () => {
    await reset();
    api = new TestApi(api.db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("the migration made its table and functions, and scheduled nothing", async () => {
    const [made] = await api.db.query<{ watch: boolean; cron: boolean; scheduled: boolean }>(
      `select to_regclass('private.retention_job_watch') is not null as watch,
              to_regnamespace('cron') is not null as cron,
              private.retention_jobs_scheduled() as scheduled`,
    );
    expect(made).toEqual({ watch: true, cron: false, scheduled: false });
  });

  it("the list in the database is the list the app checks", async () => {
    const listed = await api.db.query<{ name: string; schedule: string; command: string }>(
      `select job_name as name, schedule, command from private.retention_jobs()`,
    );
    expect(listed).toEqual(RETENTION_JOBS.map(({ name, schedule, command }) => ({ name, schedule, command })));
    // Every job runs a purge that exists, daily, and no two share a minute.
    for (const job of RETENTION_JOBS) {
      expect(job.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
      expect(job.intervalHours).toBe(24);
      const fn = /^select private\.(purge_[a-z_]+)\(\)$/.exec(job.command)?.[1];
      const [found] = await api.db.query(
        `select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = $1`,
        [fn],
      );
      expect(found, job.command).toBeDefined();
    }
    expect(new Set(RETENTION_JOBS.map((job) => job.schedule)).size).toBe(RETENTION_JOBS.length);
  });

  it("every purge function in the schema has a job", async () => {
    const purges = await api.db.query<{ fn: string }>(
      `select distinct p.proname as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname like 'purge\\_%' order by 1`,
    );
    expect(purges.map(({ fn }) => `select private.${fn}()`).sort()).toEqual(RETENTION_JOBS.map((job) => job.command).sort());
  });

  it("the table has RLS on, no policies and no client grants; the functions pin search_path, aren't security definer and aren't executable by clients", async () => {
    const [table] = await api.db.query<{ rls: boolean; policies: number; grants: number }>(
      `select c.relrowsecurity as rls,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              (select count(*)::int from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                where a.grantee = 0 or a.grantee in ('anon'::regrole, 'authenticated'::regrole)) as grants
         from pg_class c where c.oid = 'private.retention_job_watch'::regclass`,
    );
    expect(table).toEqual({ rls: true, policies: 0, grants: 0 });
    const functions = await api.db.query<{ fn: string; definer: boolean; pinned: boolean; client: boolean }>(
      `select p.proname as fn, p.prosecdef as definer,
              exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') as pinned,
              (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0)) as client
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname in ('retention_jobs', 'retention_jobs_scheduled') order by 1`,
    );
    expect(functions).toEqual([
      { fn: "retention_jobs", definer: false, pinned: true, client: false },
      { fn: "retention_jobs_scheduled", definer: false, pinned: true, client: false },
    ]);
  });

  it("the check does nothing: nothing to read, nothing written, no problems", async () => {
    expect(await checkRetentionJobs(api.db)).toEqual({ available: false, problems: [] });
    expect(await api.db.query(`select 1 from private.retention_job_watch`)).toEqual([]);
  });

  it("the payouts cron runs as before: its counts, no alert, no email", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await api.call(runPayoutsCron, { headers: cronHeaders });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(IDLE_RUN);
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(await api.db.query(`select 1 from private.platform_rate_limits where bucket like 'ops_notice:%'`)).toEqual([]);
  });
});

describe("with pg_cron", () => {
  let api: TestApi;
  let db: Db;
  let reset: () => Promise<void>;
  let applyMigration: () => Promise<void>;

  beforeAll(async () => {
    // The database as it is before these migrations, with pg_cron (the stand-in) enabled; then the two, in order.
    const testDb = await createTestDb({ without: MIGRATIONS });
    db = testDb.db;
    reset = testDb.reset;
    applyMigration = testDb.applyMissing;
    for (const statement of FAKE_PG_CRON) await db.query(statement);
    await applyMigration();
  });

  beforeEach(async () => {
    await reset();
    await db.query(`truncate cron.job_run_details`);
    await db.query(`update cron.job set active = true`);
    // As the migration leaves them, whatever the test before did.
    await applyMigration();
    api = new TestApi(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const jobs = () =>
    db.query<{ jobid: string; name: string; schedule: string; command: string; active: boolean }>(
      // By the number, not the text the id is read as (each upsert uses up an id: "12" sorts before "2").
      `select j.jobid::text as jobid, j.jobname as name, j.schedule, j.command, j.active from cron.job j order by j.jobid`,
    );

  /** A run of `name` that ended `hoursAgo` hours ago. */
  const ran = (name: string, status: "succeeded" | "failed", hoursAgo: number) =>
    db.query(
      `insert into cron.job_run_details (jobid, command, status, start_time, end_time)
       select jobid, command, $2, now() - make_interval(secs => $3 * 3600 + 2), now() - make_interval(secs => $3 * 3600)
         from cron.job where jobname = $1`,
      [name, status, hoursAgo],
    );

  /** As if the check first saw every job scheduled `hoursAgo` hours ago. */
  const firstSeen = async (hoursAgo: number) => {
    await checkRetentionJobs(db);
    await db.query(`update private.retention_job_watch set first_seen_at = now() - make_interval(hours => $1)`, [hoursAgo]);
  };

  const overdueHours = RETENTION_JOBS[0].intervalHours * RETENTION_OVERDUE_INTERVALS;

  describe("the migration", () => {
    it("schedules every job by name, on its schedule, with its command", async () => {
      expect((await jobs()).map(({ name, schedule, command, active }) => ({ name, schedule, command, active }))).toEqual(expectedJobs);
      const [row] = await db.query<{ done: boolean }>(`select private.retention_jobs_scheduled() as done`);
      expect(row.done).toBe(true);
    });

    it("run again it changes nothing: the same jobs, with the same ids", async () => {
      const before = await jobs();
      await applyMigration();
      await applyMigration();
      expect(await jobs()).toEqual(before);
    });

    it("takes over a job made by hand under the same name, and puts back one that was removed", async () => {
      const before = await jobs();
      await db.query(`update cron.job set schedule = '0 0 * * 0', command = 'select private.purge_social_data();' where jobname = 'purge-social-data'`);
      await db.query(`delete from cron.job where jobname = 'purge-analytics'`);
      expect((await db.query<{ done: boolean }>(`select private.retention_jobs_scheduled() as done`))[0].done).toBe(false);

      await applyMigration();
      const after = await jobs();
      expect(after.map(({ name, schedule, command, active }) => ({ name, schedule, command, active })).sort((a, b) => a.name.localeCompare(b.name))).toEqual(
        [...expectedJobs].sort((a, b) => a.name.localeCompare(b.name)),
      );
      // Updated in place: its id, and so its run history, is kept.
      expect(after.find((job) => job.name === "purge-social-data")!.jobid).toBe(before.find((job) => job.name === "purge-social-data")!.jobid);
      expect((await db.query<{ done: boolean }>(`select private.retention_jobs_scheduled() as done`))[0].done).toBe(true);
    });

    it("leaves other jobs alone", async () => {
      await db.query(`select cron.schedule('refresh-trending', '*/15 * * * *', 'select private.refresh_trending()')`);
      await applyMigration();
      const names = (await jobs()).map((job) => job.name);
      expect(names).toContain("refresh-trending");
      expect(names).toHaveLength(RETENTION_JOBS.length + 1);
      await db.query(`delete from cron.job where jobname = 'refresh-trending'`);
    });

    it("a job switched off doesn't count as scheduled", async () => {
      await db.query(`update cron.job set active = false where jobname = 'purge-operational-data'`);
      expect((await db.query<{ done: boolean }>(`select private.retention_jobs_scheduled() as done`))[0].done).toBe(false);
    });

    it("its text never drops, truncates or deletes anything", () => {
      const statements = MIGRATION_SQL.replace(/^\s*--.*$/gm, "");
      expect(statements).not.toMatch(/\b(drop|truncate|delete)\b/i);
      expect(statements).not.toMatch(/security\s+definer/i);
    });
  });

  describe("the check", () => {
    it("jobs just scheduled, with no run yet, are fine, and are remembered from now", async () => {
      expect(await checkRetentionJobs(db)).toEqual({ available: true, problems: [] });
      const watched = await db.query<{ job_name: string; fresh: boolean }>(
        `select job_name, first_seen_at > now() - interval '1 minute' as fresh from private.retention_job_watch order by 1`,
      );
      expect(watched).toEqual(RETENTION_JOBS.map((job) => ({ job_name: job.name, fresh: true })).sort((a, b) => a.job_name.localeCompare(b.job_name)));
    });

    it("a job that succeeded within twice its interval is fine, however long it has been scheduled", async () => {
      await firstSeen(24 * 400);
      for (const job of RETENTION_JOBS) await ran(job.name, "succeeded", overdueHours - 1);
      expect(await checkRetentionJobs(db)).toEqual({ available: true, problems: [] });
    });

    it("a job whose last success is older than twice its interval is overdue, whatever failed since", async () => {
      await firstSeen(24 * 400);
      await ran("purge-social-data", "succeeded", 1);
      await ran("purge-analytics", "succeeded", overdueHours + 1);
      await ran("purge-analytics", "failed", 2);
      await ran("purge-operational-data", "succeeded", 5);
      await ran("purge-account-deletions", "succeeded", 5);
      await ran("purge-event-media", "succeeded", 5);
      expect(await checkRetentionJobs(db)).toEqual({ available: true, problems: [{ name: "purge-analytics", problem: "overdue" }] });
    });

    it("a job that has never run is overdue only once it has been scheduled for twice its interval", async () => {
      await firstSeen(overdueHours - 1);
      expect((await checkRetentionJobs(db)).problems).toEqual([]);
      await firstSeen(overdueHours + 1);
      expect((await checkRetentionJobs(db)).problems).toEqual(RETENTION_JOBS.map((job) => ({ name: job.name, problem: "overdue" })));
    });

    it("another job's success doesn't count for this one", async () => {
      await firstSeen(24 * 30);
      await ran("purge-social-data", "succeeded", 1);
      expect((await checkRetentionJobs(db)).problems).toEqual([
        { name: "purge-analytics", problem: "overdue" },
        { name: "purge-operational-data", problem: "overdue" },
        { name: "purge-account-deletions", problem: "overdue" },
        { name: "purge-event-media", problem: "overdue" },
      ]);
    });

    it("a job that is gone is missing; one switched off is inactive; one edited is changed", async () => {
      await firstSeen(24 * 30);
      for (const job of RETENTION_JOBS) await ran(job.name, "succeeded", 1);
      await db.query(`delete from cron.job where jobname = 'purge-social-data'`);
      await db.query(`update cron.job set active = false where jobname = 'purge-analytics'`);
      await db.query(`update cron.job set schedule = '0 0 1 * *' where jobname = 'purge-operational-data'`);
      expect((await checkRetentionJobs(db)).problems).toEqual([
        { name: "purge-social-data", problem: "missing" },
        { name: "purge-analytics", problem: "inactive" },
        { name: "purge-operational-data", problem: "changed" },
      ]);
    });

    it("a job that went and came back starts its wait again", async () => {
      await firstSeen(24 * 30);
      await db.query(`delete from cron.job where jobname = 'purge-social-data'`);
      expect((await checkRetentionJobs(db)).problems).toContainEqual({ name: "purge-social-data", problem: "missing" });
      expect(await db.query(`select 1 from private.retention_job_watch where job_name = 'purge-social-data'`)).toEqual([]);

      await applyMigration();
      const { problems } = await checkRetentionJobs(db);
      expect(problems).not.toContainEqual({ name: "purge-social-data", problem: "overdue" });
      expect(problems).toContainEqual({ name: "purge-analytics", problem: "overdue" });
    });

    it("without the watch table (the code deployed before its migration) a job that never succeeded is overdue at once", async () => {
      const noTable: Db = {
        query: (text, params, options) =>
          text.includes("private.retention_job_watch")
            ? Promise.reject(Object.assign(new Error('relation "private.retention_job_watch" does not exist'), { code: "42P01" }))
            : db.query(text, params, options),
      };
      await ran("purge-social-data", "succeeded", 1);
      expect((await checkRetentionJobs(noTable)).problems).toEqual([
        { name: "purge-analytics", problem: "overdue" },
        { name: "purge-operational-data", problem: "overdue" },
        { name: "purge-account-deletions", problem: "overdue" },
        { name: "purge-event-media", problem: "overdue" },
      ]);
    });
  });

  describe("from the payouts cron", () => {
    it("all well: nothing is raised", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      for (const job of RETENTION_JOBS) await ran(job.name, "succeeded", 3);
      const res = await api.call(runPayoutsCron, { headers: cronHeaders });
      expect(res.status).toBe(200);
      await api.runDeferred();
      expect(api.sendEmail).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });

    it("a missing job and an overdue one: one ops notice naming both, logged, emailed once a day, and the run still answers with its counts", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await firstSeen(24 * 30);
      await ran("purge-social-data", "succeeded", 2);
      await db.query(`delete from cron.job where jobname = 'purge-operational-data'`);

      const res = await api.call(runPayoutsCron, { headers: cronHeaders });
      expect(res.status).toBe(200);
      expect(res.body).toEqual(IDLE_RUN);
      await api.runDeferred();

      expect(error).toHaveBeenCalledWith("Ops alert: Data retention jobs need a look.");
      expect(api.sendEmail).toHaveBeenCalledTimes(1);
      const [email] = api.sendEmail.mock.calls[0];
      expect(email.to).toBe(OPS_ALERT_EMAIL);
      expect(email.subject).toBe("Sheltüh ops alert: Data retention jobs need a look");
      expect(email.text).toContain("purge-operational-data: not scheduled");
      expect(email.text).toContain(`purge-analytics: no successful run in the last ${overdueHours} hours`);
      expect(email.text).not.toContain("purge-social-data:");
      expect(email.text).not.toContain("Open in Stripe");

      // The next hours' runs log it again, and email nobody.
      await api.call(runPayoutsCron, { headers: cronHeaders });
      await api.call(runPayoutsCron, { headers: cronHeaders });
      await api.runDeferred();
      expect(api.sendEmail).toHaveBeenCalledTimes(1);
      expect(error.mock.calls.filter(([line]) => line === "Ops alert: Data retention jobs need a look.")).toHaveLength(3);
    });

    it("a check that fails is logged by its error code only, and the run still answers", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const failing: Db = {
        query: (text, params, options) =>
          text.includes("from cron.job")
            ? Promise.reject(Object.assign(new Error("connection to db.internal.example lost"), { code: "08006" }))
            : db.query(text, params, options),
      };
      const res = await new TestApi(failing).call(runPayoutsCron, { headers: cronHeaders });
      expect(res.status).toBe(200);
      expect(res.body).toEqual(IDLE_RUN);
      expect(error).toHaveBeenCalledWith("Retention jobs: the check failed (08006).");
      expect(JSON.stringify(error.mock.calls)).not.toContain("db.internal.example");
    });

    it("watchRetentionJobs returns what it found, and null when it couldn't look", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      for (const job of RETENTION_JOBS) await ran(job.name, "succeeded", 3);
      expect(await watchRetentionJobs(api.deps)).toEqual({ available: true, problems: [] });
      const broken = { ...api.deps, db: { query: () => Promise.reject(new TypeError("fetch failed")) } };
      expect(await watchRetentionJobs(broken)).toBeNull();
    });
  });

  describe("pg_cron installed, but not readable or without its run history", () => {
    it("without cron.job_run_details only the schedule is judged", async () => {
      await firstSeen(24 * 30);
      await db.query(`alter table cron.job_run_details rename to job_run_details_away`);
      try {
        expect(await checkRetentionJobs(db)).toEqual({ available: true, problems: [] });
        await db.query(`delete from cron.job where jobname = 'purge-analytics'`);
        expect((await checkRetentionJobs(db)).problems).toEqual([{ name: "purge-analytics", problem: "missing" }]);
      } finally {
        await db.query(`alter table cron.job_run_details_away rename to job_run_details`);
      }
    });

    // One session, so `set role` holds for the queries that follow: PGlite only (a pool hands each query any connection).
    it.skipIf(Boolean(process.env.TEST_DATABASE_URL))("a role that can't read cron.job checks nothing, without an error", async () => {
      await db.query(`do $$ begin create role retention_reader nologin; exception when duplicate_object then null; end $$`);
      await db.query(`set role retention_reader`);
      try {
        expect(await checkRetentionJobs(db)).toEqual({ available: false, problems: [] });
      } finally {
        await db.query(`reset role`);
      }
    });
  });
});
