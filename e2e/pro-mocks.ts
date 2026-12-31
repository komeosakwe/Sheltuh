import type { Page } from "@playwright/test";

/**
 * The Pro plan's screens in a browser (e2e/pro.spec.ts): a signed-in host with
 * every /api/* request answered here, and each endpoint's answer replaceable
 * (`answers`, by path). Whatever isn't mocked is a 404, as from an app
 * without the route.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
/** 8 pm in Melbourne on 20 February 2027; the page's clock is set twelve days before it. */
export const STARTS = Date.parse("2027-02-20T09:00:00.000Z");
export const NOW = Date.parse("2027-02-08T02:00:00.000Z");

export const EVENT = {
  eventId: "evt-4",
  title: "Night Market Vol. 4",
  slug: "night-market-vol-4",
  status: "published",
  startsAt: iso(STARTS),
  endsAt: iso(STARTS + 5 * HOUR),
  timeZone: "Australia/Melbourne",
  state: "VIC",
  venueName: "The Tote",
  everPublished: true,
  ticketingMode: "sheltuh",
};

export const totals = (tickets: number, overrides: Record<string, unknown> = {}) => ({
  views: tickets * 9,
  orders: Math.round(tickets * 0.6),
  ticketsSold: tickets,
  grossCents: tickets * 3230,
  feesCents: tickets * 230,
  netCents: tickets * 3000,
  conversionRate: 0.0667,
  viewsUnreliable: false,
  ...overrides,
});

const day = (i: number, n: number) => ({
  date: iso(Date.parse("2027-01-20T00:00:00Z") + i * DAY).slice(0, 10),
  views: 10 + n,
  orders: n,
  ticketsSold: n * 2,
  grossCents: n * 6460,
  feesCents: n * 460,
  netCents: n * 6000,
});

const REPORT = {
  event: EVENT,
  range: { from: "2027-01-20", to: "2027-02-08" },
  viewsTrackedSince: "2026-10-06",
  totals: totals(48),
  byDay: Array.from({ length: 20 }, (_, i) => day(i, i % 4)),
  bySource: [
    { source: "direct", views: 200 },
    { source: "instagram", views: 232 },
  ],
  byTicketType: [
    { ticketTypeId: "early", name: "Early bird", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 40, ticketsSold: 40, faceValueCents: 80000, grossCents: 86800, feesCents: 6800, netCents: 80000 },
    { ticketTypeId: "ga", name: "General", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 160, ticketsSold: 8, faceValueCents: 24000, grossCents: 25840, feesCents: 1840, netCents: 24000 },
  ],
  trackingLinks: [],
  attendance: { checkedIn: 0, ticketsSold: 48, byTicketType: [] },
  waitlistCount: 0,
  partialRefunds: { orders: 0, refundedCents: 0 },
  outboundClicks: null,
};

const listed = (id: string, title: string, startsAt: number, tickets: number, overrides: Record<string, unknown> = {}) => ({
  eventId: id,
  title,
  slug: id,
  status: "published",
  startsAt: iso(startsAt),
  timeZone: "Australia/Melbourne",
  state: "VIC",
  ticketingMode: "sheltuh",
  totals: totals(tickets),
  ...overrides,
});

const EARLIER = [
  { id: "evt-3", title: "Night Market Vol. 3", ago: 98, sold: 160, at: 35, capacity: 180 },
  { id: "evt-2", title: "Night Market Vol. 2", ago: 190, sold: 142, at: 20, capacity: 180 },
  { id: "evt-1", title: "Night Market Vol. 1, the very first one at the old warehouse", ago: 280, sold: 96, at: 41, capacity: 120 },
];

const OVERVIEW = {
  range: { from: "2027-01-10", to: "2027-02-08" },
  viewsTrackedSince: "2026-10-06",
  totals: totals(48),
  byDay: Array.from({ length: 30 }, (_, i) => day(i, i % 3)),
  events: [listed("evt-4", EVENT.title, STARTS, 48), ...EARLIER.map((e) => listed(e.id, e.title, STARTS - e.ago * DAY, 0))],
  eventsTruncated: false,
  outboundClicks: null,
};

