import {
  COMPARE_EVENTS,
  INSIGHT_MINIMUMS,
  type Arrivals,
  type EventComparison,
  type EventInsights,
  type PaceEvent,
  type PacePoint,
  type SalesPace,
  type SalesTimes,
  type TicketReleaseTiming,
} from "@/lib/api/types";
import { doorScans } from "@/lib/door-scans";
import { wallClockParts, PLATFORM_TIME_ZONE, type AustralianTimeZone } from "@/lib/time-zones";
import { melbourneDateOf, rangeLength } from "../analytics-range";
import { totals, viewsComplete, type OrderSums, NO_ORDERS } from "../analytics-report";
import { requireCaller } from "../auth";
import type { Db } from "../db";
import type { Deps } from "../deps";
import { requirePro } from "../host-plan";
import { HttpError, okPrivate } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import type { EventRecord } from "../types";
import { fail } from "../validation";
import { BOOKING_FEES, eventSummary, ORGANISER_GROSS, TICKETS, viewsTrackedSince } from "./analytics";
import { findEventById } from "./event-queries";
import { requireApprovedOrganiser } from "./organiser-guard";

/**
 * Pro's reports (docs/architecture.md, "Pro plan"): sales pace, when tickets
 * sell, arrivals and ticket release timing for one event, and events side by
 * side. Only an approved organiser with Pro (requirePro), and only their own
 * events: anyone else's is a 404, as if it didn't exist. Counts and times
 * only, never a buyer. Sales are what the free analytics counts (./analytics.ts):
 * `paid` orders, by when they were placed, their tickets in people, and money
 * less any partial refund.
 */

/** Earlier events compared with. */
const EARLIER_EVENTS = 5;
/** Sales a year or more before the event are one point. */
const MAX_DAYS_BEFORE = 365;
const ARRIVAL_MINUTES = 15;
/**
 * The most time between the last order of a sold-out ticket being placed and
 * it selling out: a card checkout closes within the hour, and a guest's free
 * booking is confirmed within a day. A recorded time later than that isn't
 * when it sold out (tickets sold out before times were kept were all given
 * the moment that began).
 */
const SOLD_OUT_AFTER_LAST_ORDER = "25 hours";

/** Sums and counts come back as bigint (a string from postgres.js). */
const n = (value: unknown) => (value === null || value === undefined ? 0 : Number(value));
const iso = (at: Date | string | null) => (at === null ? null : new Date(at).toISOString());

/** SQL: when event `e` first went live (event_moderation_log_event_idx). */
const FIRST_PUBLISHED = `(select min(l.created_at) from public.event_moderation_log l where l.event_id = e.id and l.action = 'approved')`;
/** SQL: the people event `e`'s ticket types admit in all. */
const CAPACITY = `(select coalesce(sum(tt.quantity_available), 0) from public.ticket_types tt where tt.event_id = e.id)`;

const EVENT_NOT_FOUND = "Event not found.";

/** The caller's own events, in the order asked (`askedFor`), for a caller with Pro. Theirs or not is settled before Pro is. */
async function proEvents(req: Request, deps: Deps, askedFor: () => string[]): Promise<{ events: EventRecord[]; organiserId: string }> {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const { organiserId } = await requireApprovedOrganiser(deps.db, caller);
  const events = await Promise.all(
    askedFor().map(async (eventId) => {
      const event = await findEventById(deps.db, eventId, { log: false });
      if (!event || event.organiserId !== organiserId) throw new HttpError(404, EVENT_NOT_FOUND);
      return event;
    }),
  );
  await requirePro(deps, organiserId);
  const external = events.find((event) => event.ticketingMode === "external");
  if (external) {
    throw new HttpError(409, `Tickets for ${external.title} are sold on another site, so there are no sales to report on.`, undefined, {
      code: "external_ticketing",
    });
  }
  return { events, organiserId };
}

// ---------------------------------------------------------------------------
// Sales pace
// ---------------------------------------------------------------------------

