-- General admission ticket holds (docs/architecture.md, "General admission
-- holds"). Until now a general admission checkout held nothing: inventory was
-- taken only when the payment arrived (private.fulfil_order_detailed), so in a
-- sell-out rush everyone who started checkout before the last ticket went
-- could pay, and the late payers were charged and then refunded automatically
-- (a load test: 100 of 265 payments at 500 buyers, 72% at 1,000 with
-- live-like Stripe limits). Seated checkouts already hold their seats. Now a
-- paid general admission checkout holds its tickets too, for the seats' window
-- (SEAT_HOLD.holdMinutes, 20: the 15-minute pay deadline plus 5 for a payment
-- made at the last moment), so a checkout that can't be fulfilled is refused
-- up front instead of charged and refunded.
--
--   * private.ticket_holds: one row per (order, general admission ticket type),
--     in PEOPLE (quantity x admits, as quantity_sold counts), until
--     expires_at; optional client_key (the keyed IP hash the checkout limits
--     use, lib/server/client-key.ts). A hold is live while it's unexpired:
--     expiry is lazy, as for seats.
--   * The orders_release_ticket_holds trigger deletes an order's holds the
--     moment it leaves 'pending', whatever moves it (fulfilled: the hold
--     becomes the sale in the same transaction; failed by Back, the pay
--     deadline, the sweeper, a Stripe expiry, a failed or mismatched payment,
--     the purge; oversold). So every existing release path releases general
--     admission holds with no change of its own, and a live hold always
--     belongs to a pending order.
--   * private.ticket_type_held(event, ticket type, except order): live held
--     people of a ticket type, other than the given order's. The one
--     definition of "held", for the checks below and the API's reads.
--   * private.hold_order_tickets: the general admission lines of a pending
--     order held, all or nothing, under two caps (anti-hoarding: holding
--     costs nothing): per client (when the API passes a key and a cap), at
--     most p_client_cap people held at once for the event, the first order
--     included ('client_cap' past it); per order, one of more than
--     p_client_cap people is never held: it's still made, holding nothing
--     ('unheld'), and competes first to pay, as every order did before this
--     file. The ticket types are locked in id order and, for each, there
--     must be enough left ('sold_out' when even with every hold released
--     there isn't) and enough not held by other orders ('held_by_others').
--     Expired holds of those ticket types are deleted on the way. Writes
--     nothing on a refusal.
--   * private.ticket_hold_watch and private.watch_ticket_holds: the ops
--     signal for hoarding from many addresses. Each sweep of the pay deadline
--     (every 2 minutes) records which events have a ticket type more than
--     p_share held (live holds against what's unsold) and since when; an
--     event that has stayed so for p_for is returned once per
--     p_alert_every, and the app logs "OPS: ticket holds high".
--   * private.admin_release_ticket_holds: an admin deletes every hold of an
--     event, logged in the event's moderation log as 'holds_released' (a new
--     moderation_action value; kept out of the event's moderationLog, as
--     'curated' is). Its orders stay pending and compete first to pay.
--   * private.create_ga_order: a paid general admission checkout's pending
--     order and its holds in one step (the order as the API inserted it until
--     now, then hold_order_tickets: held or unheld); a refusal writes nothing.
--   * private.hold_seats, redefined (as 20261122000000_order_buyer_details.sql)
--     with three trailing parameters: p_hold_tickets (default false), and the
--     client key and cap. With p_hold_tickets the general admission lines of a
--     mixed seated order are held too, or left unheld past a cap (results
--     'tickets_sold_out', 'tickets_held', 'client_cap', with the ticket type),
--     before its seats are locked. Without it (the previous app version's call) it behaves
--     exactly as before. The out column ticket_type_id is new, so the old
--     signature is dropped.
--   * private.fulfil_order_detailed, redefined (as 20261120000000_group_tickets.sql):
--     a line this order holds (live) needs only what's unsold: held tickets
--     can't go to anyone else, and should the organiser have cut the stock
--     below what's held, whoever holds and pays first still gets theirs. Any
--     other line is taken only if there's room for it beside what's sold AND
--     every other order's live holds: an order whose hold lapsed or was
--     released, one over the hold cap, one made by the previous app version, a
--     member's free order and a guest's confirmed free booking. Without that
--     room it's the sold-out path (a paid one: oversold_refund_required,
--     refunded automatically: the backstop for races). The ticket type is locked before the held count is read, so the
--     count sees every hold committed before it. quantity_sold <=
--     quantity_available (the table's check) still makes overselling
--     impossible whatever any code does.
--
--   * private.confirm_free_order, redefined (as 20261228000000_promo_codes.sql,
--     its two promo code changes included) with one more result,
--     'tickets_held': enough of the booking's tickets are unsold, but not
--     beside other people's checkouts. The booking is left as it was, as for
--     'promo_code_used_up', so the link can be tried again when those end;
--     fulfil_order would have failed it for good, as sold out. Only the app
--     that makes holds can meet it. Any later redefinition must keep it.
--   * private.purge_operational_data, redefined (as 20261203000000_ticket_transfers.sql)
--     with one more out column, ticket_holds_deleted: holds that lapsed more
--     than a day ago are deleted.
--
-- Promo codes (20261228000000_promo_codes.sql): nothing to add. A code's use is
-- its pending order (counted, never stored), and the order carries the
-- discounted prices, so the discount and the use last exactly as long as the
-- order does: create_ga_order and hold_seats make the order through the same
-- triggers (orders_promo_code included), a refusal undoes the order and so
-- its use, and a hold that lapses changes neither (the pay deadline ends the
-- order, which gives back both).
--
-- Not changed: guests' pending free bookings hold nothing until their link
-- is confirmed (as seated ones); sold-out (soldOut, sold_out_at, the
-- sequential release's "sold out", the waitlist) still means sold, not held:
-- held tickets may come back (at the latest when their 20 minutes end, or
-- when an admin releases them). The organiser's ticketsSold counts sales
-- only.
--
-- Lock order (as "Reserved seating"): the event's seat advisory lock (seated
-- only), the order, the event (share), the promo code, the client's hold lock (an advisory
-- lock per event and client key, holds only), ticket types in id order, seats
-- in id order. The trigger deletes hold rows (by order) and takes no ticket
-- type lock: a release only frees room, so a reader that misses it is
-- conservative.
--
-- Indexes: ticket_holds_pkey (order_id, ticket_type_id) serves the trigger's
-- delete by order and the orders foreign key's cascade;
-- ticket_holds_tier_idx (event_id, ticket_type_id, expires_at) serves every
-- held count (checkout, fulfilment, the public reads' remaining) and the
-- ticket_types foreign key's cascade; ticket_holds_client_idx (event_id,
-- client_key, expires_at) where a key is set serves the per-client cap;
-- ticket_holds_tier_idx also serves the admin release (by event). The
-- purge's delete of long-lapsed holds and the 2-minute watch (every live
-- hold, grouped) scan a table that stays small (holds go as their orders
-- leave pending, within about 20 minutes): no index of their own.
-- ticket_hold_watch is keyed by event (its primary key) and has a row only
-- while an event's holds are high.
--
-- Access model as everywhere else: RLS on with no policies, nothing granted
-- to anon or authenticated; every function pins its search_path, none is
-- security definer, and execute is revoked from PUBLIC, anon and
-- authenticated.
--
-- Deploy: either way round. The app that makes holds works without this file
-- as the previous one did (lib/server/ticket-holds.ts) and starts holding
-- within half a minute of its being applied; the previous app works with it:
-- it makes its orders itself, holding nothing, calls hold_seats without the
-- new arguments, and nothing is held.
--
-- Locks: all or nothing, in one transaction. The new tables' foreign keys and
-- the trigger lock public.events, public.orders and public.ticket_types
-- against writes (reads don't wait) for the moment the file takes. They're
-- taken first and together, and never waited for while one is held, so this
-- can't deadlock with a checkout or a payment: it tries for about 6 seconds,
-- then stops ("BUSY") with nothing changed; run it again.
--
-- Reversible, not destructive: drop private.admin_release_ticket_holds,
-- private.watch_ticket_holds and private.ticket_hold_watch (ops state only;
-- the enum value 'holds_released' can't be dropped and is harmless), the
-- trigger, private.create_ga_order,
-- private.hold_order_tickets, private.ticket_type_held, the trigger function
-- and private.ticket_holds (live holds are lost: their orders can still pay,
-- and are fulfilled if the tickets are still there, else refunded, as before
-- this file); restore private.fulfil_order_detailed from
-- 20261120000000_group_tickets.sql, private.confirm_free_order from
-- 20261228000000_promo_codes.sql, private.hold_seats from
-- 20261122000000_order_buyer_details.sql (drop the new signature first) and
-- private.purge_operational_data from 20261203000000_ticket_transfers.sql
-- (drop it first: its out columns differ).

begin;

do $$
begin
  for v_try in 1..30 loop
    begin
      lock table public.events, public.orders, public.ticket_types in share row exclusive mode nowait;
      return;
    exception
      -- Lets go of any it did get, so a checkout under way can finish.
      when lock_not_available then
        perform pg_sleep(0.2);
    end;
  end loop;
  raise exception 'BUSY: a checkout was in the way. Nothing was changed: run this again.' using errcode = 'lock_not_available';
end;
$$;

-- ---------------------------------------------------------------------------
-- The holds
-- ---------------------------------------------------------------------------

-- The admin's release (private.admin_release_ticket_holds) is logged with the event's moderation history.
alter type public.moderation_action add value if not exists 'holds_released';

create table private.ticket_holds (
  order_id text not null references public.orders (id) on delete cascade,
  event_id uuid not null,
  ticket_type_id text not null,
  -- People (quantity x admits), as quantity_sold counts them.
  people integer not null check (people > 0),
  expires_at timestamptz not null,
  -- The requester's keyed IP hash (lib/server/client-key.ts), null when the API had none.
  client_key text check (client_key ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (order_id, ticket_type_id),
  foreign key (event_id, ticket_type_id) references public.ticket_types (event_id, id) on delete cascade
);

create index ticket_holds_tier_idx on private.ticket_holds (event_id, ticket_type_id, expires_at);
create index ticket_holds_client_idx on private.ticket_holds (event_id, client_key, expires_at)
  where client_key is not null;

alter table private.ticket_holds enable row level security;
revoke all on private.ticket_holds from public, anon, authenticated;

-- Live held people of a ticket type: unexpired holds of orders other than
-- p_except_order_id (null: every order's).
create function private.ticket_type_held(p_event_id uuid, p_ticket_type_id text, p_except_order_id text default null)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(h.people), 0)::integer
    from private.ticket_holds h
   where h.event_id = p_event_id
     and h.ticket_type_id = p_ticket_type_id
     and h.expires_at > now()
     and h.order_id is distinct from p_except_order_id;
$$;

-- An order that leaves 'pending' releases its holds: sold (fulfil_order took
-- the tickets in the same transaction), failed, oversold or refunded.
create function private.orders_release_ticket_holds() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from private.ticket_holds h where h.order_id = new.id;
  return null;
end;
$$;

create trigger orders_release_ticket_holds
  after update of status on public.orders
  for each row
  when (old.status = 'pending' and new.status is distinct from 'pending')
  execute function private.orders_release_ticket_holds();

-- Holds the general admission lines of pending order p_order_id (p_line_items
-- is its line snapshot: quantity, and admits above 1) until now() + p_hold,
-- or, past the per-order cap, leaves the order unheld (it then competes
-- first to pay, as every order did before this file). Lines of seated ticket
-- types (sold by seat) and of ticket types that no longer exist (fulfilment
-- refuses those) hold nothing. An order is held all or nothing.
--
-- The caps (anti-hoarding: holding costs nothing, so one buyer must not be
-- able to hold an event's tickets):
--   * per order (p_client_cap, whether or not there's a key): an order of
--     more people than the per-client cap is never held (a large group
--     booking still goes through, first to pay).
--   * per client (p_client_key and p_client_cap): the client's live holds for
--     the event plus this order at most p_client_cap ('client_cap' past it),
--     decided under a lock per (event, client), so its concurrent checkouts
--     can't both pass. The first order counts like any other.
-- There is deliberately no cap per ticket type: an order over one would be
-- made unheld, and unheld orders racing for the rest are charged and
-- refunded in a sell-out rush as before holds (a load test: 365 refunds of
-- 498 payments at 1,000 buyers with half the stock holdable, 0 without a
-- cap). Many addresses can hold a ticket type's stock for a hold's length:
-- private.watch_ticket_holds reports it, private.admin_release_ticket_holds
-- clears it.
-- Returns:
--   result 'held'            held (or nothing to hold): hold_expires_at is set
--          'unheld'          the order is fine but over the per-order cap:
--                            nothing held (and none of its own earlier hold
--                            rows kept); hold_expires_at null
--          'client_cap'      p_client_key's live holds for this event and this
--                            order would pass p_client_cap
--          'sold_out'        ticket_type_id hasn't that many left, held or not
--          'held_by_others'  ticket_type_id has, but not beside other orders'
--                            live holds
-- Writes nothing unless 'held' or 'unheld'.
create function private.hold_order_tickets(
  p_order_id text, p_event_id uuid, p_line_items jsonb, p_hold interval,
  p_client_key text default null, p_client_cap integer default null,
  out result text, out ticket_type_id text, out hold_expires_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_tiers text[];
  v_people integer[];
  v_total integer;
  v_client_held integer;
  v_hold boolean := true;
  v_row record;
begin
  if p_order_id is null or p_event_id is null or p_hold is null or p_hold <= interval '0' then
    raise exception 'order, event and a positive hold are required' using errcode = '22023';
  end if;

  -- The people per general admission ticket type, in id order (one line per type; summed anyway).
  select array_agg(x.tier order by x.tier), array_agg(x.people order by x.tier), sum(x.people)::integer
    into v_tiers, v_people, v_total
    from (select li.value ->> 'ticketTypeId' as tier,
                 sum((li.value ->> 'quantity')::integer * coalesce((li.value ->> 'admits')::integer, 1))::integer as people
            from jsonb_array_elements(p_line_items) li
            join public.ticket_types t on t.event_id = p_event_id and t.id = li.value ->> 'ticketTypeId' and not t.seated
           group by 1) x;

  if v_tiers is null then
    result := 'held';
    hold_expires_at := now() + p_hold;
    return;
  end if;

  if p_client_cap is not null and v_total > p_client_cap then
    -- More than any one client may hold: never held, whoever asks (so no client check either).
    v_hold := false;
  elsif p_client_key is not null and p_client_cap is not null then
    -- Per client: one client's live holds for the event, decided under a lock
    -- per (event, client), so its concurrent checkouts can't both pass.
    perform pg_advisory_xact_lock(hashtextextended('ticket_holds:' || p_event_id::text || ':' || p_client_key, 0));
    select coalesce(sum(h.people), 0)::integer into v_client_held
      from private.ticket_holds h
     where h.event_id = p_event_id and h.client_key = p_client_key and h.expires_at > now()
       and h.order_id <> p_order_id;
    if v_client_held + v_total > p_client_cap then
      result := 'client_cap';
      return;
    end if;
  end if;

  -- The ticket types in id order (fulfil_order's order), before anything is
  -- counted: every hold or sale committed before the lock is seen below.
  perform 1 from public.ticket_types t
   where t.event_id = p_event_id and t.id = any(v_tiers)
   order by t.id
     for no key update;

  for v_row in
    select u.tier, u.people, t.quantity_available - t.quantity_sold as unsold,
           private.ticket_type_held(p_event_id, u.tier, p_order_id) as held
      from unnest(v_tiers, v_people) as u (tier, people)
      join public.ticket_types t on t.event_id = p_event_id and t.id = u.tier
     order by u.tier
  loop
    if v_row.unsold < v_row.people then
      result := 'sold_out';
      ticket_type_id := v_row.tier;
      return;
    end if;
    if v_row.unsold - v_row.held < v_row.people then
      result := 'held_by_others';
      ticket_type_id := v_row.tier;
      return;
    end if;
  end loop;

  if not v_hold then
    delete from private.ticket_holds h where h.order_id = p_order_id;
    result := 'unheld';
    return;
  end if;

  -- Lapsed holds of these ticket types are just free: tidied here, under their
  -- lock. Rows another transaction is deleting (their order leaving pending:
  -- the trigger, which may hold no lock on these ticket types) are skipped,
  -- never waited for, so the two can't deadlock; tidying is optional.
  delete from private.ticket_holds h
   where (h.order_id, h.ticket_type_id) in (
     select l.order_id, l.ticket_type_id
       from private.ticket_holds l
      where l.event_id = p_event_id and l.ticket_type_id = any(v_tiers) and l.expires_at <= now()
        for update skip locked);

  hold_expires_at := now() + p_hold;
  insert into private.ticket_holds (order_id, event_id, ticket_type_id, people, expires_at, client_key)
  select p_order_id, p_event_id, u.tier, u.people, hold_expires_at, p_client_key
    from unnest(v_tiers, v_people) as u (tier, people)
  on conflict on constraint ticket_holds_pkey do update
    set people = excluded.people, expires_at = excluded.expires_at, client_key = excluded.client_key;
  result := 'held';
end;
$$;

-- A paid general admission checkout's pending order (as the API inserted it
-- before this file: the tracking code kept only if it's one of the event's)
-- and its holds (hold_order_tickets), all or nothing. Returns
-- hold_order_tickets' result: 'held', or 'unheld' (the order is made but
-- holds nothing, being over a hold cap); a refusal writes nothing. The orders triggers'
-- refusals (orders_sheltuh_only, orders_not_ended, orders_tiers_open) raise
-- check_violation as before.
create function private.create_ga_order(
  p_order_id text, p_event_id uuid, p_organiser_id uuid, p_event_title text, p_line_items jsonb,
  p_subtotal_cents integer, p_buyer_fee_cents integer, p_total_cents integer, p_application_fee_cents integer,
  p_buyer_email text, p_tracking_code text, p_support_cents integer, p_buyer_name text,
  p_hold interval, p_client_key text default null, p_client_cap integer default null,
  out result text, out ticket_type_id text, out hold_expires_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_hold record;
begin
  begin
    insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents,
       buyer_fee_cents, total_cents, application_fee_cents, buyer_email, tracking_code, support_cents, buyer_name)
    values (p_order_id, p_event_id, p_organiser_id, p_event_title, p_line_items, p_subtotal_cents,
       p_buyer_fee_cents, p_total_cents, p_application_fee_cents, p_buyer_email,
       (select l.code from public.event_tracking_links l where l.event_id = p_event_id and l.code = p_tracking_code),
       coalesce(p_support_cents, 0), p_buyer_name);

    select * into v_hold
      from private.hold_order_tickets(p_order_id, p_event_id, p_line_items, p_hold, p_client_key, p_client_cap);
    result := v_hold.result;
    ticket_type_id := v_hold.ticket_type_id;
    hold_expires_at := v_hold.hold_expires_at;
    if v_hold.result not in ('held', 'unheld') then
      raise exception 'tickets not held' using errcode = 'SH409';
    end if;
  exception
    -- Undoes the order (and anything locked or written in this block).
    when sqlstate 'SH409' then
      hold_expires_at := null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Seated orders with general admission lines
-- ---------------------------------------------------------------------------

drop function private.hold_seats(text, uuid, uuid, text, jsonb, integer, integer, integer, integer, text, text,
  integer, text[], interval, integer, interval, integer, numeric, integer, text);

-- As in 20261122000000_order_buyer_details.sql, plus p_hold_tickets: when
-- true, the order's general admission lines are held too (hold_order_tickets,
-- with p_client_key and p_client_cap), after the map version and before the
-- seats are locked (the lock order: ticket types before seats). Refusals
-- 'tickets_sold_out', 'tickets_held' and 'client_cap' name the ticket type in
-- ticket_type_id and, like every other refusal, write nothing. Over a hold
-- cap (hold_order_tickets' 'unheld') the seats are held and the general
-- admission lines aren't: result 'held' all the same. False (the default, the
-- previous app version's call): exactly as before.
create function private.hold_seats(
  p_order_id text, p_event_id uuid, p_organiser_id uuid, p_event_title text, p_line_items jsonb,
  p_subtotal_cents integer, p_buyer_fee_cents integer, p_total_cents integer, p_application_fee_cents integer,
  p_buyer_email text, p_tracking_code text, p_map_version integer, p_seat_ids text[], p_hold interval,
  p_attempt_limit integer, p_attempt_window interval, p_cap_min integer, p_cap_share numeric,
  p_support_cents integer default 0, p_buyer_name text default null,
  p_hold_tickets boolean default false, p_client_key text default null, p_client_cap integer default null,
  out result text, out hold_expires_at timestamptz, out unavailable_seat_ids text[], out ticket_type_id text
)
language plpgsql
set search_path = ''
as $$
declare
  v_event record;
  v_version integer;
  v_unavailable text[];
  v_held integer;
  v_sellable integer;
  v_tickets record;
begin
  if p_seat_ids is null or cardinality(p_seat_ids) not between 1 and 10
     or cardinality(p_seat_ids) <> (select count(distinct x) from unnest(p_seat_ids) x) then
    raise exception 'between 1 and 10 distinct seats' using errcode = '22023';
  end if;

  perform private.lock_event_seats(p_event_id);
  -- A used-up window: refused with a plain read, before any work. Exact, since
  -- the counter is only ever written under the seat lock held here.
  if exists (select 1 from private.event_rate_limits r
              where r.event_id = p_event_id and r.bucket = 'seat_holds'
                and r.window_started_at > now() - p_attempt_window and r.hits >= p_attempt_limit) then
    result := 'rate_limited';
    return;
  end if;

  begin
    -- The order (orders_sheltuh_only share-locks the event row).
    insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents,
       buyer_fee_cents, total_cents, application_fee_cents, buyer_email, tracking_code, seat_ids, support_cents,
       buyer_name)
    values (p_order_id, p_event_id, p_organiser_id, p_event_title, p_line_items, p_subtotal_cents,
       p_buyer_fee_cents, p_total_cents, p_application_fee_cents, p_buyer_email,
       (select l.code from public.event_tracking_links l where l.event_id = p_event_id and l.code = p_tracking_code),
       p_seat_ids, coalesce(p_support_cents, 0), p_buyer_name);

    select e.status, e.ticketing_mode into v_event from public.events e where e.id = p_event_id for share;
    if v_event.status is distinct from 'published' or v_event.ticketing_mode is distinct from 'sheltuh' then
      raise exception 'not on sale' using errcode = 'SH404';
    end if;
    select m.version into v_version from public.event_seat_maps m where m.event_id = p_event_id;
    if v_version is distinct from p_map_version then
      raise exception 'map version' using errcode = 'SH412';
    end if;

    -- General admission lines beside the seats (ticket types, then seats).
    if p_hold_tickets then
      select * into v_tickets
        from private.hold_order_tickets(p_order_id, p_event_id, p_line_items, p_hold, p_client_key, p_client_cap);
      -- 'unheld' (over a hold cap): the seats are still held, the general admission lines aren't.
      if v_tickets.result not in ('held', 'unheld') then
        ticket_type_id := v_tickets.ticket_type_id;
        if v_tickets.result = 'client_cap' then
          raise exception 'client hold cap' using errcode = 'SH431';
        elsif v_tickets.result = 'held_by_others' then
          raise exception 'tickets held' using errcode = 'SH411';
        end if;
        raise exception 'tickets sold out' using errcode = 'SH410';
      end if;
    end if;

    -- Seats in id order.
    perform 1 from public.event_seats s
     where s.event_id = p_event_id and s.id = any(p_seat_ids)
     order by s.id
       for update;
    v_unavailable := private.unavailable_seats(p_event_id, p_seat_ids, p_order_id);
    if cardinality(v_unavailable) > 0 then
      unavailable_seat_ids := v_unavailable;
      raise exception 'seats unavailable' using errcode = 'SH409';
    end if;
    if not private.order_seats_match(p_event_id, p_line_items, p_seat_ids) then
      raise exception 'lines and seats differ' using errcode = 'SH422';
    end if;

    -- Anti-hoarding: seats held right now (unexpired), against the larger of
    -- p_cap_min and p_cap_share of the unblocked seats (the seated tiers'
    -- capacity).
    select count(*)::integer into v_held from public.event_seats s
     where s.event_id = p_event_id and s.hold_order_id is not null and s.hold_expires_at > now();
    select coalesce(sum(t.quantity_available), 0)::integer into v_sellable
      from public.ticket_types t where t.event_id = p_event_id and t.seated;
    if v_held + cardinality(p_seat_ids) > greatest(p_cap_min, floor(v_sellable * p_cap_share)::integer) then
      raise exception 'hold cap' using errcode = 'SH429';
    end if;

    -- Every refusal is behind us: this is a real hold, and only it counts.
    if not private.take_event_rate_limit(p_event_id, 'seat_holds', p_attempt_limit, p_attempt_window) then
      raise exception 'hold attempts' using errcode = 'SH430';
    end if;

    update public.event_seats s
       set hold_order_id = p_order_id, hold_expires_at = now() + p_hold
     where s.event_id = p_event_id and s.id = any(p_seat_ids);
    hold_expires_at := now() + p_hold;
    result := 'held';
  exception
    -- Each undoes the order and anything locked or written in this block.
    when sqlstate 'SH404' then result := 'not_on_sale';
    when sqlstate 'SH412' then result := 'version';
    when sqlstate 'SH409' then result := 'seats_unavailable';
    when sqlstate 'SH422' then result := 'tier_mismatch';
    when sqlstate 'SH429' then result := 'hold_cap';
    when sqlstate 'SH430' then result := 'rate_limited';
    when sqlstate 'SH410' then result := 'tickets_sold_out';
    when sqlstate 'SH411' then result := 'tickets_held';
    when sqlstate 'SH431' then result := 'client_cap';
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fulfilment: other orders' live holds come first
-- ---------------------------------------------------------------------------

-- As in 20261120000000_group_tickets.sql, except that each line's ticket type
-- is locked before anything is counted, and a line this order has no live hold
-- for is taken only if there's room for it beside what's sold AND every other
-- order's live hold (private.ticket_type_held). One it does hold needs only
-- what's unsold, as ever: the orders_release_ticket_holds trigger turns the
-- hold into the sale when the order is marked paid.
create or replace function private.fulfil_order_detailed(
  p_order_id text, p_buyer_email text, p_payment_intent_id text, p_tickets jsonb,
  out order_status public.order_status, out alert_queued boolean
)
language plpgsql
set search_path = ''
as $$
declare
  v_pre record;
  v_order public.orders;
  v_line jsonb;
  v_people integer;
  v_held integer;
  v_event_status public.event_status;
  v_taken integer;
  v_early private.early_charge_refunds;
  v_result public.order_status;
  v_raised record;
begin
  alert_queued := false;
  if p_payment_intent_id is not null then
    perform private.lock_payment_intent(p_payment_intent_id);
  end if;

  -- event_id and seat_ids never change: safe to read before the lock order starts.
  select o.event_id, o.seat_ids into v_pre from public.orders o where o.id = p_order_id;
  if not found then
    return;
  end if;
  if v_pre.seat_ids is not null then
    perform private.lock_event_seats(v_pre.event_id);
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return;
  end if;
  if v_order.status <> 'pending' then
    order_status := v_order.status;
    return;
  end if;

  if p_payment_intent_id is not null then
    select * into v_early from private.early_charge_refunds r
     where r.payment_intent_id = p_payment_intent_id and r.applied_at is null
       for update;
  end if;

  -- refund_no_inference (20261111000300): the same rule as private.record_payment_refund. Refunded in
  -- full before the payment was recorded (Stripe's `refunded`, or at least the order's total; D1):
  -- nothing taken, issued or emailed. Any smaller early refund is partial (D2, below).
  if v_early.payment_intent_id is not null
     and (v_early.fully_refunded or v_early.amount_refunded_cents >= v_order.total_cents) then
    update public.orders
       set status = 'refunded',
           amount_refunded_cents = greatest(amount_refunded_cents, v_early.amount_refunded_cents),
           buyer_email = coalesce(p_buyer_email, buyer_email),
           stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id)
     where id = p_order_id;
    if v_order.seat_ids is not null then
      perform 1 from public.event_seats s
       where s.event_id = v_order.event_id and s.hold_order_id = p_order_id
       order by s.id
         for update;
      update public.event_seats s set hold_order_id = null, hold_expires_at = null
       where s.event_id = v_order.event_id and s.hold_order_id = p_order_id;
    end if;
    v_result := 'refunded';
  else
    begin
      select status into v_event_status from public.events where id = v_order.event_id for share;
      if v_event_status is distinct from 'published' then
        raise exception 'event % is not published', v_order.event_id using errcode = 'SH409';
      end if;

      -- Fixed lock order across concurrent orders avoids deadlocks.
      for v_line in
        select value from jsonb_array_elements(v_order.line_items) order by value ->> 'ticketTypeId'
      loop
        -- group_tickets (20261120000000): capacity is in people. A line is `quantity` tickets of a type that
        -- admits `admits` people each (the snapshot made with the order; absent: 1), and takes quantity x admits.
        -- A type whose admits has changed since the order was made isn't taken (the guard below): the same
        -- refund path as a sold-out one. The tickets issued are one per person: anything else is a bug here, not
        -- an oversold order, so it isn't an SH409 and nothing is refunded for it.
        v_people := (v_line ->> 'quantity')::integer * coalesce((v_line ->> 'admits')::integer, 1);
        if coalesce((v_line ->> 'admits')::integer, 1) > 1
           and (select count(*) from jsonb_array_elements(p_tickets) t where t ->> 'ticketTypeId' = v_line ->> 'ticketTypeId')
               <> v_people then
          raise exception 'order % issues the wrong number of tickets for a group ticket', p_order_id using errcode = '22023';
        end if;

        -- ga_ticket_holds (20261230000000): the ticket type is locked first, so the count of other orders'
        -- live holds below (a statement of its own) sees every hold committed before the lock.
        perform 1 from public.ticket_types t
         where t.event_id = v_order.event_id and t.id = v_line ->> 'ticketTypeId'
           for no key update;
        -- An order that holds these tickets isn't counted against the others: they're its own.
        v_held := case
          when exists (select 1 from private.ticket_holds h
                        where h.order_id = p_order_id and h.ticket_type_id = v_line ->> 'ticketTypeId'
                          and h.expires_at > now() and h.people >= v_people) then 0
          else private.ticket_type_held(v_order.event_id, v_line ->> 'ticketTypeId', p_order_id)
        end;

        update public.ticket_types
        set quantity_sold = quantity_sold + v_people
        where event_id = v_order.event_id
          and id = v_line ->> 'ticketTypeId'
          and admits = coalesce((v_line ->> 'admits')::integer, 1)
          and quantity_sold + v_people + v_held <= quantity_available;

        if not found then
          raise exception 'sold out: %', v_line ->> 'ticketTypeId' using errcode = 'SH409';
        end if;
      end loop;

      -- Seated tiers are sold only with their seats.
      if (v_order.seat_ids is not null
          or exists (select 1 from public.ticket_types t where t.event_id = v_order.event_id and t.seated))
         and not private.order_seats_match(v_order.event_id, v_order.line_items, v_order.seat_ids) then
        raise exception 'order % lines and seats differ', p_order_id using errcode = 'SH409';
      end if;

      if v_order.seat_ids is null then
        insert into public.tickets (code, order_id, event_id, ticket_type_id, ticket_type_name, group_size)
        select t ->> 'ticketCode', p_order_id, v_order.event_id, t ->> 'ticketTypeId', t ->> 'ticketTypeName',
               private.order_group_size(v_order.line_items, t ->> 'ticketTypeId')
        from jsonb_array_elements(p_tickets) t;
      else
        perform 1 from public.event_seats s
         where s.event_id = v_order.event_id and s.id = any(v_order.seat_ids)
         order by s.id
           for update;
        update public.event_seats s
           set sold_order_id = p_order_id, hold_order_id = null, hold_expires_at = null
         where s.event_id = v_order.event_id and s.id = any(v_order.seat_ids)
           and not s.blocked and s.sold_order_id is null
           and (s.hold_order_id is null or s.hold_order_id = p_order_id or s.hold_expires_at <= now());
        get diagnostics v_taken = row_count;
        if v_taken <> cardinality(v_order.seat_ids) then
          raise exception 'seats of order % are taken', p_order_id using errcode = 'SH409';
        end if;

        -- The n-th ticket of a tier (as sent) gets the n-th seat of that tier (map order).
        insert into public.tickets (code, order_id, event_id, ticket_type_id, ticket_type_name, seat_id, group_size)
        select t.ticket ->> 'ticketCode', p_order_id, v_order.event_id, t.ticket ->> 'ticketTypeId',
               t.ticket ->> 'ticketTypeName', k.id, private.order_group_size(v_order.line_items, t.ticket ->> 'ticketTypeId')
          from (select x.ticket, row_number() over (partition by x.ticket ->> 'ticketTypeId' order by x.ord) as n
                  from jsonb_array_elements(p_tickets) with ordinality as x (ticket, ord)) t
          left join (select s.id, s.ticket_type_id, row_number() over (partition by s.ticket_type_id order by s.position) as n
                       from public.event_seats s
                      where s.event_id = v_order.event_id and s.sold_order_id = p_order_id) k
            on k.ticket_type_id = t.ticket ->> 'ticketTypeId' and k.n = t.n;
      end if;

      update public.orders
      set status = 'paid',
          buyer_email = coalesce(p_buyer_email, buyer_email),
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id)
      where id = p_order_id;

      -- The ticket email, committed with the payment: it can't be lost, and a
      -- redelivered webhook never reaches here (the order isn't pending).
      if coalesce(p_buyer_email, v_order.buyer_email) is not null then
        insert into private.email_outbox (kind, order_id) values ('ticket_email', p_order_id)
        on conflict (order_id, kind) do nothing;
      end if;
      v_result := 'paid';
    exception when sqlstate 'SH409' then
      -- Everything in this block (partial reservations included) is rolled back.
      update public.orders
      set status = 'oversold_refund_required',
          buyer_email = coalesce(p_buyer_email, buyer_email),
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id)
      where id = p_order_id;
      if v_order.seat_ids is not null then
        perform 1 from public.event_seats s
         where s.event_id = v_order.event_id and s.hold_order_id = p_order_id
         order by s.id
           for update;
        update public.event_seats s set hold_order_id = null, hold_expires_at = null
         where s.event_id = v_order.event_id and s.hold_order_id = p_order_id;
      end if;
      v_result := 'oversold_refund_required';
    end;
  end if;

  if v_early.payment_intent_id is not null then
    update private.early_charge_refunds r
       set applied_at = now(), applied_order_id = p_order_id
     where r.payment_intent_id = p_payment_intent_id;
    -- Partly refunded before the payment was recorded (D2): the tickets stand, a person decides,
    -- whatever the amount (no refund purpose is inferred from it, as in record_payment_refund).
    -- (An oversold order is refunded in full by the app anyway.)
    if v_result = 'paid' then
      update public.orders
         set amount_refunded_cents = greatest(amount_refunded_cents, v_early.amount_refunded_cents)
       where id = p_order_id;
      select * into v_raised from private.raise_payment_exception(
        'partial_refund', p_order_id, p_payment_intent_id, null, v_early.last_event_id, null,
        jsonb_build_object('amountRefundedCents', v_early.amount_refunded_cents, 'totalCents', v_order.total_cents,
                           'supportCents', v_order.support_cents, 'orderStatus', 'paid'));
      alert_queued := v_raised.alert_queued;
    end if;
    -- A refund problem reported before the payment had an order: now it has one.
    update private.payment_exceptions e
       set order_id = p_order_id, details = e.details || jsonb_build_object('orderStatus', v_result::text)
     where e.payment_intent_id = p_payment_intent_id and e.order_id is null;
  end if;
  order_status := v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- A guest's free booking: tickets in other people's checkouts may come back
-- ---------------------------------------------------------------------------

-- As in 20261228000000_promo_codes.sql, plus the 'tickets_held' check just
-- before fulfil_order. Returns (result, confirmed_order_id): 'confirmed',
-- 'already_confirmed', 'expired_confirmed', 'not_found', 'expired',
-- 'unavailable', 'ended', 'person_event_limit', 'no_longer_free',
-- 'promo_code_unavailable', 'promo_code_used_up' and 'tickets_held' (the order
-- left as it was by both), 'seats_taken' or 'sold_out'.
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
  v_code_state text;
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
  if v_order.promo_code_id is not null then
    v_code_state := private.lock_promo_code(v_order.promo_code_id, v_order.event_id, v_order.id, v_order.created_at);
    -- An unpaid checkout may give a use back: the link can be tried again.
    if v_code_state = 'used_up' then
      result := 'promo_code_used_up';
      return;
    end if;
    if v_code_state is distinct from 'active' then
      update public.orders set status = 'failed' where id = v_order.id;
      result := 'promo_code_unavailable';
      return;
    end if;
  end if;

  -- ga_ticket_holds (20261230000000): tickets that are left, but in other people's checkouts, may come back: the
  -- link can be tried again. Locked first (fulfil_order's locks, in its order), so the count is exact.
  perform 1 from public.ticket_types t
   where t.event_id = v_order.event_id
     and t.id in (select li.value ->> 'ticketTypeId' from jsonb_array_elements(v_order.line_items) li)
   order by t.id
     for no key update;
  if (select bool_and(x.unsold >= x.people) and bool_or(x.unsold - x.held < x.people)
        from (select (li.value ->> 'quantity')::integer * coalesce((li.value ->> 'admits')::integer, 1) as people,
                     t.quantity_available - t.quantity_sold as unsold,
                     private.ticket_type_held(t.event_id, t.id, v_order.id) as held
                from jsonb_array_elements(v_order.line_items) li
                join public.ticket_types t on t.event_id = v_order.event_id and t.id = li.value ->> 'ticketTypeId') x) then
    result := 'tickets_held';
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
-- Hoarding: the ops signal, and the admin's release
-- ---------------------------------------------------------------------------

-- Events whose holds are high (private.watch_ticket_holds): since when, and
-- when the app was last told. A row exists only while the event is high. Ops
-- state only: no buyer data.
create table private.ticket_hold_watch (
  event_id uuid primary key references public.events (id) on delete cascade,
  high_since timestamptz not null default now(),
  alerted_at timestamptz
);

alter table private.ticket_hold_watch enable row level security;
revoke all on private.ticket_hold_watch from public, anon, authenticated;

-- Run by the pay deadline's sweep (every 2 minutes). An event is "high" while
-- one of its ticket types has more than p_share of what's unsold in live
-- holds (p_share 0.5: more than half). The first sweep that sees it high
-- records high_since; one that doesn't deletes the row, so high_since is when
-- an unbroken run of high sweeps began. Returns each event high for at least
-- p_for (with its highest ticket type: held people, unsold, and how many
-- distinct client keys hold it, null keys counted as one) not returned in
-- the last p_alert_every, and marks it returned. Safe to run concurrently:
-- the update takes the row lock and re-checks alerted_at, so an event is
-- returned once. Counts only: no order, email or client key.
create function private.watch_ticket_holds(p_share numeric, p_for interval, p_alert_every interval)
returns table (event_id uuid, ticket_type_id text, held integer, unsold integer, clients integer, high_since timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  v_events uuid[];
  v_tiers text[];
  v_held integer[];
  v_unsold integer[];
  v_clients integer[];
begin
  if p_share is null or p_share <= 0 or p_for is null or p_alert_every is null then
    raise exception 'a positive share and both intervals are required' using errcode = '22023';
  end if;

  -- Each high event once, with its most-held ticket type (the largest share).
  select coalesce(array_agg(y.event_id), '{}'), coalesce(array_agg(y.ticket_type_id), '{}'),
         coalesce(array_agg(y.held), '{}'), coalesce(array_agg(y.unsold), '{}'), coalesce(array_agg(y.clients), '{}')
    into v_events, v_tiers, v_held, v_unsold, v_clients
    from (select distinct on (x.event_id) x.event_id, x.ticket_type_id, x.held, x.unsold, x.clients
            from (select h.event_id, h.ticket_type_id, sum(h.people)::integer as held,
                         (t.quantity_available - t.quantity_sold)::integer as unsold,
                         count(distinct coalesce(h.client_key, ''))::integer as clients
                    from private.ticket_holds h
                    join public.ticket_types t on t.event_id = h.event_id and t.id = h.ticket_type_id
                   where h.expires_at > now()
                   group by h.event_id, h.ticket_type_id, t.quantity_available, t.quantity_sold) x
           where x.held > x.unsold * p_share
           order by x.event_id, x.held::numeric / greatest(x.unsold, 1) desc, x.ticket_type_id) y;

  delete from private.ticket_hold_watch w where not (w.event_id = any(v_events));
  insert into private.ticket_hold_watch (event_id)
  select unnest(v_events)
  on conflict on constraint ticket_hold_watch_pkey do nothing;

  return query
  with alerted as (
    update private.ticket_hold_watch w
       set alerted_at = now()
     where w.event_id = any(v_events)
       and w.high_since <= now() - p_for
       and (w.alerted_at is null or w.alerted_at <= now() - p_alert_every)
    returning w.event_id, w.high_since
  )
  select a.event_id, x.tier, x.held, x.unsold, x.clients, a.high_since
    from alerted a
    join unnest(v_events, v_tiers, v_held, v_unsold, v_clients) as x (event_id, tier, held, unsold, clients)
      on x.event_id = a.event_id
   order by a.event_id;
end;
$$;

-- An admin releases every general admission hold of an event: all its
-- ticket_holds rows are deleted (live or lapsed), and the release is logged
-- in the event's moderation log ('holds_released', the admin, p_reason, and
-- details {orders, people}: the live holds released). The orders stay
-- pending and compete first to pay, as an unheld order does: nothing is
-- cancelled, failed or refunded. Takes no ticket type lock (as the trigger):
-- deleting holds only frees room, so a reader that misses it is
-- conservative; a hold made a moment later is a new one. Returns result
-- 'released' (orders and people 0 when there was nothing) or 'not_found'.
create function private.admin_release_ticket_holds(
  p_event_id uuid, p_admin_id uuid, p_reason text default null,
  out result text, out orders integer, out people integer
)
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = p_event_id for share;
  if not found then
    result := 'not_found';
    return;
  end if;
  with released as (
    delete from private.ticket_holds h where h.event_id = p_event_id
    returning h.order_id, h.people, h.expires_at > now() as live
  )
  select count(distinct r.order_id) filter (where r.live)::integer, coalesce(sum(r.people) filter (where r.live), 0)::integer
    into orders, people
    from released r;
  insert into public.event_moderation_log (event_id, action, actor_id, reason, details)
  values (p_event_id, 'holds_released', p_admin_id, p_reason,
          jsonb_build_object('orders', orders, 'people', people));
  result := 'released';
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention: lapsed holds
-- ---------------------------------------------------------------------------

-- As in 20261203000000_ticket_transfers.sql, plus ticket_holds_deleted: holds
-- that lapsed more than a day ago. A new out column, so dropped and recreated
-- (the daily job, select private.purge_operational_data(), is unaffected).
drop function private.purge_operational_data();

create function private.purge_operational_data(
  out unconfirmed_orders_deleted integer, out platform_rate_limits_deleted integer,
  out free_order_refusals_deleted integer, out email_jobs_deleted integer,
  out client_rate_limits_deleted integer, out account_invites_deleted integer,
  out early_charge_refunds_deleted integer, out payment_exceptions_deleted integer,
  out refund_status_marks_deleted integer, out checkout_attempts_deleted integer,
  out organiser_invite_links_deleted integer, out holder_messages_deleted integer,
  out event_reminders_deleted integer, out ticket_transfer_tokens_deleted integer,
  out ticket_transfers_deleted integer, out ticket_holds_deleted integer)
language plpgsql
set search_path = ''
as $$
begin
  delete from public.orders o
   where o.confirmation_token_hash is not null and o.status in ('pending', 'failed')
     and o.created_at < now() - interval '7 days'
     and o.confirmation_expires_at < now() - interval '7 days';
  get diagnostics unconfirmed_orders_deleted = row_count;

  delete from private.platform_rate_limits where window_started_at < now() - interval '1 day';
  get diagnostics platform_rate_limits_deleted = row_count;

  delete from private.free_order_refusals
   where day < ((now() at time zone 'Australia/Melbourne')::date - interval '13 months')::date;
  get diagnostics free_order_refusals_deleted = row_count;

  delete from private.email_outbox j
   where (j.status = 'sent' and j.sent_at < now() - interval '90 days')
      or (j.status = 'failed' and j.updated_at < now() - interval '1 year');
  get diagnostics email_jobs_deleted = row_count;

  delete from private.client_rate_limits where window_started_at < now() - interval '1 day';
  get diagnostics client_rate_limits_deleted = row_count;

  delete from private.account_invites i
   where (i.status = 'accepted' and i.accepted_at < now() - interval '90 days')
      or (i.status = 'revoked' and i.revoked_at < now() - interval '90 days')
      or (i.status in ('pending', 'expired') and i.expires_at < now() - interval '90 days');
  get diagnostics account_invites_deleted = row_count;

  delete from private.early_charge_refunds r where r.updated_at < now() - interval '35 days';
  get diagnostics early_charge_refunds_deleted = row_count;

  delete from private.payment_exceptions e
   where e.status = 'resolved' and e.resolved_at < now() - interval '2 years';
  get diagnostics payment_exceptions_deleted = row_count;

  delete from private.refund_status_marks m where m.updated_at < now() - interval '35 days';
  get diagnostics refund_status_marks_deleted = row_count;

  update public.orders o set status = 'failed'
    from private.checkout_attempts a
   where a.created_at < now() - interval '2 days' and a.status in ('in_progress', 'failed')
     and o.id = a.order_id and o.status = 'pending' and o.stripe_checkout_session_id is null;
  delete from private.checkout_attempts a where a.created_at < now() - interval '2 days';
  get diagnostics checkout_attempts_deleted = row_count;

  delete from private.organiser_invite_links l
   where (l.status = 'used' and l.used_at < now() - interval '90 days')
      or (l.status = 'cancelled' and l.cancelled_at < now() - interval '90 days')
      or (l.status = 'active' and l.expires_at < now() - interval '90 days');
  get diagnostics organiser_invite_links_deleted = row_count;

  delete from private.holder_messages m where m.created_at < now() - interval '12 months';
  get diagnostics holder_messages_deleted = row_count;

  delete from private.event_reminders r
   using public.events e
   where e.id = r.event_id and e.ends_at < now() - interval '12 months';
  get diagnostics event_reminders_deleted = row_count;

  delete from private.ticket_transfer_tokens k
   using private.ticket_transfers x
   where x.id = k.transfer_id and x.status <> 'pending' and x.decided_at < now() - interval '30 days';
  get diagnostics ticket_transfer_tokens_deleted = row_count;

  -- Their tokens and jobs go with them (on delete cascade).
  delete from private.ticket_transfers x
   using public.events e
   where e.id = x.event_id and x.status in ('declined', 'cancelled', 'expired')
     and e.ends_at < now() - interval '30 days';
  get diagnostics ticket_transfers_deleted = row_count;

  -- ga_ticket_holds (20261230000000): general admission holds that lapsed over a day ago. A hold goes
  -- when its order leaves pending (orders_release_ticket_holds), and a lapsed one is tidied by the next
  -- hold on its ticket type; this catches the rest (an order still pending, a ticket type nobody holds
  -- again). A lapsed hold already counts for nothing (every reader checks expires_at), so this only
  -- keeps the table small. A daily sequential scan of a small table: no index on expires_at alone.
  delete from private.ticket_holds h where h.expires_at < now() - interval '1 day';
  get diagnostics ticket_holds_deleted = row_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

-- Triggers don't need the caller to hold execute on their function.
revoke all on function private.ticket_type_held(uuid, text, text) from public, anon, authenticated;
revoke all on function private.orders_release_ticket_holds() from public, anon, authenticated;
revoke all on function private.hold_order_tickets(text, uuid, jsonb, interval, text, integer) from public, anon, authenticated;
revoke all on function private.create_ga_order(text, uuid, uuid, text, jsonb, integer, integer, integer, integer, text, text,
  integer, text, interval, text, integer) from public, anon, authenticated;
revoke all on function private.hold_seats(text, uuid, uuid, text, jsonb, integer, integer, integer, integer, text, text,
  integer, text[], interval, integer, interval, integer, numeric, integer, text, boolean, text, integer)
  from public, anon, authenticated;
revoke all on function private.fulfil_order_detailed(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function private.confirm_free_order(text, jsonb, integer) from public, anon, authenticated;
revoke all on function private.purge_operational_data() from public, anon, authenticated;
revoke all on function private.watch_ticket_holds(numeric, interval, interval) from public, anon, authenticated;
revoke all on function private.admin_release_ticket_holds(uuid, uuid, text) from public, anon, authenticated;

commit;