/** Tickets on some days before an event, as the API sends them: furthest first, with running totals. */
export function points(...days: [daysBefore: number, tickets: number][]) {
  let total = 0;
  return days.map(([daysBefore, tickets]) => ({ daysBefore, tickets, total: (total += tickets) }));
}

export function earlierEvents() {
  return EARLIER.map((e) => ({
    eventId: e.id,
    title: e.title,
    startsAt: iso(STARTS - e.ago * DAY),
    timeZone: "Australia/Melbourne",
    ticketsSold: e.sold,
    atThisPoint: e.at as number | null,
    capacity: e.capacity,
    points: points([28, 10], [21, 6], [14, e.at - 16], [7, 25], [3, 20], [1, 15], [0, e.sold - e.at - 60]),
  }));
}

const hours = (count: (hour: number) => number) => Array.from({ length: 24 }, (_, hour) => ({ hour, orders: count(hour), tickets: count(hour) * 2 }));
const weekdays = (counts: number[]) => counts.map((orders, i) => ({ weekday: i + 1, orders, tickets: orders * 2 }));

/** 31 orders: too few to name a best time. */
const FEW_TIMES = {
  orders: 31,
  ticketsSold: 48,
  enough: false,
  byHour: hours((h) => ({ 9: 2, 12: 5, 13: 3, 18: 4, 19: 9, 20: 6, 22: 2 })[h] ?? 0),
  byWeekday: weekdays([4, 3, 5, 9, 6, 1, 3]),
  cells: [{ weekday: 4, hour: 19, orders: 9, tickets: 14 }],
};

export const MANY_TIMES = {
  orders: 131,
  ticketsSold: 262,
  enough: true,
  byHour: hours((h) => ({ 8: 6, 9: 9, 12: 21, 13: 12, 17: 11, 18: 17, 19: 34, 20: 21 })[h] ?? 0),
  byWeekday: weekdays([12, 14, 19, 41, 25, 9, 11]),
  cells: [
    { weekday: 4, hour: 19, orders: 19, tickets: 38 },
    { weekday: 5, hour: 12, orders: 11, tickets: 22 },
    { weekday: 4, hour: 20, orders: 9, tickets: 18 },
  ],
};

/** An event still selling, twelve days out. */
export function insights(overrides: Record<string, unknown> = {}) {
  return {
    event: EVENT,
    generatedAt: iso(NOW),
    salesPace: {
      ticketsSold: 48,
      capacity: 200,
      daysBefore: 12,
      points: points([19, 12], [18, 16], [16, 12], [14, 8]),
      earlierEvents: earlierEvents(),
      usual: { events: 3, lowest: 20, median: 35, highest: 41 },
    },
    salesTimes: FEW_TIMES,
    arrivals: { door: "not-yet", checkedIn: 0, ticketsSold: 48, enough: false, minutes: 15, buckets: [] },
    releases: [
      { ticketTypeId: "early", name: "Early bird", priceCents: 2000, quantityAvailable: 40, ticketsSold: 40, onSale: "from_publish", onSaleFrom: "2027-01-31T22:00:00.000Z", waitingFor: null, firstSaleAt: "2027-01-31T22:12:00.000Z", lastSaleAt: "2027-02-04T09:40:00.000Z", soldOut: true, everSoldOut: true, soldOutAt: "2027-02-04T09:41:00.000Z" },
      { ticketTypeId: "ga", name: "General", priceCents: 3000, quantityAvailable: 100, ticketsSold: 8, onSale: "after_previous", onSaleFrom: "2027-02-04T09:41:00.000Z", waitingFor: null, firstSaleAt: "2027-02-05T00:05:00.000Z", lastSaleAt: "2027-02-06T04:00:00.000Z", soldOut: false, everSoldOut: false, soldOutAt: null },
      { ticketTypeId: "last", name: "Last release", priceCents: 3500, quantityAvailable: 60, ticketsSold: 0, onSale: "waiting", onSaleFrom: null, waitingFor: "General", firstSaleAt: null, lastSaleAt: null, soldOut: false, everSoldOut: false, soldOutAt: null },
    ],
    ...overrides,
  };
}

