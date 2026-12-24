-- Promo codes: a host's code takes a percentage or a dollar amount off each
-- ticket of one event (docs/architecture.md, "Promo codes").
--
-- Sorts after 20261226000100_unpaid_order_details.sql. Needs only
-- private.confirm_free_order as 20261103000100_refuse_ended_event_orders.sql
-- left it.
--
--   * private.event_promo_codes: an event's codes. The code, its discount and
--     its tickets are never changed once made (the API has no way to); the
--     limit, the last day and on/off are.
--   * public.orders.promo_code_id: the code an order used, set only by the
--     trigger below from the order's own priced lines
--     (line_items[].promo, written by the server). Its foreign key is what
--     stops a used code being deleted. Null for every order without a code.
--   * private.promo_code_uses: how many orders count against a code's limit:
--     paid ones, and pending ones with something to pay (the pending order is
--     the reservation). Counted, never stored, so an order that expires,
--     fails, is cancelled or is refunded in full gives its use back with no
--     change to the functions that do that. A guest's unconfirmed free
--     booking holds no use.
--   * private.promo_code_state: the one definition of 'off', 'ended',
--     'used_up' and 'active'.
--   * private.lock_promo_code: locks the code's row, then reads its state in
--     a statement of its own, so the count includes orders made while it
--     waited. Orders using one code are therefore decided one at a time.
--   * Trigger orders_promo_code: every new order with a code, whichever path
--     makes it, is refused (check_violation, constraint orders_promo_code)
--     unless its code is this event's and active. Orders without one never
--     run it. Lock order: the event (orders_not_ended, which fires first),
--     the code, then ticket types and seats, as everywhere else.
--   * private.create_promo_code: makes a code, within the event's limit.
--   * private.confirm_free_order: as in 20261103000100, with two changes. A
--     ticket that is free only because of a code is still free while its full
--     price is the one the order was made at; and the code is checked again
--     ('promo_code_unavailable', the order marked failed), with its last day
--     judged at the time of booking. Any later redefinition must keep both.
--
-- A payment is never refused over a code: private.fulfil_order doesn't look
-- at it.
--
-- Access model as everywhere: search_path pinned, nothing security definer,
-- execute revoked from PUBLIC, anon and authenticated; RLS on the table with
-- no policies and no grants.
--
-- Additive: no existing row changes, and the app before this works with it,
-- as the new app does without it. public.orders is locked for moments while
-- the column and its index are added. Reversible: drop the trigger, the new
-- functions, orders.promo_code_id and the table, and restore
-- private.confirm_free_order from 20261103000100; orders already made keep
-- their prices, but which code they used is then only in their lines.

-- ---------------------------------------------------------------------------
-- The codes, and the order that used one
-- ---------------------------------------------------------------------------

create table private.event_promo_codes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  -- As lib/promo-codes.ts normalises it.
  code text not null check (code ~ '^[A-Z0-9]{3,20}$'),
  percent_off integer check (percent_off between 1 and 100),
  amount_off_cents integer check (amount_off_cents between 1 and 1000000),
  -- Null: every paid ticket type.
  ticket_type_ids text[] check (cardinality(ticket_type_ids) >= 1),
  max_uses integer check (max_uses between 1 and 100000),
  -- The last day it works, in the event's time zone.
  ends_on date,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_promo_codes_one_discount check (num_nonnulls(percent_off, amount_off_cents) = 1),
  constraint event_promo_codes_event_code_key unique (event_id, code)
);

alter table private.event_promo_codes enable row level security;
revoke all on table private.event_promo_codes from public, anon, authenticated;

alter table public.orders
  add column promo_code_id uuid references private.event_promo_codes (id);

-- Counting a code's orders, and the foreign key's check when a code is deleted.
create index orders_promo_code_idx on public.orders (promo_code_id, status) where promo_code_id is not null;

-- ---------------------------------------------------------------------------
-- What a code's state is
-- ---------------------------------------------------------------------------

