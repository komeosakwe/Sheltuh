-- Account deletion, 2 of 2: the outbox's part (docs/architecture.md,
-- "Account deletion"). 1 of 2 is 20270101000000_account_deletion.sql: the
-- log, the functions and the indexes.
--
-- Two files for the reason 20261227000000_host_sale_emails.sql gives: the
-- first builds an index on public.orders, this one locks
-- private.email_outbox, and a payment and private.finish_email_job each
-- write both, so one file locking both could deadlock with them. Commit the
-- first before running this one. Needs the outbox as last changed by
-- 20261227000000_host_sale_emails.sql; nothing of the first file.
--
--   * private.email_outbox.account_deleted_email and kind `account_deleted`:
--     the note that confirms a deletion ("Your Sheltüh account is deleted"),
--     queued by private.delete_account in the deletion's own transaction,
--     only for a confirmed address. The account is gone by then, so the job
--     carries the address itself: the one place it is held. The app clears
--     it as soon as the note is sent (lib/server/email-outbox.ts), and
--     private.purge_account_deletions deletes the job 7 days after it was
--     queued, sent or not (lib/retention.ts ACCOUNT_DELETED_EMAIL_DAYS). No
--     other key: nothing it could refer to still exists.
--     The outbox's two kind checks are wrapped, not retyped, as the host
--     sale file did: `account_deleted` has its own rule, and every other
--     kind keeps whatever rule the database has now, plus
--     account_deleted_email null. A later file that retypes the checks must
--     include `account_deleted`.
--   * email_outbox_account_deleted_idx (created_at) where kind =
--     'account_deleted': the purge's range. Also what the app looks for to
--     tell this file is applied (lib/server/handlers/account-deletion.ts).
--
-- Locks: run it off-peak, as one query. It locks private.email_outbox (reads
-- and writes wait) for as long as it takes to check and index it. It waits at
-- most 5 seconds for the lock: on "lock timeout" (or a deadlock) nothing was
-- changed, so run it again.
--
-- Additive: no app release queues an `account_deleted` job without the first
-- file's function, and private.lease_outbox_jobs leases a kind outside its
-- allowlist only when asked for it by name.
-- Reversible, not destructive: delete the `account_deleted` jobs, restore the
-- two kind checks as 20261227000000_host_sale_emails.sql left them, and drop
-- the column (its index goes with it).

set local lock_timeout = '5s';

alter table private.email_outbox
  add column account_deleted_email text check (char_length(account_deleted_email) <= 320);

do $$
declare
  v_kinds text;
  v_keys text;
begin
  select pg_get_expr(c.conbin, c.conrelid) into strict v_kinds from pg_constraint c
   where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_check';
  select pg_get_expr(c.conbin, c.conrelid) into strict v_keys from pg_constraint c
   where c.conrelid = 'private.email_outbox'::regclass and c.conname = 'email_outbox_kind_key';
  execute format(
    $sql$alter table private.email_outbox
      drop constraint email_outbox_kind_check,
      add constraint email_outbox_kind_check check (kind = 'account_deleted' or (%s)),
      drop constraint email_outbox_kind_key,
      add constraint email_outbox_kind_key check (
        case when kind = 'account_deleted'
             then order_id is null and waitlist_entry_id is null and follow_id is null and event_id is null
                  and organiser_id is null and payment_exception_id is null and ops_event_id is null
                  and onboarding_id is null and reminder_id is null and message_recipient_id is null
                  and ticket_transfer_id is null and host_sale_event_id is null
             else account_deleted_email is null and (%s) end)$sql$,
    v_kinds, v_keys);
end;
$$;

create index email_outbox_account_deleted_idx on private.email_outbox (created_at) where kind = 'account_deleted';
