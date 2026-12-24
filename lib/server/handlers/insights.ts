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
import { concurrencyLimit, type Db } from "../db";
import type { Deps } from "../deps";
import { requirePro } from "../host-plan";
import { HttpError, okPrivate } from "../http";
import { isUuid } from "../pagination";
import { takeReportTurn } from "../report-limit";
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

/** The database for one report: two of its queries at a time, so a report never holds every connection there is (POOL_MAX, ../db.ts). */
function oneReport(db: Db): Db {
  const limit = concurrencyLimit(2);
  return { query: (text, params, options) => limit(() => db.query(text, params, options)) };
}

interface ProReport {
  events: EventRecord[];
  organiserId: string;
  /** For the report's own queries (oneReport). */
  db: Db;
}

/**
 * The caller's own events, in the order asked (`askedFor`), for a caller with
 * Pro. Theirs or not is settled before Pro is. Takes one report from their
 * allowance last, so a refusal costs nothing.
 */
async function proReport(req: Request, deps: Deps, askedFor: () => string[]): Promise<ProReport> {
  const db = oneReport(deps.db);
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const { organiserId } = await requireApprovedOrganiser(deps.db, caller);
  const events = await Promise.all(
    askedFor().map(async (eventId) => {
      const event = await findEventById(db, eventId, { log: false });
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
  await takeReportTurn(deps, caller.userId, "insights");
  return { events, organiserId, db };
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
    .flatMap((e) => (e.atThisPoint === null ? [] : [e.atThisPoint]))
    .sort((a, b) => a - b);
  if (counted.length < INSIGHT_MINIMUMS.earlierEvents) return null;
  return { events: counted.length, lowest: counted[0], median: median(counted), highest: counted[counted.length - 1] };
}

async function salesPace(db: Db, event: EventRecord, organiserId: string, now: Date): Promise<SalesPace> {
  // This one, and the organiser's own before it that had a sale.
  const chosen = await db.query<{
    id: string;
    title: string;
    starts_at: Date | string;
    time_zone: AustralianTimeZone;
    capacity: unknown;
    published_at: Date | string | null;
  }>(
    `select e.id, e.title, e.starts_at, e.time_zone, ${CAPACITY} as capacity, ${FIRST_PUBLISHED} as published_at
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
  // Time that passes, not days on the calendar: a clock change on the way doesn't move the point.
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
    const thisPoint = new Date(e.starts_at).getTime() - secondsToGo * 1000;
    // Not live yet that far ahead: it hadn't sold none, it couldn't sell.
    const live = e.published_at !== null && new Date(e.published_at).getTime() <= thisPoint;
    return {
      eventId: e.id,
      title: e.title,
      startsAt: new Date(e.starts_at).toISOString(),
      timeZone: e.time_zone,
      ticketsSold,
      atThisPoint: started ? ticketsSold : live ? rows.reduce((sum, day) => sum + n(day.at_point), 0) : null,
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
  sold_out_at: Date | string | null;
  /** That time fits the ticket's last order (SOLD_OUT_AFTER_LAST_ORDER). */
  sold_out_by_order: boolean | null;
  follows: boolean;
  waiting_for: string | null;
  published_at: Date | string | null;
  /** When it last went live again after being taken down; null if it never was. */
  republished_at: Date | string | null;
  tickets: unknown;
  first_sale: Date | string | null;
  last_sale: Date | string | null;
}

/** What a logged edit says of a ticket type. `waits`: it opens after the one above. */
interface LoggedTicket {
  id: string;
  waits: boolean;
  quantity: number | null;
}

/**
 * One logged change to the event's ticket types. An admin's edit lists them
 * all, in order; a release or a lock change only its own, and a release leaves
 * `waits` out: only a difference between `old` and `new` means anything.
 */
interface TicketEdit {
  at: number;
  old: LoggedTicket[];
  new: LoggedTicket[];
}

const at = (value: Date | string) => new Date(value).getTime();
const find = (tickets: LoggedTicket[], id: string) => tickets.find((t) => t.id === id);

/** When it first sold out, if what's recorded is when it did; null when it isn't, or it never has. */
function soldOutTime(row: ReleaseRow, edits: TicketEdit[]): number | null {
  if (row.sold_out_at === null) return null;
  const time = at(row.sold_out_at);
  if (row.sold_out_by_order) return time;
  // An admin cut it to what had sold: the edit and the time are saved together.
  const cut = edits.some((edit) => {
    const [before, after] = [find(edit.old, row.id)?.quantity, find(edit.new, row.id)?.quantity];
    return edit.at === time && before != null && after != null && after < before;
  });
  return cut ? time : null;
}

const UNKNOWN = { onSale: "unknown", onSaleFrom: null, waitingFor: null } as const;

/**
 * When a ticket type first went on sale, from what's recorded: nothing is
 * guessed. `above` is the one before it in the event's order now. It opened
 * with the event (or when it was added), unless it was waiting then: in that
 * case when the one above sold out or somebody stopped it waiting, whichever
 * was first. Being made to wait later doesn't change when it first opened.
 */
function onSale(
  row: ReleaseRow,
  above: ReleaseRow | undefined,
  edits: TicketEdit[],
): Pick<TicketReleaseTiming, "onSale" | "onSaleFrom" | "waitingFor"> {
  if (row.published_at === null) return { onSale: "not_published", onSaleFrom: null, waitingFor: null };
  if (row.waiting_for !== null) return { onSale: "waiting", onSaleFrom: null, waitingFor: row.waiting_for };

  const added = edits.findLast((edit) => find(edit.new, row.id) && !find(edit.old, row.id));
  const start = Math.max(at(row.published_at), added?.at ?? 0);

  // Each time its waiting was turned on or off, oldest first. They must lead to how it is now, or some weren't logged.
  const changes = edits.flatMap((edit) => {
    const [before, after] = [find(edit.old, row.id), find(edit.new, row.id)];
    return before && after && before.waits !== after.waits && edit.at >= (added?.at ?? 0) ? [{ at: edit.at, waits: after.waits }] : [];
  });
  if (changes.some((change, i) => i > 0 && change.waits === changes[i - 1].waits)) return UNKNOWN;
  if (changes.length > 0 && changes[changes.length - 1].waits !== row.follows) return UNKNOWN;
  const waitedAtFirst = changes.length > 0 ? !changes[0].waits : row.follows;
  const waitedAtStart = changes.findLast((change) => change.at <= start)?.waits ?? waitedAtFirst;

  let from = start;
  let how: "from_publish" | "after_previous" | "opened_by_host" = "from_publish";
  if (waitedAtStart) {
    // The one above it must have been the same all along: its place in the order can change too.
    const moved = edits.some(
      (edit) =>
        edit.at > start &&
        [edit.old, edit.new].some((tickets) => {
          const i = tickets.findIndex((t) => t.id === row.id);
          return tickets.length > 1 && i >= 0 && tickets[i].waits && tickets[i - 1]?.id !== above?.id;
        }),
    );
    if (!above || moved) return UNKNOWN;
    const soldOut = soldOutTime(above, edits);
    if (above.sold_out_at !== null && soldOut === null) return UNKNOWN;
    const opened = changes.find((change) => change.at > start && !change.waits)?.at ?? Infinity;
    from = Math.max(start, Math.min(soldOut ?? Infinity, opened));
    if (from === Infinity) return UNKNOWN;
    if (from > start) how = opened < (soldOut ?? Infinity) ? "opened_by_host" : "after_previous";
  }

  const firstSale = row.first_sale === null ? null : at(row.first_sale);
  // Sold before that: something wasn't logged.
  if (firstSale !== null && firstSale < from) return UNKNOWN;
  // While an event is down its host can change the tickets, and that isn't logged: only a sale before shows it was on sale.
  if (row.republished_at !== null && from < at(row.republished_at) && (firstSale === null || firstSale >= at(row.republished_at))) {
    return UNKNOWN;
  }
  return { onSale: how, onSaleFrom: new Date(from).toISOString(), waitingFor: null };
}

/** SQL: one side of a logged ticket type change as LoggedTicket[], in the event's order. */
const loggedTickets = (side: "old" | "new") => `coalesce((
  select jsonb_agg(jsonb_build_object('id', x.t ->> 'id', 'waits', coalesce((x.t ->> 'opensAfterPrevious')::boolean, false),
                                      'quantity', (x.t ->> 'quantityAvailable')::int) order by x.ord)
    from jsonb_array_elements(case when jsonb_typeof(l.details #> '{ticketTypes,${side}}') = 'array'
                                   then l.details #> '{ticketTypes,${side}}' else '[]'::jsonb end) with ordinality as x (t, ord)), '[]'::jsonb)`;

async function releases(db: Db, event: EventRecord): Promise<TicketReleaseTiming[]> {
  const [rows, log] = await Promise.all([
    db.query<ReleaseRow>(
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
       ), live as (
         select min(l.created_at) as published_at, case when count(*) > 1 then max(l.created_at) end as republished_at
           from public.event_moderation_log l where l.event_id = $1 and l.action = 'approved'
       )
       select tt.id, tt.name, tt.price_cents, tt.quantity_available, tt.quantity_sold >= tt.quantity_available as sold_out, tt.sold_out_at,
              tt.sold_out_at <= s.last_before_sold_out + interval '${SOLD_OUT_AFTER_LAST_ORDER}' as sold_out_by_order,
              tt.opens_after_previous as follows, k.blocker_name as waiting_for, live.published_at, live.republished_at,
              s.tickets, s.first_sale, s.last_sale
         from public.ticket_types tt
        cross join live
         left join sales s on s.id = tt.id
         left join private.ticket_type_locks($1) k on k.ticket_type_id = tt.id
        where tt.event_id = $1
        order by tt.position, tt.id`,
      [event.eventId],
    ),
    db.query<{ at: Date | string; old: LoggedTicket[]; new: LoggedTicket[] }>(
      `select l.created_at as at, ${loggedTickets("old")} as old, ${loggedTickets("new")} as new
         from public.event_moderation_log l
        where l.event_id = $1 and l.action = 'edited' and l.details ? 'ticketTypes'
        order by l.id`,
      [event.eventId],
    ),
  ]);
  const edits: TicketEdit[] = log.map((entry) => ({ at: at(entry.at), old: entry.old, new: entry.new }));
  return rows.map((row, i) => {
    const soldOutAt = soldOutTime(row, edits);
    return {
      ticketTypeId: row.id,
      name: row.name,
      priceCents: row.price_cents,
      quantityAvailable: row.quantity_available,
      ticketsSold: n(row.tickets),
      ...onSale(row, rows[i - 1], edits),
      firstSaleAt: iso(row.first_sale),
      lastSaleAt: iso(row.last_sale),
      soldOut: row.sold_out,
      everSoldOut: row.sold_out_at !== null,
      soldOutAt: soldOutAt === null ? null : new Date(soldOutAt).toISOString(),
    };
  });
}

/**
 * GET /api/organisers/me/events/[eventId]/insights: 200 EventInsights. 401;
 * 403 not an approved organiser; 404 not their event; 402 `pro_required`; 409
 * `external_ticketing`; 429 (REPORT_LIMITS). `private, no-store`.
 */
export const getEventInsights: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { events, organiserId, db } = await proReport(req, deps, () => [eventId]);
  const [event] = events;
  const now = new Date();
  const [pace, times, door, timing] = await Promise.all([
    salesPace(db, event, organiserId, now),
    salesTimes(db, event),
    arrivals(db, event, now),
    releases(db, event),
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
  const { events, db } = await proReport(req, deps, () => parseCompared(new URL(req.url).searchParams.get("events")));
  const ids = events.map((event) => event.eventId);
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
