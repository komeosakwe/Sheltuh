-- Sale emails for hosts, 1 of 2: the outbox's part (docs/architecture.md,
-- "Sale emails"). 2 of 2 is 20261227000100_host_sales.sql: the sales, the
-- trigger on public.orders and the functions.
--
-- Two files so that neither ever holds a lock on public.orders and on
-- private.email_outbox together: a payment and private.finish_email_job each
-- write both, and one file locking both in the other order could deadlock
-- with them. Commit this one before running the next.
--
-- Sorts after 20261226000100_unpaid_order_details.sql. Needs the outbox as
-- last changed by 20261203000000_ticket_transfers.sql.
--
--   * private.email_outbox.host_sale_event_id and kind `host_sale`: the job
--     for an event's waiting sales, at most one pending or being sent per
--     event (partial unique index). The outbox's two kind checks are wrapped,
--     not retyped: `host_sale` has its own rule, and every other kind keeps
--     whatever rule the database has now, plus host_sale_event_id null. So
--     this file is safe to run after another that adds a kind; a later file
--     that retypes the checks must include `host_sale`.
--   * Indexes: email_outbox_host_sale_active_key (one live job per event) and
--     email_outbox_host_sale_event_idx (the foreign key, and an event's last
--     emails for the window and the ceiling).
--
-- Locks: run it off-peak, as one query. It locks public.events (writes wait;
-- reads don't), then private.email_outbox (reads and writes wait), in the
-- order an event's own changes take them, for as long as it takes to check
-- and index the outbox. It waits at most 5 seconds for a lock: on "lock
-- timeout" (or a deadlock) nothing was changed, so run it again.
--
-- Additive: on its own it changes nothing the app does. No app release queues
-- a `host_sale` job without the second file, and private.lease_outbox_jobs
-- leases a kind outside its allowlist only when asked for it by name.
-- Reversible, not destructive, after the second file is undone (its header):
-- delete the `host_sale` jobs, restore the two kind checks as the last file
-- before this one left them, and drop the column (its indexes go with it).

set local lock_timeout = '5s';

lock table public.events in share row exclusive mode;

alter table private.email_outbox
  add column host_sale_event_id uuid references public.events (id) on delete cascade;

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
      add constraint email_outbox_kind_check check (kind = 'host_sale' or (%s)),
      drop constraint email_outbox_kind_key,
      add constraint email_outbox_kind_key check (
        case when kind = 'host_sale'
             then host_sale_event_id is not null and order_id is null and waitlist_entry_id is null
                  and follow_id is null and event_id is null and organiser_id is null
                  and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                  and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
             else host_sale_event_id is null and (%s) end)$sql$,
    v_kinds, v_keys);
end;
$$;

-- At most one job per event waiting or being sent.
create unique index email_outbox_host_sale_active_key on private.email_outbox (host_sale_event_id)
  where host_sale_event_id is not null and status in ('pending', 'sending');
create index email_outbox_host_sale_event_idx on private.email_outbox (host_sale_event_id, sent_at desc)
  where host_sale_event_id is not null;