/** Running totals, furthest from the event first. */
function pacePoints(days: { daysBefore: number; tickets: number }[]): PacePoint[] {
  let total = 0;
  return [...days]
    .sort((a, b) => b.daysBefore - a.daysBefore)
    .filter((day) => day.tickets > 0)
    .map((day) => ({ ...day, total: (total += day.tickets) }));
}

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function usualPace(earlier: PaceEvent[]): SalesPace["usual"] {
  const counted = earlier
    .filter((e) => e.ticketsSold >= INSIGHT_MINIMUMS.earlierTickets)
    .map((e) => e.atThisPoint)
    .sort((a, b) => a - b);
  if (counted.length < INSIGHT_MINIMUMS.earlierEvents) return null;
  return { events: counted.length, lowest: counted[0], median: median(counted), highest: counted[counted.length - 1] };
}

async function salesPace(db: Db, event: EventRecord, organiserId: string, now: Date): Promise<SalesPace> {
  // This one, and the organiser's own before it that had a sale.
  const chosen = await db.query<{ id: string; title: string; starts_at: Date | string; time_zone: AustralianTimeZone; capacity: unknown }>(
    `select e.id, e.title, e.starts_at, e.time_zone, ${CAPACITY} as capacity
       from public.events e
      where e.id = any(array_append(array(
                     select p.id from public.events p
                      where p.organiser_id = $1 and p.id <> $2 and p.starts_at < $3::text::timestamptz and p.ends_at <= now()
                        and p.status = 'published' and p.ticketing_mode = 'sheltuh'
                        and exists (select 1 from public.orders o where o.event_id = p.id and o.status = 'paid')
                      order by p.starts_at desc, p.id limit ${EARLIER_EVENTS}), $2::uuid))
      order by e.starts_at desc, e.id`,
    [organiserId, event.eventId, event.startsAt],
  );
  const started = Date.parse(event.startsAt) <= now.getTime();
  const secondsToGo = Math.max(0, (Date.parse(event.startsAt) - now.getTime()) / 1000);
  const days = await db.query<{ event_id: string; days_before: number; tickets: unknown; at_point: unknown }>(
    `select o.event_id,
            least(${MAX_DAYS_BEFORE}, greatest(0, (e.starts_at at time zone e.time_zone)::date - (o.created_at at time zone e.time_zone)::date))
              as days_before,
            sum(${TICKETS}) as tickets,
            sum(${TICKETS}) filter (where o.created_at <= e.starts_at - make_interval(secs => $2::float8)) as at_point
       from public.orders o join public.events e on e.id = o.event_id
      where o.event_id = any($1::uuid[]) and o.status = 'paid'
      group by 1, 2`,
    [chosen.map((e) => e.id), secondsToGo],
  );

  const paces = chosen.map((e): PaceEvent => {
    const rows = days.filter((day) => day.event_id === e.id);
    const ticketsSold = rows.reduce((sum, day) => sum + n(day.tickets), 0);
    return {
      eventId: e.id,
      title: e.title,
      startsAt: new Date(e.starts_at).toISOString(),
      timeZone: e.time_zone,
      ticketsSold,
      atThisPoint: started ? ticketsSold : rows.reduce((sum, day) => sum + n(day.at_point), 0),
      capacity: n(e.capacity),
      points: pacePoints(rows.map((day) => ({ daysBefore: day.days_before, tickets: n(day.tickets) }))),
    };
  });
  const own = paces.find((e) => e.eventId === event.eventId);
  const earlierEvents = paces.filter((e) => e.eventId !== event.eventId && e.ticketsSold > 0);
  const timeZone = event.timeZone ?? PLATFORM_TIME_ZONE;
  const today = wallClockParts(now, timeZone).date;
  return {
    ticketsSold: own?.ticketsSold ?? 0,
    capacity: own?.capacity ?? 0,
    daysBefore: started
      ? null
      : Math.min(MAX_DAYS_BEFORE, rangeLength({ from: today, to: wallClockParts(new Date(event.startsAt), timeZone).date }) - 1),
    points: own?.points ?? [],
    earlierEvents,
    usual: usualPace(earlierEvents),
  };
}

// ---------------------------------------------------------------------------
// When tickets sell
// ---------------------------------------------------------------------------

