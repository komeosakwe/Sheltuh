-- Free checkouts honour the Idempotency-Key (docs/architecture.md, "Checkout
-- idempotency", "Free orders").
--
-- Until now only paid checkouts did (20261109000400_checkout_attempts.sql).
-- A free one ignored the key every client sends, so a request repeated after
-- a lost answer booked again (or was refused for the tickets or seats its own
-- first try had taken), and a guest was emailed a second link.
--
--   * private.checkout_attempts, three nullable columns. A free checkout's
--     attempt is a row that is 'completed' from the start: it is written in
--     the same transaction as its order, so there is no lease and never a
--     half-made one.
--       free_answer  what the checkout answered: 'placed' (a member's order,
--                    fulfilled at once) or 'confirmation_sent' (a guest's
--                    emailed link). Null for every paid attempt.
--       member_id    the account that placed a 'placed' one: only that account
--                    is given the order again (the API). A plain uuid, as
--                    order_detail_views.actor_id: the row lives 2 days.
--       link_sent_at when a guest's link was handed to the mail server: until
--                    then a repeat may send it instead (below).
--     A 'confirmation_sent' row's session_expires_at is when the link lapses.
--     Its order_id is null when the address had already had its links for the
--     hour (request_free_order's 'address_limited'): the guest is told the
--     same either way, and so a repeat must be answered the same either way.
--     client_key stays null: a free attempt isn't bound to a connection, so
--     none is recorded. Being 'completed', a free row reached by the paid functions (a ticket whose price changed between
--     two tries) is never retried, and purge_operational_data deletes it with
--     the rest without touching its order.
--   * private.place_free_order_once: private.place_free_order, or
--     place_free_seated_order when p_seat_ids is not null, once per key.
--     Returns their result, or 'existing' when the key has an attempt already
--     (free or paid): nothing is written, and the API reads the attempt to
--     answer. A refusal records nothing, so the key can be tried again.
--   * private.request_free_order_once: the same over private.request_free_order
--     and request_free_seated_order. Also 'client_address_limited', with
--     nothing written: p_client_key (the visitor's keyed IP address) has had
--     p_client_limit bookings for this email address within p_client_window.
--     A booking for an address that has used up its links is recorded too (it
--     must answer a repeat as a sent one does) but takes nothing from the
--     platform's caps, so this bounds those rows. Both are counted alike, so
--     the refusal says nothing about the address; and per address, so a
--     venue's shared connection isn't held up. Counted in
--     private.client_rate_limits, under a hash of the two. Without a
--     p_client_key, such visitors share one count per address.
--   * private.renew_free_order_link: for a repeat of a guest's booking whose
--     link was never sent (the booking was kept, but the request that made it
--     lost the database's answer or stopped): puts a new token on the pending
--     order, its 24 hours counted from now, and returns what the email needs.
--     One row of nulls when there is nothing to send. Nothing is counted: the
--     booking was, when it was made.
--   * private.claim_free_order_link: called with the token's hash just before
--     the email goes out. True for the order's current token, and false for any
--     other: a claimed link is never renewed, so that token stays the one. Each
--     token is held by a single request, so however many requests there are,
--     one email is sent, and its token is the one that works. That request can
--     claim again when the database's answer was lost. One that stops between
--     the claim and the send leaves a link marked sent that wasn't: the price
--     of never sending two.
--
-- The four functions they call are not changed: a request without a key still
-- calls those directly.
--
-- Concurrency and lock order: an advisory lock on the key comes first, so of
-- two requests with one new key the second waits, then finds the first's row.
-- Only those two functions take that lock. The attempt row is inserted last,
-- after everything the order locks, so its foreign key's share of the event
-- row adds no new lock order. A paid request that claims the same key in
-- between makes that insert conflict: the whole order is then undone and the
-- answer is 'existing'. The two link functions lock the attempt, then the
-- order; nothing locks an order and then waits for a link that isn't sent yet.
--
-- Access model as everywhere else: checkout_attempts keeps RLS on with no
-- policies and no client grants; the four functions pin their search_path, are
-- not security definer, and have execute revoked from PUBLIC, anon and
-- authenticated. No new index: every read is by primary key.
--
-- Additive, no data change: the columns have no default (no table rewrite),
-- and the check reads a table that only holds 2 days of attempts. The app
-- works before this is applied (free checkouts then ignore the key, as they
-- did) and the previous app works after it.
--
-- Reversible: drop the four functions, delete the rows with a free_answer,
-- then drop the constraint checkout_attempts_free and the three columns.

alter table private.checkout_attempts
  add column free_answer text,
  add column member_id uuid,
  add column link_sent_at timestamptz,
  add constraint checkout_attempts_free check (
    case
      when free_answer is null then member_id is null and link_sent_at is null
      when free_answer = 'placed'
        then status = 'completed' and client_key is null and order_id is not null and member_id is not null
             and link_sent_at is null
      when free_answer = 'confirmation_sent'
        then status = 'completed' and client_key is null and member_id is null and session_expires_at is not null
      else false
    end
  );

create function private.place_free_order_once(
  p_key uuid, p_fingerprint text,
  p_order_id text, p_event_id uuid, p_organiser_id uuid, p_event_title text, p_line_items jsonb,
  p_buyer_email text, p_tracking_code text, p_user_id uuid, p_tickets jsonb,
  p_person_limit integer, p_daily_limit integer, p_daily_window interval,
  p_seat_ids text[], p_buyer_name text
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_result text;
begin
  perform pg_advisory_xact_lock(hashtextextended('checkout_key:' || p_key::text, 0));
  if exists (select 1 from private.checkout_attempts a where a.idempotency_key = p_key) then
    return 'existing';
  end if;

  if p_seat_ids is null then
    v_result := private.place_free_order(
      p_order_id, p_event_id, p_organiser_id, p_event_title, p_line_items, p_buyer_email, p_tracking_code,
      p_user_id, p_tickets, p_person_limit, p_daily_limit, p_daily_window, p_buyer_name);
  else
    v_result := private.place_free_seated_order(
      p_order_id, p_event_id, p_organiser_id, p_event_title, p_line_items, p_buyer_email, p_tracking_code,
      p_user_id, p_tickets, p_person_limit, p_daily_limit, p_daily_window, p_seat_ids, p_buyer_name);
  end if;
  if v_result is distinct from 'paid' then
    return v_result;
  end if;

  insert into private.checkout_attempts
    (event_id, idempotency_key, kind, fingerprint, status, order_id, free_answer, member_id)
  values (p_event_id, p_key, case when p_seat_ids is null then 'ga' else 'seated' end, p_fingerprint, 'completed',
          p_order_id, 'placed', p_user_id)
  on conflict (idempotency_key) do nothing;
  if not found then
    raise exception 'checkout key taken' using errcode = 'SH450';
  end if;
  return v_result;
exception
  -- Undoes the order: a paid request took the key meanwhile.
  when sqlstate 'SH450' then
    return 'existing';
end;
$$;

revoke all on function private.place_free_order_once(uuid, text, text, uuid, uuid, text, jsonb, text, text, uuid,
  jsonb, integer, integer, interval, text[], text) from public, anon, authenticated;

create function private.request_free_order_once(
  p_key uuid, p_fingerprint text,
  p_order_id text, p_event_id uuid, p_organiser_id uuid, p_event_title text, p_line_items jsonb,
  p_buyer_email text, p_tracking_code text, p_token_hash text, p_ttl interval,
  p_address_limit integer, p_address_window interval, p_platform_limit integer, p_platform_window interval,
  p_platform_daily_limit integer, p_platform_daily_window interval,
  p_seat_ids text[], p_buyer_name text,
  p_client_key text, p_client_limit integer, p_client_window interval
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_result text;
begin
  perform pg_advisory_xact_lock(hashtextextended('checkout_key:' || p_key::text, 0));
  if exists (select 1 from private.checkout_attempts a where a.idempotency_key = p_key) then
    return 'existing';
  end if;

  if p_seat_ids is null then
    v_result := private.request_free_order(
      p_order_id, p_event_id, p_organiser_id, p_event_title, p_line_items, p_buyer_email, p_tracking_code,
      p_token_hash, p_ttl, p_address_limit, p_address_window, p_platform_limit, p_platform_window,
      p_platform_daily_limit, p_platform_daily_window, p_buyer_name);
  else
    v_result := private.request_free_seated_order(
      p_order_id, p_event_id, p_organiser_id, p_event_title, p_line_items, p_buyer_email, p_tracking_code,
      p_token_hash, p_ttl, p_address_limit, p_address_window, p_platform_limit, p_platform_window,
      p_platform_daily_limit, p_platform_daily_window, p_seat_ids, p_buyer_name);
  end if;
  -- Both are the same 202 to the guest, so both are recorded.
  if v_result is null or v_result not in ('requested', 'address_limited') then
    return v_result;
  end if;
  if not private.take_client_rate_limit(
    encode(sha256(convert_to(coalesce(p_client_key, '') || ' ' || private.email_key(p_buyer_email), 'UTF8')), 'hex'),
    'free_guest_address', p_client_limit, p_client_window) then
    raise exception 'visitor and address limit' using errcode = 'SH451';
  end if;

  insert into private.checkout_attempts
    (event_id, idempotency_key, kind, fingerprint, status, order_id, session_expires_at, free_answer)
  values (p_event_id, p_key, case when p_seat_ids is null then 'ga' else 'seated' end, p_fingerprint, 'completed',
          case when v_result = 'requested' then p_order_id end, now() + p_ttl, 'confirmation_sent')
  on conflict (idempotency_key) do nothing;
  if not found then
    raise exception 'checkout key taken' using errcode = 'SH450';
  end if;
  return v_result;
exception
  when sqlstate 'SH450' then
    return 'existing';
  when sqlstate 'SH451' then
    return 'client_address_limited';
end;
$$;

revoke all on function private.request_free_order_once(uuid, text, text, uuid, uuid, text, jsonb, text, text, text,
  interval, integer, interval, integer, interval, integer, interval, text[], text, text, integer, interval) from public, anon, authenticated;

create function private.renew_free_order_link(
  p_key uuid, p_token_hash text, p_ttl interval,
  out order_id text, out line_items jsonb, out buyer_email text, out seat_ids text[]
)
language plpgsql
set search_path = ''
as $$
declare
  v_order_id text;
begin
  select a.order_id into v_order_id from private.checkout_attempts a
   where a.idempotency_key = p_key and a.free_answer = 'confirmation_sent' and a.order_id is not null
     and a.link_sent_at is null
     for update;
  if not found then
    return;
  end if;
  update public.orders o
     set confirmation_token_hash = p_token_hash, confirmation_expires_at = now() + p_ttl
   where o.id = v_order_id and o.status = 'pending'
  returning o.id, o.line_items, o.buyer_email, o.seat_ids into order_id, line_items, buyer_email, seat_ids;
  if found then
    update private.checkout_attempts a set session_expires_at = now() + p_ttl, updated_at = now()
     where a.idempotency_key = p_key;
  end if;
end;
$$;

revoke all on function private.renew_free_order_link(uuid, text, interval) from public, anon, authenticated;

create function private.claim_free_order_link(p_key uuid, p_token_hash text) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_order_id text;
begin
  select a.order_id into v_order_id from private.checkout_attempts a
   where a.idempotency_key = p_key and a.free_answer = 'confirmation_sent'
     for update;
  -- Its own statement, after the lock: it sees the token of a renewal it waited for.
  if v_order_id is null or not exists (
    select 1 from public.orders o
     where o.id = v_order_id and o.status = 'pending' and o.confirmation_token_hash = p_token_hash) then
    return false;
  end if;
  update private.checkout_attempts a set link_sent_at = coalesce(a.link_sent_at, now()), updated_at = now()
   where a.idempotency_key = p_key;
  return true;
end;
$$;

revoke all on function private.claim_free_order_link(uuid, text) from public, anon, authenticated;
