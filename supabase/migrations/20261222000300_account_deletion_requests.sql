-- Host account deletion requests (docs/architecture.md, "Account deletion",
-- "Host requests"). A host (an account whose organiser has a Stripe account
-- or any event: private.delete_account answers `host` for it) can't delete
-- itself; it asks from the delete page or the app (POST
-- /api/me/account-deletion), and support closes the host page and then runs
-- private.complete_account_deletion, which deletes the account only while
-- the request is still open (docs/supabase-setup.md, "Host deletion
-- requests"). Ported from PR #130 (20261206000000_account_deletion_requests.sql
-- and 20261207000000_account_deletion_followups.sql, never applied), with
-- three changes: a request is for host accounts only;
-- complete_account_deletion calls delete_account (whose foreign key closes
-- the request) rather than closing it itself; and the admins are emailed
-- about new requests through the outbox.
--
--   * private.account_deletion_requests: one row per request. user_id
--     (`on delete set null`), status `open` (waiting for support),
--     `completed` (the account was deleted) or `withdrawn` (cancelled by the
--     person, or by support), requested_at, resolved_at (null exactly while
--     open). No email, name or free text: support reads them from auth.users
--     and the organiser when it works the request. At most one open request
--     per account (account_deletion_requests_open_key), and an open one
--     always names its account (account_deletion_requests_open_has_user).
--     Rows are kept: a closed one is the record that the request was dealt
--     with, and once the account is deleted it holds nothing about anyone.
--     A withdrawn one keeps its account id while the account exists (the
--     24-hour re-email check below reads it), and loses it with the account.
--   * account_deletion_requests_guard (BEFORE UPDATE trigger):
--       - an open request whose user_id is nulled (the account deleted, by
--         delete_account or any other way) becomes `completed`, resolved now,
--         so no deletion is ever blocked by an open request (delete_account
--         has no exception block, and the check would otherwise refuse the
--         foreign key's set null);
--       - a closed request stays closed, as it closed (status and
--         resolved_at); requested_at never changes; user_id only ever
--         becomes null;
--       - an open request that closes drops its admin email if that's still
--         waiting (`pending`): nothing to tell them any more. One being sent
--         is left to the sender, which checks the request is still open.
--   * private.request_account_deletion(p_user_id, p_limit, p_window): the
--     account's request, in one transaction. lock_timeout 5 seconds for the
--     transaction, as delete_account (55P03, the API's 503 `try_again`).
--     Key-share-locks the account first (a deletion, which locks it for
--     update, waits for this call or this call for it); 'user_unavailable' when it's gone; 'admin' for an
--     admin (never deleted this way); 'not_host' unless it's a host by
--     delete_account's own rule (they delete it themselves); 'exists' with
--     the open request's time when there's one; 'rate_limited' past
--     p_limit new requests per p_window (private.take_rate_limit, bucket
--     `account_deletion_requests`, taken only for a new request, so
--     re-asking never uses it up); else a new open request, 'requested' with
--     its time, and its admin email job unless either
--       - the account withdrew a request in the last 24 hours (a
--         request-cancel-request loop emails the admins once a day at most;
--         the request is in the queue either way), or
--       - 20 have been queued in the last 24 hours platform-wide
--         (private.take_platform_rate_limit, bucket
--         `account_deletion_request_emails`, as the ops alerts cap theirs:
--         taken only for an email about to be queued).
--     ON CONFLICT on the open key makes two concurrent calls one request; a
--     request closed between its insert attempt and its read is retried, and
--     a third such miss is a 40001 the API answers 503 `try_again`.
--   * private.withdraw_account_deletion(p_user_id): the person's "Cancel
--     request" (POST /api/me/account-deletion/cancel), and support's: the
--     open request becomes `withdrawn`. 'withdrawn', or 'none' when there was
--     no open one (idempotent). lock_timeout 5 seconds, as above.
--   * private.complete_account_deletion(p_user_id): support's last step,
--     once the host page is closed. lock_timeout 5 seconds; locks the account
--     for update first (as delete_account), then the open request for
--     update, so a cancel either commits first (then 'not_requested',
--     nothing deleted) or waits and finds nothing open. 'gone' when the
--     account doesn't exist; 'not_requested' when it has no open request
--     (cancelled, or never asked: nothing changed); else delete_account's
--     own answer and email ('deleted', which completes the request through
--     the foreign key; 'host' while something is still behind the organiser;
--     'admin').
--   * private.email_outbox kind `account_deletion_request`: the admins'
--     "a host asked to delete their account" email, keyed on the new column
--     account_deletion_request_id (at most one job per request, ever;
--     deleted with the request, which never is). Sent to
--     ADMIN_NOTIFY_EMAILS, else every admin account, like the review emails.
--     At most one a day per account and 20 a day in all (above).
--     private.lease_outbox_jobs is not changed:
--     without a kind it leases only its allowlist, so a previous release
--     never takes this one; this release asks for it by name. Both outbox
--     kind checks are redefined from 20261203000000_ticket_transfers.sql with
--     the new kind and column.
--
-- Locks, in order: the account (key share; delete_account and
-- complete_account_deletion take it for update), then the account's
-- allowance row, then the request (its insert and the open key), then the
-- platform email allowance row, then the outbox. withdraw is a single
-- conditional update of the request alone; complete_account_deletion locks
-- the request after the account, and delete_account reaches it through the
-- foreign key's set null after it holds the account, and the trigger then
-- writes the outbox. Nothing takes them the other way round.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated; every function pins its search_path, isn't security definer
-- and has execute revoked from PUBLIC, anon and authenticated. Only the API
-- (lib/server/handlers/account-deletion.ts) and support (the SQL editor) use
-- them. Needs the UPDATE privilege on auth.users (the key share lock), as
-- 20261203000000_ticket_transfers.sql and 20261222000200_account_deletion.sql
-- already do.
--
-- Additive: a new table, four functions, a trigger, a new outbox column and
-- kind; no existing data changes. The previous app calls none of it. Apply
-- it before deploying the app (the delete page's GET reads the table, and the
-- request routes call the functions). The outbox constraint swap takes
-- ACCESS EXCLUSIVE on private.email_outbox and checks every row, so ticket
-- emails (and the orders that queue them) wait. The site is live: run it
-- off-peak.
-- Reversible, not destructive before the first request: restore the two
-- outbox checks from 20261203000000_ticket_transfers.sql (once no job is of
-- the new kind), drop the column, the three functions, the trigger and its
-- function, and the table. After that, dropping the table loses the
-- requests: work the open ones first.

-- The site is live: every lock this file needs is waited for at most 5
-- seconds, so it never queues checkouts behind it. Past that it fails with
-- 55P03 and, run as one query (one transaction), changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The requests
-- ---------------------------------------------------------------------------

create table private.account_deletion_requests (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'completed', 'withdrawn')),
  requested_at timestamptz not null default now(),
  -- When it was completed or withdrawn; null exactly while it's open.
  resolved_at timestamptz,
  constraint account_deletion_requests_resolved_when_closed check ((status = 'open') = (resolved_at is null)),
  constraint account_deletion_requests_open_has_user check (status <> 'open' or user_id is not null)
);

