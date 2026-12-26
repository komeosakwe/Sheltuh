import type {
  AnalyticsDay,
  AnalyticsEventSummary,
  AnalyticsOverview,
  AnalyticsOverviewEvent,
  AnalyticsTotals,
  DateRange,
  EventAnalytics,
  EventStatus,
  OutboundClickStats,
  SourceViews,
  TrackingLinkStats,
} from "@/lib/api/types";
import { VIEW_SOURCES } from "@/lib/api/types";
import type { FeePolicy } from "@/lib/types";
import { PLATFORM_TIME_ZONE, type AustralianTimeZone, type StateCode } from "@/lib/time-zones";
import { requireAdmin, requireCaller } from "../auth";
import { DEFAULT_RANGE_DAYS, addDays, melbourneDateOf, parseAnalyticsQuery, previousPeriod } from "../analytics-range";
import {
  NO_ORDERS,
  conversionRate,
  dailySeries,
  eventAnalyticsCsv,
  money,
  outboundStats,
  overviewCsv,
  type OutboundDayRow,
  ticketTypeSales,
  totals,
  viewsComplete,
  type LineGroup,
  type OrderSums,
} from "../analytics-report";
import { csvResponse } from "../csv";
import type { Db } from "../db";
import type { Deps } from "../deps";
import { okPrivate } from "../http";
import { takeReportTurn } from "../report-limit";
import type { Handler } from "../route";
import type { EventRecord, TicketingMode } from "../types";
import { eventAttendance } from "./check-ins";
import { requireEventForAdmin, requireOwnEvent } from "./event-queries";
import { requireApprovedOrganiser } from "./organiser-guard";

/**
 * Organiser analytics (docs/architecture.md, "Organiser analytics"). Only an
 * approved organiser, and only their own events: another organiser's event
 * is a 404, and admins get nothing extra here (no organiser of their own:
 * 403). Every response is `private, no-store`.
 *
 * Sales are `paid` orders only (free orders are A$0 paid orders), counted on
 * the Melbourne day the order was placed, with money from the orders' own
 * snapshots, less any Support Sheltüh and any partial refund
 * (ORGANISER_GROSS, BOOKING_FEES). Views are the aggregate daily counters
 * (event_view_counts).
 */

const TZ = "Australia/Melbourne";

/** SQL: order `o` is paid and was placed within the Melbourne dates $from..$to (parameter names, e.g. "$2"). */
const paidInRange = (from: string, to: string) => `o.status = 'paid'
  and o.created_at >= (${from}::date::timestamp at time zone '${TZ}')
  and o.created_at < ((${to}::date + 1)::timestamp at time zone '${TZ}')`;

/** SQL: tickets in order `o`, counted in people (a group ticket's line is its quantity x the people it admits; money is per ticket). */
export const TICKETS = `(select coalesce(sum((li ->> 'quantity')::int * coalesce((li ->> 'admits')::int, 1)), 0) from jsonb_array_elements(o.line_items) li)`;

/**
 * SQL: `cents` (an integer expression over order `o`) less its share of a
 * partial refund: an estimate. A partly refunded order stays `paid`, and only
 * the amount refunded is known, never what it was for or how it was split
 * (docs/architecture.md, "Refunds made in Stripe"), so it's shared across the
 * payment in proportion. That matches Stripe only when the refund also
 * reversed the transfer and refunded the application fee. Otherwise the
 * organiser's real share differs, most plainly for a refund of:
 * - Support Sheltüh only: Sheltüh pays it and the organiser keeps their whole
 *   net, so gross, fees and net here are too low;
 * - the tickets only (the support kept): the organiser gives back their whole
 *   net, so what's left here is too high.
 * With no support in the order (paused, so every new one) gross is exact.
 */
const lessRefund = (cents: string) => `(case when o.amount_refunded_cents > 0 and o.total_cents > 0
  then round((${cents})::numeric * greatest(o.total_cents - o.amount_refunded_cents, 0) / o.total_cents)::int
  else ${cents} end)`;