create function private.promo_code_uses(p_code_id uuid, p_except_order text) returns integer
language sql stable
set search_path = ''
as $$
  select count(*)::integer
    from public.orders o
   where o.promo_code_id = p_code_id
     and (o.status = 'paid' or (o.status = 'pending' and o.total_cents > 0))
     and o.id is distinct from p_except_order;
$$;

-- 'off', 'ended', 'used_up' or 'active', in that order; null for no such code.
create function private.promo_code_state(p_code_id uuid, p_except_order text, p_at timestamptz) returns text
language sql stable
set search_path = ''
as $$
  select case
           when c.disabled_at is not null then 'off'
           when p_at >= ((c.ends_on + 1)::timestamp at time zone e.time_zone) then 'ended'
           when private.promo_code_uses(c.id, p_except_order) >= c.max_uses then 'used_up'
           else 'active'
         end
    from private.event_promo_codes c
    join public.events e on e.id = c.event_id
   where c.id = p_code_id;
$$;

-- The state, with the code locked until the transaction ends; 'unknown' when
-- it isn't this event's. Volatile, so each statement sees what's committed by
-- then: the count runs after the lock, never before it.
create function private.lock_promo_code(p_code_id uuid, p_event_id uuid, p_except_order text, p_at timestamptz) returns text
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from private.event_promo_codes c
    where c.id = p_code_id and c.event_id = p_event_id
      for no key update;
  if not found then
    return 'unknown';
  end if;
  return private.promo_code_state(p_code_id, p_except_order, p_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- Every new order with a code
-- ---------------------------------------------------------------------------

create function private.orders_promo_code() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  select array_agg(distinct (li.value -> 'promo' ->> 'codeId')::uuid) into v_ids
    from jsonb_array_elements(new.line_items) li
   where li.value ? 'promo';
  -- One code per order.
  if cardinality(v_ids) is distinct from 1
     or private.lock_promo_code(v_ids[1], new.event_id, new.id, now()) is distinct from 'active' then
    raise exception 'This promo code can''t be used.'
      using errcode = 'check_violation', constraint = 'orders_promo_code';
  end if;
  new.promo_code_id := v_ids[1];
  return new;
end;
$$;

create trigger orders_promo_code before insert on public.orders
  for each row when (new.line_items @> '[{"promo": {}}]'::jsonb)
  execute function private.orders_promo_code();

-- ---------------------------------------------------------------------------
-- Making a code
-- ---------------------------------------------------------------------------

-- Returns (result, code_id): 'created', 'not_found' (not this organiser's
-- event), 'limit' (the event has p_limit codes already) or 'code_taken'.
create function private.create_promo_code(
  p_event_id uuid, p_organiser_id uuid, p_code text, p_percent_off integer, p_amount_off_cents integer,
  p_ticket_type_ids text[], p_max_uses integer, p_ends_on date, p_limit integer,
  out result text, out code_id uuid)
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = p_event_id and e.organiser_id = p_organiser_id;
  if not found then
    result := 'not_found';
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('event_promo_codes:' || p_event_id::text, 0));

  -- Taken first: the more useful answer for an event at its limit.
  if exists (select 1 from private.event_promo_codes c where c.event_id = p_event_id and c.code = p_code) then
    result := 'code_taken';
    return;
  end if;
  if (select count(*) from private.event_promo_codes c where c.event_id = p_event_id) >= p_limit then
    result := 'limit';
    return;
  end if;

  begin
    insert into private.event_promo_codes
      (event_id, code, percent_off, amount_off_cents, ticket_type_ids, max_uses, ends_on)
    values (p_event_id, p_code, p_percent_off, p_amount_off_cents, p_ticket_type_ids, p_max_uses, p_ends_on)
    returning id into code_id;
  exception
    when foreign_key_violation then
      result := 'not_found';
      return;
  end;
  result := 'created';
end;
$$;

-- ---------------------------------------------------------------------------
-- A guest's free order: free because of a code, and the code still usable
-- ---------------------------------------------------------------------------