-- One open request per account. Also the lookup of it (the preview, the
-- request, the cancel, complete_account_deletion).
create unique index account_deletion_requests_open_key on private.account_deletion_requests (user_id)
  where status = 'open';

-- The auth.users foreign key's set null (its `user_id = $1` implies the
-- predicate, so it can use this; the partial open key above can't serve it),
-- and request_account_deletion's "withdrawn in the last 24 hours" check.
create index account_deletion_requests_user_idx on private.account_deletion_requests (user_id)
  where user_id is not null;

-- Support's queue, oldest first.
create index account_deletion_requests_queue_idx on private.account_deletion_requests (requested_at)
  where status = 'open';

alter table private.account_deletion_requests enable row level security;
revoke all on private.account_deletion_requests from public, anon, authenticated;
revoke all on sequence private.account_deletion_requests_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The admins' email
-- ---------------------------------------------------------------------------

alter table private.email_outbox
  add column account_deletion_request_id bigint references private.account_deletion_requests (id) on delete cascade;

-- One job per request, ever; also the requests' cascade and the trigger's drop.
create unique index email_outbox_account_deletion_request_key on private.email_outbox (account_deletion_request_id)
  where account_deletion_request_id is not null;

-- From 20261203000000_ticket_transfers.sql, plus `account_deletion_request`
-- and account_deletion_request_id (null for every other kind).
alter table private.email_outbox
  drop constraint email_outbox_kind_check,
  add constraint email_outbox_kind_check check (
    kind in ('ticket_email', 'waitlist_available', 'organiser_new_events', 'event_review', 'organiser_review',
             'ops_alert', 'event_published', 'organiser_joined', 'onboarding', 'event_reminder', 'holder_message',
             'transfer_offer', 'transfer_accepted', 'transfer_declined', 'transfer_expired', 'transfer_ticket',
             'account_deletion_request')),
  drop constraint email_outbox_kind_key,
  -- Each kind has exactly its own key.
  add constraint email_outbox_kind_key check (
    case kind
      when 'ticket_email' then order_id is not null and waitlist_entry_id is null and follow_id is null
                               and event_id is null and organiser_id is null
                               and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                               and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                               and account_deletion_request_id is null
      when 'waitlist_available' then waitlist_entry_id is not null and order_id is null and follow_id is null
                                     and event_id is null and organiser_id is null
                                     and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                     and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                                     and account_deletion_request_id is null
      when 'organiser_new_events' then follow_id is not null and order_id is null and waitlist_entry_id is null
                                       and event_id is null and organiser_id is null
                                       and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                       and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                                       and account_deletion_request_id is null
      when 'event_review' then event_id is not null and order_id is null and waitlist_entry_id is null
                               and follow_id is null and organiser_id is null
                               and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                               and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                               and account_deletion_request_id is null
      when 'event_published' then event_id is not null and order_id is null and waitlist_entry_id is null
                                  and follow_id is null and organiser_id is null
                                  and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                  and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                                  and account_deletion_request_id is null
      when 'organiser_review' then organiser_id is not null and order_id is null and waitlist_entry_id is null
                                   and follow_id is null and event_id is null
                                   and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                   and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                                   and account_deletion_request_id is null
      when 'organiser_joined' then organiser_id is not null and order_id is null and waitlist_entry_id is null
                                   and follow_id is null and event_id is null
                                   and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                   and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                                   and account_deletion_request_id is null
      when 'onboarding' then onboarding_id is not null and order_id is null and waitlist_entry_id is null
                             and follow_id is null and event_id is null and organiser_id is null
                             and payment_exception_id is null and ops_event_id is null
                             and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
                             and account_deletion_request_id is null
      when 'event_reminder' then reminder_id is not null and order_id is null and waitlist_entry_id is null
                                 and follow_id is null and event_id is null and organiser_id is null
                                 and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                 and message_recipient_id is null and ticket_transfer_id is null
                                 and account_deletion_request_id is null
      when 'holder_message' then message_recipient_id is not null and order_id is null and waitlist_entry_id is null
                                 and follow_id is null and event_id is null and organiser_id is null
                                 and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                 and reminder_id is null and ticket_transfer_id is null
                                 and account_deletion_request_id is null
      when 'transfer_offer' then ticket_transfer_id is not null and order_id is null and waitlist_entry_id is null
                                 and follow_id is null and event_id is null and organiser_id is null
                                 and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                 and reminder_id is null and message_recipient_id is null
                                 and account_deletion_request_id is null
      when 'transfer_accepted' then ticket_transfer_id is not null and order_id is null and waitlist_entry_id is null
                                    and follow_id is null and event_id is null and organiser_id is null
                                    and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                    and reminder_id is null and message_recipient_id is null
                                    and account_deletion_request_id is null
      when 'transfer_declined' then ticket_transfer_id is not null and order_id is null and waitlist_entry_id is null
                                    and follow_id is null and event_id is null and organiser_id is null
                                    and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                    and reminder_id is null and message_recipient_id is null
                                    and account_deletion_request_id is null
      when 'transfer_expired' then ticket_transfer_id is not null and order_id is null and waitlist_entry_id is null
                                   and follow_id is null and event_id is null and organiser_id is null
                                   and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                   and reminder_id is null and message_recipient_id is null
                                   and account_deletion_request_id is null
      when 'transfer_ticket' then ticket_transfer_id is not null and order_id is null and waitlist_entry_id is null
                                  and follow_id is null and event_id is null and organiser_id is null
                                  and payment_exception_id is null and ops_event_id is null and onboarding_id is null
                                  and reminder_id is null and message_recipient_id is null
                                  and account_deletion_request_id is null
      when 'account_deletion_request' then account_deletion_request_id is not null and order_id is null
                                           and waitlist_entry_id is null and follow_id is null and event_id is null
                                           and organiser_id is null and payment_exception_id is null
                                           and ops_event_id is null and onboarding_id is null and reminder_id is null
                                           and message_recipient_id is null and ticket_transfer_id is null
      else (payment_exception_id is not null) <> (ops_event_id is not null)
           and order_id is null and waitlist_entry_id is null and follow_id is null
           and event_id is null and organiser_id is null and onboarding_id is null
           and reminder_id is null and message_recipient_id is null and ticket_transfer_id is null
           and account_deletion_request_id is null end);