/**
 * SQL: what order `o` brought in for the organiser's event: what the buyer
 * paid less any Support Sheltüh, which is all the platform's (it's in
 * total_cents, never in application_fee_cents), and less any partial refund.
 * Gross, fees and net never include support, so net (gross − fees) is still
 * the organiser's share. Always paired with BOOKING_FEES.
 */
export const ORGANISER_GROSS = lessRefund("(o.total_cents - o.support_cents)");

/** SQL: the platform's booking fee on order `o`, less its share of any partial refund. */
export const BOOKING_FEES = lessRefund("o.application_fee_cents");

/** SQL: the Melbourne day order `o` was placed. */
const ORDER_DAY = `(o.created_at at time zone '${TZ}')::date`;

/** Most events listed in the overview (the totals cover every event). */
export const OVERVIEW_EVENT_LIMIT = 500;

type Row = Record<string, unknown>;

/** Sums come back as bigint (a string from postgres.js); all fit in a double exactly. */
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

function orderSums(row: Row | undefined): OrderSums {
  if (!row) return NO_ORDERS;
  return { orders: n(row.orders), ticketsSold: n(row.tickets), grossCents: n(row.gross), feesCents: n(row.fees) };
}

/**
 * The first Melbourne day with view counts still available: when counting
 * started, or the 25-month retention horizon if that's later. Null if view
 * counting was never set up.
 */
export async function viewsTrackedSince(db: Db): Promise<string | null> {
  const [row] = await db.query<{ since: string }>(
    `select greatest(s.views_tracked_since, ((now() at time zone '${TZ}')::date - interval '25 months')::date)::text as since
       from private.analytics_settings s`,
  );
  return row?.since ?? null;
}

async function requireOrganiserCaller(req: Request, deps: Deps) {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const { organiserId } = await requireApprovedOrganiser(deps.db, caller);
  return { organiserId, userId: caller.userId };
}

// ---------------------------------------------------------------------------
// One event
// ---------------------------------------------------------------------------

interface EventPeriod {
  /** Days the event's view cap was reached (views are a lower bound). */
  capDays: Set<string>;
  viewsTotal: number;
  viewsByDay: Map<string, number>;
  viewsBySource: Map<string, number>;
  viewsByCode: Map<string, number>;
  ordersTotal: OrderSums;
  ordersByDay: Map<string, OrderSums>;
  ordersByCode: Map<string, OrderSums>;
  /** Orders refunded in part, and what went back on them (cents, as Stripe reports it). */
  partialRefunds: { orders: number; refundedCents: number };
}

async function eventPeriod(db: Db, eventId: string, range: DateRange): Promise<EventPeriod> {
  const [views, orders, capped] = await Promise.all([
    db.query(
      `select v.day::text as day, v.source, v.link_code, sum(v.views)::bigint as views,
              grouping(v.day) as g_day, grouping(v.source) as g_source
         from public.event_view_counts v
        where v.event_id = $1 and v.day between $2::date and $3::date
        group by grouping sets ((v.day), (v.source), (v.link_code))`,
      [eventId, range.from, range.to],
    ),
    db.query(
      `select x.day::text as day, x.tracking_code, count(*)::int as orders, sum(x.tickets)::bigint as tickets,
              sum(x.gross_cents)::bigint as gross, sum(x.fees_cents)::bigint as fees,
              count(*) filter (where x.refunded_cents > 0)::int as part_orders, sum(x.refunded_cents)::bigint as part_refunded,
              grouping(x.day) as g_day, grouping(x.tracking_code) as g_code
         from (select ${ORDER_DAY} as day, o.amount_refunded_cents as refunded_cents, o.tracking_code, ${ORGANISER_GROSS} as gross_cents, ${BOOKING_FEES} as fees_cents, ${TICKETS} as tickets
                 from public.orders o
                where o.event_id = $1 and ${paidInRange("$2", "$3")}) x
        group by grouping sets ((), (x.day), (x.tracking_code))`,
      [eventId, range.from, range.to],
    ),
    db.query<{ day: string }>(
      `select c.day::text as day from private.event_view_cap_days c
        where c.event_id = $1 and c.day between $2::date and $3::date`,
      [eventId, range.from, range.to],
    ),
  ]);

  const period: EventPeriod = {
    capDays: new Set(capped.map((r) => r.day)),
    viewsTotal: 0,
    viewsByDay: new Map(),
    viewsBySource: new Map(),
    viewsByCode: new Map(),
    ordersTotal: NO_ORDERS,
    ordersByDay: new Map(),
    ordersByCode: new Map(),
    partialRefunds: { orders: 0, refundedCents: 0 },
  };
  for (const r of views) {
    if (n(r.g_day) === 0) {
      period.viewsByDay.set(r.day as string, n(r.views));
      period.viewsTotal += n(r.views);
    } else if (n(r.g_source) === 0) period.viewsBySource.set(r.source as string, n(r.views));
    else if (r.link_code) period.viewsByCode.set(r.link_code as string, n(r.views));
  }
  for (const r of orders) {
    if (n(r.g_day) === 0) period.ordersByDay.set(r.day as string, orderSums(r));
    else if (n(r.g_code) === 0) {
      if (r.tracking_code) period.ordersByCode.set(r.tracking_code as string, orderSums(r));
    } else {
      period.ordersTotal = orderSums(r);
      period.partialRefunds = { orders: n(r.part_orders), refundedCents: n(r.part_refunded) };
    }
  }
  return period;
}