/** The same event once it's over and was scanned at the door. */
export function finishedInsights(overrides: Record<string, unknown> = {}) {
  const base = insights();
  const night = [12, 41, 38, 22, 9, 0, 4, 2, 0, 0, 2, 1];
  return {
    ...base,
    generatedAt: iso(STARTS + 3 * DAY),
    salesPace: {
      ...base.salesPace,
      ticketsSold: 178,
      daysBefore: null,
      points: points([19, 12], [18, 16], [14, 20], [7, 44], [2, 50], [0, 36]),
      earlierEvents: earlierEvents().map((e) => ({ ...e, atThisPoint: e.ticketsSold })),
      usual: { events: 3, lowest: 96, median: 142, highest: 160 },
    },
    salesTimes: MANY_TIMES,
    arrivals: {
      door: "counted",
      checkedIn: 131,
      ticketsSold: 178,
      enough: true,
      minutes: 15,
      buckets: night.flatMap((people, i) => (people ? [{ at: iso(STARTS + i * 15 * 60_000), people }] : [])),
    },
    ...overrides,
  };
}

export function comparison(ids: string[]) {
  const all = [{ id: "evt-4", title: EVENT.title, ago: 0, sold: 48, capacity: 200 }, ...EARLIER];
  return {
    viewsTrackedSince: "2026-10-06",
    events: ids.flatMap((id, i) => {
      const e = all.find((one) => one.id === id);
      if (!e) return [];
      const startsAt = STARTS - e.ago * DAY;
      const over = e.ago > 0;
      return [
        {
          event: { ...EVENT, eventId: e.id, title: e.title, slug: e.id, startsAt: iso(startsAt), endsAt: iso(startsAt + 5 * HOUR) },
          totals: totals(e.sold, e.ago > 150 ? { conversionRate: null } : {}),
          capacity: e.capacity,
          onSaleFrom: iso(startsAt - 28 * DAY),
          ticketsInLastWeek: over ? 74 - i : null,
          door: over ? (e.ago > 150 ? "not-scanned" : "counted") : "not-yet",
          checkedIn: over && e.ago <= 150 ? 131 : 0,
        },
      ];
    }),
  };
}

const PRICE = 3500;
const billing = (available: boolean, canManage: boolean) => ({ available, canManage, priceCents: PRICE });
export const PLANS = {
  free: { plan: "free", access: null, subscription: null, billing: billing(false, false) },
  offered: { plan: "free", access: null, subscription: null, billing: billing(true, false) },
  trial: { plan: "pro", access: { source: "complimentary", until: "2027-03-31T12:59:59.999Z" }, subscription: null, billing: billing(false, false) },
  active: { plan: "pro", access: { source: "subscription", until: null }, subscription: { state: "active", renewsAt: "2027-03-01T03:10:00.000Z", endsAt: null }, billing: billing(false, true) },
  cancelling: { plan: "pro", access: { source: "subscription", until: "2027-03-01T03:10:00.000Z" }, subscription: { state: "cancelling", renewsAt: null, endsAt: "2027-03-01T03:10:00.000Z" }, billing: billing(false, true) },
  failed: { plan: "pro", access: { source: "subscription", until: "2027-02-15T03:10:00.000Z" }, subscription: { state: "payment_failed", renewsAt: null, endsAt: "2027-02-15T03:10:00.000Z" }, billing: billing(false, true) },
  stopped: { plan: "free", access: null, subscription: { state: "payment_failed", renewsAt: null, endsAt: null }, billing: billing(true, true) },
  incomplete: { plan: "free", access: null, subscription: { state: "incomplete", renewsAt: null, endsAt: null }, billing: billing(true, true) },
  ended: { plan: "free", access: null, subscription: { state: "ended", renewsAt: null, endsAt: "2027-02-01T03:10:00.000Z" }, billing: billing(true, true) },
};

/** A path's answer: a body (200), or a status with one. A function is called for each request. */
export type Answer = { status?: number; json: unknown };
export type Answers = Record<string, Answer | ((url: URL) => Answer)>;