async function salesTimes(db: Db, event: EventRecord): Promise<SalesTimes> {
  const rows = await db.query<{ weekday: number; hour: number; orders: number; tickets: unknown }>(
    `select extract(isodow from x.at)::int as weekday, extract(hour from x.at)::int as hour,
            count(*)::int as orders, sum(x.tickets) as tickets
       from (select o.created_at at time zone $2 as at, ${TICKETS} as tickets
               from public.orders o where o.event_id = $1 and o.status = 'paid') x
      group by 1, 2 order by 1, 2`,
    [event.eventId, event.timeZone ?? PLATFORM_TIME_ZONE],
  );
  const cells = rows.map((r) => ({ weekday: r.weekday, hour: r.hour, orders: r.orders, tickets: n(r.tickets) }));
  const sumOf = (some: typeof cells) => ({
    orders: some.reduce((sum, c) => sum + c.orders, 0),
    tickets: some.reduce((sum, c) => sum + c.tickets, 0),
  });
  const all = sumOf(cells);
  return {
    orders: all.orders,
    ticketsSold: all.tickets,
    enough: all.orders >= INSIGHT_MINIMUMS.orders,
    byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, ...sumOf(cells.filter((c) => c.hour === hour)) })),
    byWeekday: Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, ...sumOf(cells.filter((c) => c.weekday === i + 1)) })),
    cells,
  };
}

// ---------------------------------------------------------------------------
// Arrivals
// ---------------------------------------------------------------------------

/**
 * Tickets of paid orders, and those checked in, per event: as the door's own
 * counts. The orders are narrowed by event too (an order's tickets are its
 * event's), or a big event reads everyone's.
 */
async function doorCounts(db: Db, eventIds: string[]): Promise<Map<string, { checkedIn: number; ticketsSold: number }>> {
  const rows = await db.query<{ event_id: string; checked_in: number; sold: number }>(
    `select t.event_id, count(t.checked_in_at)::int as checked_in, count(*)::int as sold
       from public.tickets t join public.orders o on o.id = t.order_id and o.status = 'paid'
      where t.event_id = any($1::uuid[]) and o.event_id = any($1::uuid[]) group by 1`,
    [eventIds],
  );
  return new Map(rows.map((r) => [r.event_id, { checkedIn: r.checked_in, ticketsSold: r.sold }]));
}

const NOBODY = { checkedIn: 0, ticketsSold: 0 };

async function arrivals(db: Db, event: EventRecord, now: Date): Promise<Arrivals> {
  const [counts, rows] = await Promise.all([
    doorCounts(db, [event.eventId]),
    // Every zone an event can be in is a whole number of quarter hours from UTC, so these are its quarter hours too.
    db.query<{ at: number; people: number }>(
      `select (floor(extract(epoch from t.checked_in_at) / ${ARRIVAL_MINUTES * 60}) * ${ARRIVAL_MINUTES * 60})::float8 as at, count(*)::int as people
         from public.tickets t join public.orders o on o.id = t.order_id and o.status = 'paid'
        where t.event_id = $1 and o.event_id = $1 and t.checked_in_at is not null
        group by 1 order by 1`,
      [event.eventId],
    ),
  ]);
  const count = counts.get(event.eventId) ?? NOBODY;
  const door = doorScans(count, event.endsAt, now.getTime());
  return {
    door,
    ...count,
    enough: door === "counted" && count.checkedIn >= INSIGHT_MINIMUMS.scanned,
    minutes: ARRIVAL_MINUTES,
    buckets: rows.map((r) => ({ at: new Date(r.at * 1000).toISOString(), people: r.people })),
  };
}

// ---------------------------------------------------------------------------
// Ticket releases
// ---------------------------------------------------------------------------

interface ReleaseRow {
  id: string;
  name: string;
  price_cents: number;
  quantity_available: number;
  sold_out: boolean;
  ever_sold_out: boolean;
  /** Null when it never sold out, or the recorded time can't be when it did. */
  sold_out_at: Date | string | null;
  follows: boolean;
  waiting_for: string | null;
  published_at: Date | string | null;
  added_at: Date | string | null;
  tickets: unknown;
  first_sale: Date | string | null;
  last_sale: Date | string | null;
}