/** Partly refunded orders' lines are kept apart (by total and amount refunded), so a refund comes off its own order's ticket types. */
async function ticketLineGroups(db: Db, eventId: string, range: DateRange): Promise<LineGroup[]> {
  const rows = await db.query(
    `select li ->> 'ticketTypeId' as id, max(li ->> 'ticketTypeName') as name, (li ->> 'unitPriceCents')::int as unit,
            li ->> 'feePolicy' as policy, coalesce((li ->> 'admits')::int, 1) as admits,
            case when o.amount_refunded_cents > 0 then o.total_cents end as part_total,
            nullif(o.amount_refunded_cents, 0) as part_refunded,
            sum((li ->> 'quantity')::int)::bigint as qty
       from public.orders o
      cross join lateral jsonb_array_elements(o.line_items) li
      where o.event_id = $1 and ${paidInRange("$2", "$3")}
      group by li ->> 'ticketTypeId', (li ->> 'unitPriceCents')::int, li ->> 'feePolicy', coalesce((li ->> 'admits')::int, 1), 6, 7
      order by 1, 3, 4, 5, 6 nulls first, 7`,
    [eventId, range.from, range.to],
  );
  return rows.map((r) => ({
    ticketTypeId: r.id as string,
    ticketTypeName: r.name as string,
    unitPriceCents: n(r.unit),
    feePolicy: r.policy as FeePolicy,
    quantity: n(r.qty),
    ...(n(r.admits) > 1 ? { admits: n(r.admits) } : {}),
    ...(n(r.part_total) > 0 ? { refund: { totalCents: n(r.part_total), refundedCents: n(r.part_refunded) } } : {}),
  }));
}

/** `viewsUnreliable`: the event's view cap was reached in the period, so no link gets a conversion rate either. */
function trackingLinkStats(
  links: { id: string; code: string; label: string }[],
  views: Map<string, number>,
  orders: Map<string, OrderSums>,
  viewsUnreliable: boolean,
): TrackingLinkStats[] {
  const stats = (code: string, link?: { id: string; label: string }): TrackingLinkStats => {
    const o = orders.get(code) ?? NO_ORDERS;
    const v = views.get(code) ?? 0;
    return {
      code,
      linkId: link?.id,
      label: link?.label,
      views: v,
      orders: o.orders,
      ticketsSold: o.ticketsSold,
      ...money(o.grossCents, o.feesCents),
      conversionRate: viewsUnreliable ? null : conversionRate(o.orders, v),
    };
  };
  const current = new Set(links.map((l) => l.code));
  const deleted = [...new Set([...views.keys(), ...orders.keys()])].filter((c) => !current.has(c)).sort();
  return [...links.map((l) => stats(l.code, l)), ...deleted.map((c) => stats(c))];
}

