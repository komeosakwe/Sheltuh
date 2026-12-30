-- Data retention jobs, scheduled from the repo (docs/schedules.md, "Supabase
-- Cron"). The three daily purges (private.purge_social_data,
-- private.purge_analytics, private.purge_operational_data) were scheduled by
-- hand in each Supabase project, one cron.schedule(...) at a time
-- (docs/supabase-setup.md). This file schedules all of them, by name, on the
-- schedules those commands used, so every project that has Supabase Cron
-- (pg_cron) gets the same jobs, and running the file again changes nothing.
--
--   * private.retention_jobs(): the jobs as (job_name, schedule, command),
--     the one list everything here reads. lib/server/retention-jobs.ts
--     RETENTION_JOBS mirrors it (tests/server/retention-jobs.test.ts holds
--     the two together). Schedules are UTC, as pg_cron reads them:
--       purge-social-data        17 3 * * *   select private.purge_social_data()
--       purge-analytics          27 3 * * *   select private.purge_analytics()
--       purge-operational-data   37 3 * * *   select private.purge_operational_data()
--     Daily is what the privacy policy's periods need (conversations 12
--     months after their last message, resolved reports after 2 years, Who's
--     Going opt-ins 30 days after the event): each purge deletes whatever is
--     past its period on the day it runs, so nothing is kept more than a day
--     over.
--   * The scheduling itself: cron.schedule(job_name, schedule, command) for
--     each, which pg_cron treats as "create, or update the job of this name"
--     (the job keeps its id and its run history). A job scheduled by hand
--     under the same name is therefore taken over in place, not duplicated.
--     A hand-made job under ANOTHER name that runs the same function is left
--     alone: it only runs the same idempotent purge a second time
--     (`select jobid, jobname, command from cron.job;`, then
--     `select cron.unschedule(<jobid>);` to remove it).
--     Without pg_cron (no `cron` schema, or no cron.schedule(text, text,
--     text): PGlite, CI's Postgres, a Supabase project where Cron hasn't
--     been enabled) nothing is scheduled and nothing fails: enable Cron
--     (Integrations → Cron), then run this file again.
--   * private.retention_jobs_scheduled(): whether every job in the list is
--     in cron.job now, active, on its schedule and with its command. False
--     without pg_cron. For the owner's check after running this file.
--   * private.retention_job_watch: when the app's hourly check
--     (lib/server/retention-jobs.ts, run by GET /api/cron/payouts) first saw
--     each job scheduled, so a job that has not had time to run yet isn't
--     reported as overdue. pg_cron records runs, not when a job was made.
--     One row per job name; no personal data.
--
-- Security: neither function is `security definer` (they run as whoever
-- calls them: the migration's role, and the server's connection); both pin
-- `search_path = ''` and are revoked from PUBLIC, anon and authenticated.
-- The table has RLS on, no policies and no client grants. The jobs run as
-- the role that scheduled them (pg_cron's `username`), which must be able
-- to run the purges: the database owner, as before.
--
-- Reversible, not destructive: `select cron.unschedule(job_name) from
-- private.retention_jobs();` (where pg_cron is installed) stops the jobs,
-- then drop the two functions and the table. No data is changed by this
-- file; the purges themselves are unchanged.

create table if not exists private.retention_job_watch (
  job_name text primary key check (char_length(job_name) between 1 and 64),
  first_seen_at timestamptz not null default now()
);

alter table private.retention_job_watch enable row level security;
revoke all on private.retention_job_watch from public, anon, authenticated;

create or replace function private.retention_jobs()
returns table (job_name text, schedule text, command text)
language sql
immutable
set search_path = ''
as $$
  values
    ('purge-social-data', '17 3 * * *', 'select private.purge_social_data()'),
    ('purge-analytics', '27 3 * * *', 'select private.purge_analytics()'),
    ('purge-operational-data', '37 3 * * *', 'select private.purge_operational_data()')
$$;

revoke all on function private.retention_jobs() from public, anon, authenticated;

-- cron.job is read through `execute`: the function has to be creatable (and
-- callable, answering false) on a database without pg_cron.
create or replace function private.retention_jobs_scheduled()
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_missing integer;
begin
  if to_regnamespace('cron') is null or to_regclass('cron.job') is null then
    return false;
  end if;
  execute $q$
    select count(*)
      from private.retention_jobs() r
     where not exists (
       select 1 from cron.job j
        where j.jobname = r.job_name and j.schedule = r.schedule and j.command = r.command and j.active)
  $q$ into v_missing;
  return v_missing = 0;
end
$$;

revoke all on function private.retention_jobs_scheduled() from public, anon, authenticated;

do $$
declare
  v_job record;
begin
  if to_regnamespace('cron') is null or to_regprocedure('cron.schedule(text,text,text)') is null then
    raise notice 'pg_cron is not enabled on this database: no retention job was scheduled.';
    return;
  end if;
  for v_job in select r.job_name, r.schedule, r.command from private.retention_jobs() r loop
    execute 'select cron.schedule($1, $2, $3)' using v_job.job_name, v_job.schedule, v_job.command;
  end loop;
end
$$;
