-- The event chat purge joins the data retention jobs (docs/schedules.md,
-- "Supabase Cron").
--
-- 20270107000000_event_chat.sql made private.purge_event_media(): every
-- event chat 90 days after its event ends (lib/event-chat-rules.ts
-- EVENT_MEDIA_KEEP_DAYS), removal markers after 2 days, the chat moderation
-- log after 2 years. This file puts it on private.retention_jobs(), so it is
-- scheduled, and watched by the app's hourly check
-- (lib/server/retention-jobs.ts RETENTION_JOBS), like the other four:
--
--   purge-event-media   57 3 * * *   select private.purge_event_media()
--
-- Ten minutes after the last of the others, so no two run at once. With event
-- chat switched off (NEXT_PUBLIC_EVENT_CHAT unset) there are no chats and the
-- job deletes nothing.
--
-- Same shape as 20270101000200_retention_jobs_account_deletions.sql:
-- private.retention_jobs() is replaced with the five-job list, then
-- cron.schedule(job_name, schedule, command) for each, which creates the job
-- or updates the one of that name in place. Without pg_cron nothing is
-- scheduled and nothing fails: enable Cron, then run this file again.
--
-- Apply it right after 20270107000000_event_chat.sql (it needs its function).
--
-- Security: unchanged. The function is not `security definer`, pins
-- `search_path = ''` and stays revoked from PUBLIC, anon and authenticated.
--
-- Reversible, not destructive: `select cron.unschedule('purge-event-media');`
-- and run 20270101000200_retention_jobs_account_deletions.sql again for the
-- four-job list. No data is changed by this file.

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
    ('purge-account-deletions', '47 3 * * *', 'select private.purge_account_deletions()'),
    ('purge-event-media', '57 3 * * *', 'select private.purge_event_media()')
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