/** One event's ticket-link clicks over `range` (event_outbound_clicks, by its primary key). */
async function eventOutbound(db: Db, eventId: string, range: DateRange): Promise<OutboundClickStats> {
  const rows = await db.query<{ day: string; clicks: number; cap_reached: boolean }>(
    `select c.day::text as day, c.clicks, c.cap_reached from public.event_outbound_clicks c
      where c.event_id = $1 and c.day between $2::date and $3::date`,
    [eventId, range.from, range.to],
  );
  return outboundStats(range, new Map(rows.map((r) => [r.day, { clicks: n(r.clicks), capReached: r.cap_reached }])));
}

/**
 * People on the event's waitlist now (confirmed, not left): a count only.
 * Organisers never see who (docs/architecture.md, "Waitlist"). An external
 * event has no waitlist, so it's 0. event_waitlist_queue_idx.
 */
async function eventWaitlistCount(db: Db, eventId: string): Promise<number> {
  const [row] = await db.query<{ count: number }>(
    `select count(*)::int as count from private.event_waitlist w
      where w.event_id = $1 and w.confirmed_at is not null and w.unsubscribed_at is null`,
    [eventId],
  );
  return n(row?.count);
}

function periodTotals(p: EventPeriod, range: DateRange, since: string | null): AnalyticsTotals {
  return totals(p.ordersTotal, p.viewsTotal, viewsComplete(range, since), p.capDays.size > 0);
}

/** The event itself, as every report on one heads it. */
export function eventSummary(event: EventRecord): AnalyticsEventSummary {
  return {
    eventId: event.eventId,
    title: event.title,
    slug: event.slug,
    status: event.status,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timeZone: event.timeZone ?? PLATFORM_TIME_ZONE,
    state: event.state ?? "VIC",
    venueName: event.venueName,
    // An approval in its log (EVER_APPROVED_COLUMN, lib/server/records.ts), however long the log is.
    everPublished: event.ticketingLocked === true,
    ticketingMode: event.ticketingMode ?? "sheltuh",
  };
}

async function buildEventAnalytics(db: Db, event: EventRecord, qs: URLSearchParams): Promise<EventAnalytics> {
  const today = melbourneDateOf();
  const { range, compare } = parseAnalyticsQuery(qs, { from: melbourneDateOf(event.createdAt), today });
  const previousRange = compare ? previousPeriod(range) : undefined;

  const external = event.ticketingMode === "external";
  const [since, period, previous, groups, links, attendance, outbound, previousOutbound, waitlistCount] = await Promise.all([
    viewsTrackedSince(db),
    eventPeriod(db, event.eventId, range),
    previousRange ? eventPeriod(db, event.eventId, previousRange) : undefined,
    ticketLineGroups(db, event.eventId, range),
    db.query<{ id: string; code: string; label: string }>(
      `select l.id, l.code, l.label from public.event_tracking_links l where l.event_id = $1 order by l.created_at desc, l.id`,
      [event.eventId],
    ),
    eventAttendance(db, event.eventId),
    external ? eventOutbound(db, event.eventId, range) : undefined,
    external && previousRange ? eventOutbound(db, event.eventId, previousRange) : undefined,
    eventWaitlistCount(db, event.eventId),
  ]);

  const bySource: SourceViews[] = VIEW_SOURCES.map((source) => ({ source, views: period.viewsBySource.get(source) ?? 0 }));

  return {
    event: eventSummary(event),
    range,
    viewsTrackedSince: since,
    totals: periodTotals(period, range, since),
    byDay: dailySeries(range, period.viewsByDay, period.ordersByDay, since, period.capDays),
    bySource,
    byTicketType: ticketTypeSales(event.ticketTypes, groups, period.ordersTotal),
    trackingLinks: trackingLinkStats(links, period.viewsByCode, period.ordersByCode, period.capDays.size > 0),
    attendance,
    // External ticketing: clicks on the ticket link (sales happen elsewhere). Null for Sheltüh-ticketed events.
    outboundClicks: outbound ? { ...outbound, ...(previousOutbound ? { previous: previousOutbound } : {}) } : null,
    waitlistCount,
    partialRefunds: period.partialRefunds,
    ...(previous && previousRange
      ? {
          previous: {
            range: previousRange,
            totals: periodTotals(previous, previousRange, since),
            byDay: dailySeries(previousRange, previous.viewsByDay, previous.ordersByDay, since, previous.capDays),
          },
        }
      : {}),
  };
}

