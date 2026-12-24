-- Account deletion (docs/architecture.md, "Account deletion"): a member
-- deletes their own account in one call (DELETE /api/me), which runs
-- private.delete_account in one statement, so one transaction. It ends with
-- `delete from auth.users`; the foreign keys (ours and Supabase Auth's) do
-- the rest. No Supabase Auth admin call, so no partial state and no new secret.
--
--   * private.account_deletions: one row per deleted account (its id and
--     when; no foreign key, so it outlives the account; no email or anything
--     else about the person). Kept 35 days (lib/retention.ts
--     ACCOUNT_DELETION_LOG_DAYS): the owner erases the people in it from
--     PostHog, and re-applies the deletions after a backup restore
--     (docs/supabase-setup.md, "Account deletion"). RLS on, no grants.
--   * private.purge_account_deletions(): deletes log rows older than 35 days.
--     Idempotent. Scheduled daily with Supabase Cron like the other purges
--     (docs/supabase-setup.md), not by this migration.
--   * private.withdraw_buyer_details(p_email): support's withdrawal runbook
--     (docs/supabase-setup.md, "Withdrawing someone's details"), its two
--     statements made one function: the name and notice stamp cleared on
--     every order bought with the address (only orders that have them, so
--     nothing is rewritten for nothing), then holder_details_withdrawn_at
--     stamped on every ticket accepted with it. Exact address, ignoring case
--     and surrounding spaces (lower(btrim(p_email)); never
--     private.email_key's folding of Gmail dots and +tags, which would reach
--     other people's rows); a blank one after trimming is refused (22023).
--     Returns how many of each it changed. Orders, then transfers.
--   * private.delete_account(p_user_id): the deletion, in this order:
--       1. lock_timeout 5 seconds, for this transaction only, so a lock that
--          isn't coming is a 55P03 the API answers 503 `try_again`.
--       2. The auth.users row, for update (the account before anything
--          else this function locks). Writes that reference the account wait
--          on it, then fail their foreign key (23503) once it's gone, instead
--          of leaving orphans. No row: 'gone'. Not every writer takes the
--          account first: one that has locked an order or a ticket transfer
--          and then waits on the account can deadlock with this function
--          (40P01); Postgres cancels one of the two, and the API answers a
--          cancelled deletion 503 `try_again` with nothing changed.
--       3. app_metadata role 'admin': 'admin', nothing written (the API's
--          admin rule, lib/server/deps.ts).
--       4. The account's organiser row, for update. A Stripe account or any
--          event (drafts included): 'host', nothing written; those go
--          through support. Otherwise (an application, pending or approved,
--          with no events and no Stripe account) it's deleted: logos,
--          covers, follows, profile edits and queued review emails cascade;
--          invite and link references are set null. Events and orders are
--          the only foreign keys into organisers that don't cascade or set
--          null, and this check has already excluded both (an order always
--          has an event of its organiser).
--       5. Only for a confirmed email (Supabase Auth's email_confirmed_at),
--          so an unconfirmed address never withdraws someone else's
--          details: withdraw_buyer_details(email), and the waitlist rows of
--          that exact address (email_key narrows to the index, then lower()
--          equality; email_key alone would also match a Gmail dot or +tag
--          variant, someone else's).
--       6. holder_details_withdrawn_at on every ticket the account accepted
--          (by accepted_user_id, before step 8 nulls it).
--       7. The log row.
--       8. delete from auth.users. Everything else of the account's
--          cascades (profile, photos, conversations, blocks, saves, follows,
--          going, rate limits, suspension, waitlist entries by user_id,
--          onboarding records) or is set null (orders keep their email and
--          amounts; tickets stay valid; offers they sent stay acceptable;
--          reports, audit actor columns and invites keep their rows; the
--          username is held 30 days by member_usernames_hold).
--       9. 'deleted', and the email if it was confirmed (for a confirmation
--          email only; never stored).
--     No exception block: an unexpected restrict foreign key raises and rolls
--     everything back (tests/server/account-deletion.test.ts checks every
--     foreign key into auth.users, and into every table its deletion
--     cascades to, is cascade or set null, except organisers.owner_user_id).
--     Not security definer: it runs as the API's role, which must be allowed
--     to DELETE from auth.users (docs/DEPLOYMENT.md, the pre-deploy check).
--   * Indexes (plain `create index`, like
--     20261205000000_member_refunded_orders_index.sql: each holds a SHARE
--     lock on its table while it builds, and until this file's transaction
--     ends, so orders, transfers and check-ins wait. The site is live: run
--     it outside peak sales, never while an event is on sale or its door is
--     open):
--       - orders_named_email_idx on orders (lower(buyer_email)) where
--         buyer_name is not null: withdraw_buyer_details's first statement,
--         on every deletion. Nothing indexes pending or failed orders by
--         email (orders_paid_email_event_idx and orders_refunded_email_idx
--         are partial on status), and only orders with a name are written.
--       - ticket_transfers_withdrawable_email_idx on ticket_transfers
--         (lower(accepted_email)) where status = 'accepted' and
--         holder_details_withdrawn_at is null: its second statement, the same
--         predicate, so withdrawn rows drop out of it.
--       - ticket_check_ins_actor_idx (actor_user_id) and
--         event_moderation_log_actor_idx (actor_id), both where not null: the
--         two biggest tables the account's set-null foreign keys scan on every
--         deletion (every scan and every moderation entry). The comment in
--         20261023000000_trending.sql ("auth.users rows are deleted only by
--         hand") no longer holds; event_curation.updated_by still needs no
--         index (one row per event at most, and only admins write it, who
--         can't delete themselves).
--
-- Access model as everywhere else: the new table has RLS on, no policies
-- and no grants to anon or authenticated; every function pins its
-- search_path, isn't security definer and has execute revoked from PUBLIC,
-- anon and authenticated.
--
-- Additive: no existing table, column, function or grant changes; the
-- previous app calls none of it. Apply it before deploying the app (its
-- DELETE /api/me and the preview call these functions).
-- Reversible, not destructive: drop the three functions, the purge, the
-- table (the log: account ids and times only) and the four indexes.
-- Deletions already made can't be undone by reverting it.

-- The site is live: every lock this file needs is waited for at most 5
-- seconds, so it never queues checkouts behind it. Past that it fails with
-- 55P03 and, run as one query (one transaction), changes nothing: run it
-- again. Reset at the end of the file.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The deletion log
-- ---------------------------------------------------------------------------

create table private.account_deletions (
  id bigint generated always as identity primary key,
  -- The deleted account's id. No foreign key: the row outlives the account.
  user_id uuid not null,
  deleted_at timestamptz not null default now()
);

-- The purge's range (rows older than 35 days); the log is read whole otherwise.
create index account_deletions_deleted_at_idx on private.account_deletions (deleted_at);

alter table private.account_deletions enable row level security;
revoke all on private.account_deletions from public, anon, authenticated;

create function private.purge_account_deletions(out account_deletions_deleted integer)
language plpgsql
set search_path = ''
as $$
begin
  delete from private.account_deletions d where d.deleted_at < now() - interval '35 days';
  get diagnostics account_deletions_deleted = row_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Withdrawing a buyer's details (support's runbook, and every deletion)
-- ---------------------------------------------------------------------------

create function private.withdraw_buyer_details(
  p_email text,
  out orders_cleared integer,
  out holdings_withdrawn integer
)
language plpgsql
set search_path = ''
as $$
declare
  -- Lower-cased, as the two indexes below hold the stored addresses; spaces pasted around it don't count.
  v_email text := lower(btrim(p_email));
begin
  if v_email is null or v_email = '' then
    raise exception 'withdraw_buyer_details: an address is required' using errcode = '22023';
  end if;

  -- orders_details_immutable allows exactly this: both columns cleared together.
  update public.orders o set buyer_name = null, details_notice_at = null
   where lower(o.buyer_email) = v_email and o.buyer_name is not null;
  get diagnostics orders_cleared = row_count;

  -- ticket_transfers_guard allows exactly this: the stamp set once, nothing else.
  update private.ticket_transfers x set holder_details_withdrawn_at = now()
   where x.status = 'accepted' and lower(x.accepted_email) = v_email and x.holder_details_withdrawn_at is null;
  get diagnostics holdings_withdrawn = row_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- The deletion
-- ---------------------------------------------------------------------------

create function private.delete_account(p_user_id uuid, out result text, out email text)
language plpgsql
set search_path = ''
as $$
declare
  v_email text;
  v_confirmed boolean;
  v_role text;
  v_organiser_id uuid;
  v_stripe_account text;
begin
  -- 1. A lock that isn't coming fails fast (55P03), for this transaction only.
  perform set_config('lock_timeout', '5s', true);

  -- 2. The account first.
  select u.email, u.email_confirmed_at is not null, u.raw_app_meta_data ->> 'role'
    into v_email, v_confirmed, v_role
    from auth.users u
   where u.id = p_user_id
     for update;
  if not found then
    result := 'gone';
    return;
  end if;

  -- 3. Admins never delete themselves.
  if v_role = 'admin' then
    result := 'admin';
    return;
  end if;

  -- 4. The organiser, if any: a host goes through support; an application with nothing behind it goes now.
  select o.id, o.stripe_account_id into v_organiser_id, v_stripe_account
    from public.organisers o
   where o.owner_user_id = p_user_id
     for update;
  if v_organiser_id is not null then
    if v_stripe_account is not null
       or exists (select 1 from public.events e where e.organiser_id = v_organiser_id) then
      result := 'host';
      return;
    end if;
    delete from public.organisers o where o.id = v_organiser_id;
  end if;

  -- 5. Effects keyed on the email, only when it's confirmed, and only for that exact address.
  if v_confirmed and v_email is not null and btrim(v_email) <> '' then
    perform private.withdraw_buyer_details(v_email);
    delete from private.event_waitlist w
     where w.email_key = private.email_key(v_email) and lower(w.email) = lower(v_email);
  end if;

  -- 6. Tickets the account accepted, by the account (step 8 nulls accepted_user_id).
  update private.ticket_transfers x set holder_details_withdrawn_at = now()
   where x.accepted_user_id = p_user_id and x.status = 'accepted' and x.holder_details_withdrawn_at is null;

  -- 7. The log.
  insert into private.account_deletions (user_id) values (p_user_id);

  -- 8. The account; everything else cascades or is set null.
  delete from auth.users u where u.id = p_user_id;

  -- 9.
  result := 'deleted';
  email := case when v_confirmed then v_email end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index orders_named_email_idx on public.orders (lower(buyer_email)) where buyer_name is not null;

create index ticket_transfers_withdrawable_email_idx on private.ticket_transfers (lower(accepted_email))
  where status = 'accepted' and holder_details_withdrawn_at is null;

create index ticket_check_ins_actor_idx on public.ticket_check_ins (actor_user_id) where actor_user_id is not null;

create index event_moderation_log_actor_idx on public.event_moderation_log (actor_id) where actor_id is not null;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.purge_account_deletions() from public, anon, authenticated;
revoke all on function private.withdraw_buyer_details(text) from public, anon, authenticated;
revoke all on function private.delete_account(uuid) from public, anon, authenticated;

reset lock_timeout;