-- ---------------------------------------------------------------------------
-- The guard
-- ---------------------------------------------------------------------------

create function private.account_deletion_requests_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.requested_at is distinct from old.requested_at then
    raise exception 'account_deletion_requests: requested_at never changes' using errcode = '23514';
  end if;
  if new.user_id is distinct from old.user_id and new.user_id is not null then
    raise exception 'account_deletion_requests: user_id only ever becomes null' using errcode = '23514';
  end if;

  if old.status = 'open' then
    -- The account was deleted (the foreign key's set null): the request is done.
    if new.user_id is null then
      new.status := 'completed';
      new.resolved_at := coalesce(new.resolved_at, now());
    end if;
    -- Closing: the admins' email is moot if it hasn't gone yet.
    if new.status <> 'open' then
      delete from private.email_outbox j where j.account_deletion_request_id = old.id and j.status = 'pending';
    end if;
  elsif new.status is distinct from old.status or new.resolved_at is distinct from old.resolved_at then
    raise exception 'account_deletion_requests: a closed request stays closed' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger account_deletion_requests_guard
  before update on private.account_deletion_requests
  for each row execute function private.account_deletion_requests_guard();

-- ---------------------------------------------------------------------------
-- Asking, and cancelling
-- ---------------------------------------------------------------------------

create function private.request_account_deletion(
  p_user_id uuid,
  p_limit integer,
  p_window interval,
  out result text,
  out requested_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_role text;
  v_id bigint;
  v_allowed boolean := false;
begin
  if p_user_id is null then
    raise exception 'request_account_deletion: p_user_id is required' using errcode = '22023';
  end if;

  -- A lock that isn't coming fails fast (55P03: the API's 503 `try_again`), for this transaction only.
  perform set_config('lock_timeout', '5s', true);

  -- The account first: a deletion (for update) waits for this call, or this call for it.
  select u.raw_app_meta_data ->> 'role' into v_role
    from auth.users u
   where u.id = p_user_id
     for key share;
  if not found then
    result := 'user_unavailable';
    return;
  end if;
  if v_role = 'admin' then
    result := 'admin';
    return;
  end if;

  -- A host by delete_account's rule: a Stripe account or any event (drafts included).
  if not exists (
    select 1 from public.organisers o
     where o.owner_user_id = p_user_id
       and (o.stripe_account_id is not null or exists (select 1 from public.events e where e.organiser_id = o.id))
  ) then
    result := 'not_host';
    return;
  end if;

  for attempt in 1 .. 3 loop
    select r.requested_at into request_account_deletion.requested_at
      from private.account_deletion_requests r
     where r.user_id = p_user_id and r.status = 'open';
    if found then
      result := 'exists';
      return;
    end if;

    -- Only a new request uses the allowance, once per call.
    if not v_allowed then
      if not private.take_rate_limit(p_user_id, 'account_deletion_requests', p_limit, p_window) then
        result := 'rate_limited';
        requested_at := null;
        return;
      end if;
      v_allowed := true;
    end if;

    insert into private.account_deletion_requests (user_id) values (p_user_id)
    on conflict (user_id) where status = 'open' do nothing
    returning id, account_deletion_requests.requested_at into v_id, request_account_deletion.requested_at;
    if v_id is not null then
      -- The admins' email, unless this account withdrew one in the last 24 hours (the request is in the queue
      -- either way), or 20 have gone out platform-wide in that time (the cap taken only for an email queued now).
      if not exists (
           select 1 from private.account_deletion_requests r
            where r.user_id = p_user_id and r.status = 'withdrawn' and r.resolved_at > now() - interval '24 hours'
         )
         and private.take_platform_rate_limit('account_deletion_request_emails', 20, interval '24 hours') then
        insert into private.email_outbox (kind, account_deletion_request_id) values ('account_deletion_request', v_id);
      end if;
      result := 'requested';
      return;
    end if;
    -- Another call's request got there first; it may have closed again before the read above. Read again.
  end loop;

  raise exception 'request_account_deletion: the open request kept changing' using errcode = '40001';
