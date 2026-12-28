-- The account deletion log's purge joins the data retention jobs
-- (docs/schedules.md, "Supabase Cron").
--
-- 20261231000000_retention_jobs.sql schedules the daily purges from one list,
-- private.retention_jobs(), and the app's hourly check
-- (lib/server/retention-jobs.ts RETENTION_JOBS) reports a job that is gone or
-- failing. 20270101000000_account_deletion.sql then added a fourth purge,
-- private.purge_account_deletions() (the deletion log after 35 days, the
-- "account deleted" notes' outbox jobs after 7), which was to be scheduled by
-- hand. This file puts it on the list instead, so it is scheduled, and
-- watched, like the other three:
--
--   purge-account-deletions   47 3 * * *   select private.purge_account_deletions()
--
-- Ten minutes after the last of the others, so no two run at once. With
-- account deletion switched off (ACCOUNT_DELETION unset) the log is empty and
-- the job deletes nothing.
--
-- Same shape as the first file: private.retention_jobs() is replaced with the
-- four-job list (private.retention_jobs_scheduled() reads it, unchanged), then
-- cron.schedule(job_name, schedule, command) for each, which creates the job
-- or updates the one of that name in place (a job already made by hand under
-- this name is taken over, not duplicated). Without pg_cron nothing is
-- scheduled and nothing fails: enable Cron, then run this file again.
--
-- Security: unchanged. The function is not `security definer`, pins
-- `search_path = ''` and stays revoked from PUBLIC, anon and authenticated.
--
-- Reversible, not destructive: `select cron.unschedule('purge-account-deletions');`
-- and run 20261231000000_retention_jobs.sql again for the three-job list. No
-- data is changed by this file.

create or replace function private.retention_jobs()
returns table (job_name text, schedule text, command text)
language sql
immutable
set search_path = ''
as $$
  values
    ('purge-social-data', '17 3 * * *', 'select private.purge_social_data()'),
    ('purge-analytics', '27 3 * * *', 'select private.purge_analytics()'),
    ('purge-operational-data', '37 3 * * *', 'select private.purge_operational_data()'),
    ('purge-account-deletions', '47 3 * * *', 'select private.purge_account_deletions()')
$$;

revoke all on function private.retention_jobs() from public, anon, authenticated;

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