-- As in 20261103000100_refuse_ended_event_orders.sql, plus the two promo code
-- changes (above). Returns (result, confirmed_order_id): 'confirmed',
-- 'already_confirmed', 'expired_confirmed', 'not_found', 'expired',
-- 'unavailable', 'ended', 'person_event_limit', 'no_longer_free',
-- 'promo_code_unavailable', 'seats_taken' or 'sold_out'.
create or replace function private.confirm_free_order(
  p_token_hash text, p_tickets jsonb, p_person_limit integer,
  out result text, out confirmed_order_id text)
language plpgsql
set search_path = ''
as $$
declare
  v_pre record;
  v_order public.orders;
  v_ends_at timestamptz;
begin
  select o.event_id, o.seat_ids into v_pre from public.orders o where o.confirmation_token_hash = p_token_hash;
  if found and v_pre.seat_ids is not null then
    perform private.lock_event_seats(v_pre.event_id);
  end if;

  select * into v_order from public.orders o where o.confirmation_token_hash = p_token_hash for update;
  if not found then
    result := 'not_found';
    return;
  end if;
  if v_order.confirmation_expires_at <= now() then
    result := case when v_order.status = 'paid' then 'expired_confirmed' else 'expired' end;
    return;
  end if;
  if v_order.status = 'paid' then
    result := 'already_confirmed';
    confirmed_order_id := v_order.id;
    return;
  end if;
  if v_order.status <> 'pending' then
    result := 'unavailable';
    return;
  end if;

  -- A plain read, so this refusal comes first; checked again under the event's share lock below.
  if exists (select 1 from public.events e where e.id = v_order.event_id and e.ends_at <= now()) then
    update public.orders set status = 'failed' where id = v_order.id;
    result := 'ended';
    return;
  end if;

  if private.lock_free_allowance(v_order.event_id, v_order.buyer_email_key) + jsonb_array_length(p_tickets)
       > p_person_limit then
    update public.orders set status = 'failed' where id = v_order.id;
    perform private.record_free_order_refusal('person_event_limit');
    result := 'person_event_limit';
    return;
  end if;

  select e.ends_at into v_ends_at from public.events e where e.id = v_order.event_id for share;
  if v_ends_at <= now() then
    update public.orders set status = 'failed' where id = v_order.id;
    result := 'ended';
    return;
  end if;
  -- Free now, or made free by the order's code at the full price it still has.
  if exists (
    select 1
      from jsonb_array_elements(v_order.line_items) li
      left join public.ticket_types t on t.event_id = v_order.event_id and t.id = li.value ->> 'ticketTypeId'
     where t.id is null
        or t.price_cents not in (0, coalesce((li.value -> 'promo' ->> 'fullPriceCents')::integer, 0))
  ) then
    update public.orders set status = 'failed' where id = v_order.id;
    result := 'no_longer_free';
    return;
  end if;
  -- Its last day is judged when it was booked: the link is good for a day after. A use is only taken now.
  if v_order.promo_code_id is not null
     and private.lock_promo_code(v_order.promo_code_id, v_order.event_id, v_order.id, v_order.created_at)
           is distinct from 'active' then
    update public.orders set status = 'failed' where id = v_order.id;
    result := 'promo_code_unavailable';
    return;
  end if;

  if private.fulfil_order(v_order.id, null, null, p_tickets) is distinct from 'paid' then
    -- Nothing was charged, so there's nothing to refund.
    update public.orders set status = 'failed' where id = v_order.id;
    result := case when v_order.seat_ids is not null
                        and cardinality(private.unavailable_seats(v_order.event_id, v_order.seat_ids, v_order.id)) > 0
                   then 'seats_taken' else 'sold_out' end;
    return;
  end if;
  result := 'confirmed';
  confirmed_order_id := v_order.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.promo_code_uses(uuid, text) from public, anon, authenticated;
revoke all on function private.promo_code_state(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function private.lock_promo_code(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function private.orders_promo_code() from public, anon, authenticated;
revoke all on function private.create_promo_code(uuid, uuid, text, integer, integer, text[], integer, date, integer)
  from public, anon, authenticated;
revoke all on function private.confirm_free_order(text, jsonb, integer) from public, anon, authenticated;