export const PLAN = "/api/organisers/me/plan";
export const INSIGHTS = "/api/organisers/me/events/evt-4/insights";
export const COMPARE = "/api/organisers/me/insights/compare";

export async function signedInHost(page: Page, answers: Answers = {}, { status = "approved", isAdmin = false } = {}) {
  const now = Date.now();
  await page.clock.install({ time: NOW });
  const session = {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: {
      id: "u1",
      aud: "authenticated",
      role: "authenticated",
      email: "hello@nightmarket.example",
      email_confirmed_at: iso(now - 300 * DAY),
      app_metadata: isAdmin ? { provider: "email", role: "admin" } : { provider: "email" },
      user_metadata: {},
      created_at: iso(now - 300 * DAY),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  const organiser = {
    ownerUserId: "u1",
    organiserId: "org-1",
    displayName: "Night Market",
    logoUrl: "/api/organisers/org-1/logo?v=1",
    contactEmail: "hello@nightmarket.example",
    description: "Stalls and bands.",
    categories: ["live-music"],
    status,
    ...(status === "rejected" ? { rejectionReason: "Tickets were sold for an event that didn't happen." } : {}),
    createdAt: iso(NOW - 400 * DAY),
    updatedAt: iso(NOW - 20 * DAY),
    payoutsEnabled: true,
  };
  const all: Answers = {
    "/api/organisers/me": { json: organiser },
    "/api/organisers/me/analytics/overview": { json: OVERVIEW },
    "/api/organisers/me/events/evt-4/analytics": { json: REPORT },
    "/api/organisers/me/events/evt-4/tracking-links": { json: { items: [] } },
    [COMPARE]: (url) => ({ json: comparison((url.searchParams.get("events") ?? "").split(",")) }),
    [INSIGHTS]: { json: insights() },
    "/api/profiles/me": { json: { displayName: "Mia T.", suspended: false } },
    "/api/conversations/unread": { json: { count: 0 } },
    "/api/favourites": { json: { items: [], ids: [] } },
    ...answers,
  };
  const asked: string[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    asked.push(`${route.request().method()} ${url.pathname}`);
    const answer = all[url.pathname];
    if (!answer) return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
    const { status: code = 200, json } = typeof answer === "function" ? answer(url) : answer;
    return route.fulfill({ status: code, json });
  });
  return { asked };
}

export const ADMIN_PRO = "/api/admin/organisers/org-1/pro";
export const FREE_ACCESS = { until: "2027-03-31", reason: "Trial host", givenAt: "2027-01-04T00:00:00.000Z" };
/** What the admin routes answer about a host: their plan, and any free access. */
export const adminPlan = (plan: unknown, freeAccess: typeof FREE_ACCESS | null = null) => ({ ...(plan as object), freeAccess });

/** The host as the admin's list has them, with their log. */
export const adminRecord = (overrides: Record<string, unknown> = {}) => ({
  ownerUserId: "u2",
  organiserId: "org-1",
  displayName: "Night Market",
  contactEmail: "hello@nightmarket.example",
  description: "Stalls and bands.",
  categories: ["live-music"],
  status: "approved",
  logoUrl: "/api/organisers/org-1/logo?v=1",
  createdAt: iso(NOW - 400 * DAY),
  updatedAt: iso(NOW - 20 * DAY),
  recentEdits: [],
  ...overrides,
});
/** The log's entry for free access given or ended. */
export const accessLogged = (old: string | null, next: string | null, reason: string) => ({
  at: iso(NOW),
  kind: "profile_edit",
  byStaff: true,
  reason,
  changes: { proAccess: { old, new: next } },
});
export const ADMIN_SUMMARY = {
  reportsOpen: { count: 0 },
  eventsPending: { count: 0, startingSoon: 0, startingSoonHours: 72 },
  organisersPending: { count: 0 },
  emailsFailed: { count: 0 },
  emailsRetrying: { count: 0 },
  doorEvents: { count: 0, windowHours: 24 },
  eventsPublishedByOrganisers: { count: 0, windowHours: 72 },
};