async function eventAnalyticsFor(req: Request, eventId: string, deps: Deps) {
  const organiser = await requireOrganiserCaller(req, deps);
  const event = await requireOwnEvent(deps.db, organiser.organiserId, eventId);
  await takeReportTurn(deps, organiser.userId, "analytics");
  return buildEventAnalytics(deps.db, event, new URL(req.url).searchParams);
}

/** GET /api/organisers/me/events/[eventId]/analytics?from&to&compare=prevPeriod */
export const getEventAnalytics: Handler<{ eventId: string }> = async (req, { eventId }, deps) =>
  okPrivate(await eventAnalyticsFor(req, eventId, deps));

/** GET /api/organisers/me/events/[eventId]/analytics.csv?from&to&compare=prevPeriod */
export const getEventAnalyticsCsv: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const analytics = await eventAnalyticsFor(req, eventId, deps);
  return csvResponse(
    `sheltuh-${analytics.event.slug}_${analytics.range.from}_${analytics.range.to}.csv`,
    eventAnalyticsCsv(analytics),
  );
};

/** An admin's view of any event: the same report as the organiser's (read-only, no buyer data). */
async function adminEventAnalyticsFor(req: Request, eventId: string, deps: Deps) {
  await requireAdmin(req, deps.verifyAccessToken);
  const event = await requireEventForAdmin(deps.db, eventId);
  return buildEventAnalytics(deps.db, event, new URL(req.url).searchParams);
}

/** GET /api/admin/events/[eventId]/analytics?from&to&compare=prevPeriod — admins only; any event (404 if none). */
export const adminGetEventAnalytics: Handler<{ eventId: string }> = async (req, { eventId }, deps) =>
  okPrivate(await adminEventAnalyticsFor(req, eventId, deps));

/** GET /api/admin/events/[eventId]/analytics.csv?from&to&compare=prevPeriod */
export const adminGetEventAnalyticsCsv: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const analytics = await adminEventAnalyticsFor(req, eventId, deps);
  return csvResponse(
    `sheltuh-${analytics.event.slug}_${analytics.range.from}_${analytics.range.to}.csv`,
    eventAnalyticsCsv(analytics),
  );
};

// ---------------------------------------------------------------------------
// Overview: every event of the organiser's
// ---------------------------------------------------------------------------

export interface OrganiserPeriod {
  /** Days any of the organiser's events reached its view cap, and the days per event. */
  capDays: Set<string>;
  capDaysByEvent: Map<string, Set<string>>;
  viewsTotal: number;
  viewsByEvent: Map<string, number>;
  viewsByDay: Map<string, number>;
  ordersTotal: OrderSums;
  ordersByEvent: Map<string, OrderSums>;
  ordersByDay: Map<string, OrderSums>;
}

