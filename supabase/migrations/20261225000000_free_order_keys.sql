-- Free checkouts honour the Idempotency-Key (docs/architecture.md, "Checkout
-- idempotency", "Free orders").
--
-- Until now only paid checkouts did (20261109000400_checkout_attempts.sql).
-- A free one ignored the key every client sends, so a request repeated after
-- a lost answer booked again (or was refused for the tickets or seats its own
-- first try had taken), and a guest was emailed a second link.
--
--   * private.checkout_attempts, two nullable columns. A free checkout's
--     attempt is a row that is 'completed' from the start: it is written in
--     the same transaction as its order, so there is no lease and never a
--     half-made one.
--       free_answer  what the checkout answered: 'placed' (a member's order,
--                    fulfilled at once) or 'confirmation_sent' (a guest's
--                    emailed link). Null for every paid attempt.
--       member_id    the account that placed a 'placed' one: only that account
--                    is given the order again (the API). A plain uuid, as
--                    order_detail_views.actor_id: the row lives 2 days.
--     A 'confirmation_sent' row's session_expires_at is when the link lapses.
--     Its order_id is null when the address had already had its links for the
--     hour (request_free_order's 'address_limited'): the guest is told the
--     same either way, and so a repeat must be answered the same either way.
--     client_key is recorded as for a paid attempt. Being 'completed', a free
--     row reached by the paid functions (a ticket whose price changed between
--     two tries) is never retried, and purge_operational_data deletes it with
--     the rest without touching its order.
--   * private.place_free_order_once: private.place_free_order, or
--     place_free_seated_order when p_seat_ids is not null, once per key.
--     Returns their result, or 'existing' when the key has an attempt already
--     (free or paid): nothing is written, and the API reads the attempt to
--     answer. A refusal records nothing, so the key can be tried again.
--   * private.request_free_order_once: the same over private.request_free_order
--     and request_free_seated_order.
--
-- The four functions they call are not changed: a request without a key still
-- calls those directly.
--
-- Concurrency and lock order: an advisory lock on the key comes first, so of
-- two requests with one new key the second waits, then finds the first's row.
-- Only these two functions take that lock. The attempt row is inserted last,
-- after everything the order locks, so its foreign key's share of the event
-- row adds no new lock order. A paid request that claims the same key in
-- between makes that insert conflict: the whole order is then undone and the
-- answer is 'existing'.
--
-- Access model as everywhere else: checkout_attempts keeps RLS on with no
-- policies and no client grants; both functions pin their search_path, are not
-- security definer, and have execute revoked from PUBLIC, anon and
-- authenticated. No new index: every read is by primary key.
--
-- Additive, no data change: the columns have no default (no table rewrite),
-- and the check reads a table that only holds 2 days of attempts. The app
-- works before this is applied (free checkouts then ignore the key, as they
-- did) and the previous app works after it.
--
-- Reversible: drop the two functions, delete the rows with a free_answer,
-- then drop the constraint checkout_attempts_free and the two columns.

alter table private.checkout_attempts
  add column free_answer text,
  add column member_id uuid,
  add constraint checkout_attempts_free check (
    case
      when free_answer is null then member_id is null
      when free_answer = 'placed' then status = 'completed' and order_id is not null and member_id is not null
      when free_answer = 'confirmation_sent'
        then status = 'completed' and member_id is null and session_expires_at is not null
      else false
    end
  );

create function private.place_free_order_once(
  p_key uuid, p_fingerprint text, p_client_key text,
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
    (event_id, idempotency_key, kind, fingerprint, status, order_id, client_key, free_answer, member_id)
  values (p_event_id, p_key, case when p_seat_ids is null then 'ga' else 'seated' end, p_fingerprint, 'completed',
          p_order_id, p_client_key, 'placed', p_user_id)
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

revoke all on function private.place_free_order_once(uuid, text, text, text, uuid, uuid, text, jsonb, text, text, uuid,
  jsonb, integer, integer, interval, text[], text) from public, anon, authenticated;

create function private.request_free_order_once(
  p_key uuid, p_fingerprint text, p_client_key text,
  p_order_id text, p_event_id uuid, p_organiser_id uuid, p_event_title text, p_line_items jsonb,
  p_buyer_email text, p_tracking_code text, p_token_hash text, p_ttl interval,
  p_address_limit integer, p_address_window interval, p_platform_limit integer, p_platform_window interval,
  p_platform_daily_limit integer, p_platform_daily_window interval,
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

  insert into private.checkout_attempts
    (event_id, idempotency_key, kind, fingerprint, status, order_id, session_expires_at, client_key, free_answer)
  values (p_event_id, p_key, case when p_seat_ids is null then 'ga' else 'seated' end, p_fingerprint, 'completed',
          case when v_result = 'requested' then p_order_id end, now() + p_ttl, p_client_key, 'confirmation_sent')
  on conflict (idempotency_key) do nothing;
  if not found then
    raise exception 'checkout key taken' using errcode = 'SH450';
  end if;
  return v_result;
exception
  when sqlstate 'SH450' then
    return 'existing';
end;
$$;

revoke all on function private.request_free_order_once(uuid, text, text, text, uuid, uuid, text, jsonb, text, text, text,
  interval, integer, interval, integer, interval, integer, interval, text[], text) from public, anon, authenticated;