/** When a ticket type went on sale, from what's recorded: nothing is guessed. `above` is the one before it in the event's order. */
function onSale(row: ReleaseRow, above: ReleaseRow | undefined): Pick<TicketReleaseTiming, "onSale" | "onSaleFrom" | "waitingFor"> {
  if (row.waiting_for !== null) return { onSale: "waiting", onSaleFrom: null, waitingFor: row.waiting_for };
  if (row.published_at === null) return { onSale: "not_published", onSaleFrom: null, waitingFor: null };
  const unknown = { onSale: "unknown", onSaleFrom: null, waitingFor: null } as const;
  const after = row.follows && above !== undefined;
  if (after && above.sold_out_at === null) return unknown;
  const from = Math.max(
    ...[row.published_at, row.added_at, after ? above.sold_out_at : null].map((at) => (at === null ? 0 : new Date(at).getTime())),
  );
  // Sold before that: the setting, or the ticket, was changed since.
  if (row.first_sale !== null && new Date(row.first_sale).getTime() < from) return unknown;
  return { onSale: after ? "after_previous" : "from_publish", onSaleFrom: new Date(from).toISOString(), waitingFor: null };
}

async function releases(db: Db, event: EventRecord): Promise<TicketReleaseTiming[]> {
  const rows = await db.query<ReleaseRow>(
    `with sales as (
       select tt.id, sum((li ->> 'quantity')::int * coalesce((li ->> 'admits')::int, 1)) filter (where o.status = 'paid') as tickets,
              min(o.created_at) filter (where o.status = 'paid') as first_sale,
              max(o.created_at) filter (where o.status = 'paid') as last_sale,
              -- A refunded order counted when the tickets ran out.
              max(o.created_at) filter (where o.created_at <= tt.sold_out_at) as last_before_sold_out
         from public.orders o
        cross join lateral jsonb_array_elements(o.line_items) li
         join public.ticket_types tt on tt.event_id = o.event_id and tt.id = li ->> 'ticketTypeId'
        where o.event_id = $1 and o.status in ('paid', 'refunded')
        group by tt.id
     )
     select tt.id, tt.name, tt.price_cents, tt.quantity_available, tt.quantity_sold >= tt.quantity_available as sold_out,
            tt.sold_out_at is not null as ever_sold_out,
            case when tt.sold_out_at <= s.last_before_sold_out + interval '${SOLD_OUT_AFTER_LAST_ORDER}' then tt.sold_out_at end as sold_out_at,
            tt.opens_after_previous as follows, k.blocker_name as waiting_for, ${FIRST_PUBLISHED} as published_at,
            -- Added to the event after it was made: the first logged edit that has it and didn't before.
            (select min(l.created_at) from public.event_moderation_log l
              where l.event_id = e.id and l.details #> '{ticketTypes,new}' @> jsonb_build_array(jsonb_build_object('id', tt.id))
                and not l.details #> '{ticketTypes,old}' @> jsonb_build_array(jsonb_build_object('id', tt.id))) as added_at,
            s.tickets, s.first_sale, s.last_sale
       from public.ticket_types tt
       join public.events e on e.id = tt.event_id
       left join sales s on s.id = tt.id
       left join private.ticket_type_locks($1) k on k.ticket_type_id = tt.id
      where tt.event_id = $1
      order by tt.position, tt.id`,
    [event.eventId],
  );
  return rows.map((row, i) => ({
    ticketTypeId: row.id,
    name: row.name,
    priceCents: row.price_cents,
    quantityAvailable: row.quantity_available,
    ticketsSold: n(row.tickets),
    ...onSale(row, rows[i - 1]),
    firstSaleAt: iso(row.first_sale),
    lastSaleAt: iso(row.last_sale),
    soldOut: row.sold_out,
    everSoldOut: row.ever_sold_out,
    soldOutAt: iso(row.sold_out_at),
  }));
}

/**
 * GET /api/organisers/me/events/[eventId]/insights: 200 EventInsights. 401;
 * 403 not an approved organiser; 404 not their event; 402 `pro_required`; 409
 * `external_ticketing`. `private, no-store`.
 */