export async function organiserPeriod(db: Db, organiserId: string, range: DateRange): Promise<OrganiserPeriod> {
  const [views, orders, capped] = await Promise.all([
    db.query(
      `select v.event_id, v.day::text as day, sum(v.views)::bigint as views,
              grouping(v.event_id) as g_event, grouping(v.day) as g_day
         from public.event_view_counts v
         join public.events e on e.id = v.event_id
        where e.organiser_id = $1 and v.day between $2::date and $3::date
        group by grouping sets ((), (v.event_id), (v.day))`,
      [organiserId, range.from, range.to],
    ),
    db.query(
      `select x.event_id, x.day::text as day, count(*)::int as orders, sum(x.tickets)::bigint as tickets,
              sum(x.gross_cents)::bigint as gross, sum(x.fees_cents)::bigint as fees,
              grouping(x.event_id) as g_event, grouping(x.day) as g_day
         from (select o.event_id, ${ORDER_DAY} as day, ${ORGANISER_GROSS} as gross_cents, ${BOOKING_FEES} as fees_cents, ${TICKETS} as tickets
                 from public.orders o
                where o.organiser_id = $1 and ${paidInRange("$2", "$3")}) x
        group by grouping sets ((), (x.event_id), (x.day))`,
      [organiserId, range.from, range.to],
    ),
    db.query<{ event_id: string; day: string }>(
      `select c.event_id, c.day::text as day
         from private.event_view_cap_days c
         join public.events e on e.id = c.event_id
        where e.organiser_id = $1 and c.day between $2::date and $3::date`,
      [organiserId, range.from, range.to],
    ),
  ]);

  const period: OrganiserPeriod = {
    capDays: new Set(capped.map((r) => r.day)),
    capDaysByEvent: new Map(),
    viewsTotal: 0,
    viewsByEvent: new Map(),
    viewsByDay: new Map(),
    ordersTotal: NO_ORDERS,
    ordersByEvent: new Map(),
    ordersByDay: new Map(),
  };
  for (const r of capped) {
    const days = period.capDaysByEvent.get(r.event_id) ?? new Set<string>();
    days.add(r.day);
    period.capDaysByEvent.set(r.event_id, days);
  }
  for (const r of views) {
    if (n(r.g_event) === 0) period.viewsByEvent.set(r.event_id as string, n(r.views));
    else if (n(r.g_day) === 0) period.viewsByDay.set(r.day as string, n(r.views));
    else period.viewsTotal = n(r.views);
  }
  for (const r of orders) {
    if (n(r.g_event) === 0) period.ordersByEvent.set(r.event_id as string, orderSums(r));
    else if (n(r.g_day) === 0) period.ordersByDay.set(r.day as string, orderSums(r));
    else period.ordersTotal = orderSums(r);
  }
  return period;
}

interface OrganiserOutbound {
  /** Any outbound-click counter in the range, for any of the organiser's events. */
  any: boolean;
  byEvent: Map<string, { total: number; unreliable: boolean }>;
  stats: OutboundClickStats;
}

/** Ticket-link clicks of all the organiser's events over `range`: per event, and per day across them. */
async function organiserOutbound(db: Db, organiserId: string, range: DateRange): Promise<OrganiserOutbound> {
  const rows = await db.query(
    `select c.event_id, c.day::text as day, sum(c.clicks)::bigint as clicks, bool_or(c.cap_reached) as capped,
            grouping(c.event_id) as g_event
       from public.event_outbound_clicks c
       join public.events e on e.id = c.event_id
      where e.organiser_id = $1 and c.day between $2::date and $3::date
      group by grouping sets ((c.event_id), (c.day))`,
    [organiserId, range.from, range.to],
  );
  const byEvent = new Map<string, { total: number; unreliable: boolean }>();
  const byDay = new Map<string, OutboundDayRow>();
  for (const r of rows) {
    if (n(r.g_event) === 0) byEvent.set(r.event_id as string, { total: n(r.clicks), unreliable: r.capped === true });
    else byDay.set(r.day as string, { clicks: n(r.clicks), capReached: r.capped === true });
  }
  return { any: rows.length > 0, byEvent, stats: outboundStats(range, byDay) };
}

function overviewPeriod(p: OrganiserPeriod, range: DateRange, since: string | null) {
  return {
    range,
    totals: totals(p.ordersTotal, p.viewsTotal, viewsComplete(range, since), p.capDays.size > 0),
    byDay: dailySeries(range, p.viewsByDay, p.ordersByDay, since, p.capDays) as AnalyticsDay[],
  };
}