end;
$$;

create function private.withdraw_account_deletion(p_user_id uuid) returns text
language plpgsql
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'withdraw_account_deletion: p_user_id is required' using errcode = '22023';
  end if;
  -- As request_account_deletion: a lock that isn't coming (complete_account_deletion holding the request while it
  -- deletes the account) fails fast, 55P03, the API's 503 `try_again`.
  perform set_config('lock_timeout', '5s', true);
  update private.account_deletion_requests r
     set status = 'withdrawn', resolved_at = now()
   where r.user_id = p_user_id and r.status = 'open';
  return case when found then 'withdrawn' else 'none' end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Support's last step
-- ---------------------------------------------------------------------------

-- Deletes the account only while its request is open: a host who cancelled
-- (or never asked) is never deleted by support's runbook. Answers as
-- delete_account, plus 'not_requested'.
create function private.complete_account_deletion(p_user_id uuid, out result text, out email text)
language plpgsql
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'complete_account_deletion: p_user_id is required' using errcode = '22023';
  end if;

  -- A lock that isn't coming fails fast (55P03), for this transaction only.
  perform set_config('lock_timeout', '5s', true);

  -- The account first, for update, as delete_account (which takes it again, already held): a request waits for
  -- this transaction, or this for it.
  perform 1 from auth.users u where u.id = p_user_id for update;
  if not found then
    result := 'gone';
    return;
  end if;

  -- Then its open request: a cancel that committed first leaves none (re-checked once its lock is released);
  -- one that comes later waits for this transaction and then finds none open.
  perform 1 from private.account_deletion_requests r where r.user_id = p_user_id and r.status = 'open' for update;
  if not found then
    result := 'not_requested';
    return;
  end if;

  select d.result, d.email into complete_account_deletion.result, complete_account_deletion.email
    from private.delete_account(p_user_id) d;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.account_deletion_requests_guard() from public, anon, authenticated;
revoke all on function private.request_account_deletion(uuid, integer, interval) from public, anon, authenticated;
revoke all on function private.withdraw_account_deletion(uuid) from public, anon, authenticated;
revoke all on function private.complete_account_deletion(uuid) from public, anon, authenticated;

reset lock_timeout;