export const getEventInsights: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { events, organiserId } = await proEvents(req, deps, () => [eventId]);
  const [event] = events;
  const now = new Date();
  const [pace, times, door, timing] = await Promise.all([
    salesPace(deps.db, event, organiserId, now),
    salesTimes(deps.db, event),
    arrivals(deps.db, event, now),
    releases(deps.db, event),
  ]);
  const insights: EventInsights = {
    event: eventSummary(event),
    generatedAt: now.toISOString(),
    salesPace: pace,
    salesTimes: times,
    arrivals: door,
    releases: timing,
  };
  return okPrivate(insights);
};

// ---------------------------------------------------------------------------
// Events side by side
// ---------------------------------------------------------------------------

function parseCompared(raw: string | null): string[] {
  const ids = (raw ?? "").split(",").map((id) => id.trim().toLowerCase()).filter(Boolean);
  const { min, max } = COMPARE_EVENTS;
  if (ids.length < min || ids.length > max) fail({ events: `Choose ${min} to ${max} events.` });
  if (new Set(ids).size !== ids.length) fail({ events: "Choose each event once." });
  if (!ids.every(isUuid)) throw new HttpError(404, EVENT_NOT_FOUND);
  return ids;
}

/**
 * GET /api/organisers/me/insights/compare?events=id,id: 200 EventComparison,
 * each event's whole life so far. 400 `fieldErrors.events`; 404 for all of
 * them when one isn't the caller's; otherwise as getEventInsights.
 */
export const compareEvents: Handler = async (req, _params, deps) => {
  const { events } = await proEvents(req, deps, () => parseCompared(new URL(req.url).searchParams.get("events")));
  const ids = events.map((event) => event.eventId);
  const { db } = deps;
  const now = Date.now();
  const [since, facts, sales, views, door] = await Promise.all([
    viewsTrackedSince(db),
    db.query<{ id: string; capacity: unknown; published_at: Date | string | null; view_cap: boolean }>(
      `select e.id, ${CAPACITY} as capacity, ${FIRST_PUBLISHED} as published_at,
              exists (select 1 from private.event_view_cap_days c where c.event_id = e.id) as view_cap
         from public.events e where e.id = any($1::uuid[])`,
      [ids],
    ),
    db.query<{ event_id: string; orders: number; tickets: unknown; gross: unknown; fees: unknown; last_week: unknown }>(
      `select o.event_id, count(*)::int as orders, sum(${TICKETS}) as tickets, sum(${ORGANISER_GROSS})::bigint as gross,
              sum(${BOOKING_FEES})::bigint as fees,
              sum(${TICKETS}) filter (where o.created_at >= e.starts_at - interval '7 days' and o.created_at < e.starts_at) as last_week
         from public.orders o join public.events e on e.id = o.event_id
        where o.event_id = any($1::uuid[]) and o.status = 'paid' group by 1`,
      [ids],
    ),
    db.query<{ event_id: string; views: unknown }>(
      `select v.event_id, sum(v.views)::bigint as views from public.event_view_counts v where v.event_id = any($1::uuid[]) group by 1`,
      [ids],
    ),
    doorCounts(db, ids),
  ]);

  const today = melbourneDateOf();
  const comparison: EventComparison = {
    viewsTrackedSince: since,
    events: events.map((event) => {
      const fact = facts.find((f) => f.id === event.eventId);
      const sold = sales.find((s) => s.event_id === event.eventId);
      const sums: OrderSums = sold
        ? { orders: sold.orders, ticketsSold: n(sold.tickets), grossCents: n(sold.gross), feesCents: n(sold.fees) }
        : NO_ORDERS;
      const count = door.get(event.eventId) ?? NOBODY;
      const wholeLife = { from: melbourneDateOf(event.createdAt), to: today };
      return {
        event: eventSummary(event),
        totals: totals(
          sums,
          n(views.find((v) => v.event_id === event.eventId)?.views),
          viewsComplete(wholeLife, since),
          fact?.view_cap === true,
        ),
        capacity: n(fact?.capacity),
        onSaleFrom: iso(fact?.published_at ?? null),
        ticketsInLastWeek: Date.parse(event.startsAt) <= now ? n(sold?.last_week) : null,
        door: doorScans(count, event.endsAt, now),
        checkedIn: count.checkedIn,
      };
    }),
  };
  return okPrivate(comparison);
};