async function buildOverview(db: Db, organiserId: string, qs: URLSearchParams): Promise<AnalyticsOverview> {
  const today = melbourneDateOf();
  const { range, compare } = parseAnalyticsQuery(qs, { from: addDays(today, -(DEFAULT_RANGE_DAYS - 1)), today });
  const previousRange = compare ? previousPeriod(range) : undefined;

  const [since, period, previous, events, outbound, previousOutbound, followers] = await Promise.all([
    viewsTrackedSince(db),
    organiserPeriod(db, organiserId, range),
    previousRange ? organiserPeriod(db, organiserId, previousRange) : undefined,
    // Upcoming (not yet ended) soonest first, then past most recent first.
    db.query<{
      id: string;
      title: string;
      slug: string;
      status: EventStatus;
      starts_at: string | Date;
      state: StateCode;
      time_zone: AustralianTimeZone;
      ticketing_mode: TicketingMode;
      has_external: boolean;
    }>(
      // has_external: any of the organiser's events (not just this page) is
      // external. A window aggregate is computed before the limit.
      `select e.id, e.title, e.slug, e.status::text as status, e.starts_at, e.state, e.time_zone, e.ticketing_mode,
              bool_or(e.ticketing_mode = 'external') over () as has_external
         from public.events e
        where e.organiser_id = $1
        order by e.ends_at < now(), case when e.ends_at >= now() then e.starts_at end, e.starts_at desc, e.id
        limit $2`,
      [organiserId, OVERVIEW_EVENT_LIMIT + 1],
    ),
    organiserOutbound(db, organiserId, range),
    previousRange ? organiserOutbound(db, organiserId, previousRange) : undefined,
    // The exact number, for the organiser only (organiser_follows_organiser_idx).
    db.query<{ n: number }>(`select count(*)::int as n from public.organiser_follows where organiser_id = $1`, [
      organiserId,
    ]),
  ]);
  const hasExternal = events[0]?.has_external === true;

  const complete = viewsComplete(range, since);
  const previousComplete = previousRange ? viewsComplete(previousRange, since) : false;
  const rows: AnalyticsOverviewEvent[] = events.slice(0, OVERVIEW_EVENT_LIMIT).map((e) => ({
    eventId: e.id,
    title: e.title,
    slug: e.slug,
    status: e.status,
    startsAt: new Date(e.starts_at).toISOString(),
    timeZone: e.time_zone,
    state: e.state,
    totals: totals(
      period.ordersByEvent.get(e.id) ?? NO_ORDERS,
      period.viewsByEvent.get(e.id) ?? 0,
      complete,
      period.capDaysByEvent.has(e.id),
    ),
    ...(previous
      ? {
          previous: totals(
            previous.ordersByEvent.get(e.id) ?? NO_ORDERS,
            previous.viewsByEvent.get(e.id) ?? 0,
            previousComplete,
            previous.capDaysByEvent.has(e.id),
          ),
        }
      : {}),
    ticketingMode: e.ticketing_mode,
    ...(e.ticketing_mode === "external"
      ? {
          outboundClicks: {
            ...(outbound.byEvent.get(e.id) ?? { total: 0, unreliable: false }),
            ...(previousOutbound ? { previous: previousOutbound.byEvent.get(e.id) ?? { total: 0, unreliable: false } } : {}),
          },
        }
      : {}),
  }));

  const current = overviewPeriod(period, range, since);
  return {
    range,
    viewsTrackedSince: since,
    totals: current.totals,
    byDay: current.byDay,
    events: rows,
    eventsTruncated: events.length > OVERVIEW_EVENT_LIMIT,
    ...(previous && previousRange ? { previous: overviewPeriod(previous, previousRange, since) } : {}),
    // Null when the organiser has no external event (and no clicks from one that has since changed back).
    outboundClicks:
      hasExternal || outbound.any || previousOutbound?.any
        ? { ...outbound.stats, ...(previousOutbound ? { previous: previousOutbound.stats } : {}) }
        : null,
    followerCount: followers[0].n,
  };
}

async function overviewFor(req: Request, deps: Deps) {
  const organiser = await requireOrganiserCaller(req, deps);
  await takeReportTurn(deps, organiser.userId, "analytics");
  return buildOverview(deps.db, organiser.organiserId, new URL(req.url).searchParams);
}

/** GET /api/organisers/me/analytics/overview?from&to&compare=prevPeriod */
export const getAnalyticsOverview: Handler = async (req, _params, deps) => okPrivate(await overviewFor(req, deps));

/** GET /api/organisers/me/analytics/overview.csv?from&to&compare=prevPeriod */
export const getAnalyticsOverviewCsv: Handler = async (req, _params, deps) => {
  const overview = await overviewFor(req, deps);
  return csvResponse(`sheltuh-analytics_${overview.range.from}_${overview.range.to}.csv`, overviewCsv(overview));
};
