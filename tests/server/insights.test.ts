import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EventComparison, EventInsights } from "@/lib/api/types";
import { calculateBookingFeeCents } from "@/lib/fees";
import { getEventAnalytics } from "@/lib/server/handlers/analytics";
import { adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { checkInTicket, undoCheckIn } from "@/lib/server/handlers/check-ins";
import { adminGiveFreePro } from "@/lib/server/handlers/host-plan";
import { compareEvents, getEventInsights } from "@/lib/server/handlers/insights";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { setTicketLock } from "@/lib/server/handlers/ticket-lock";
import { REPORT_LIMITS } from "@/lib/server/report-limit";
import { generateTicketCode } from "@/lib/server/ticket-issuance";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

/**
 * Pro's reports (docs/architecture.md, "Pro plan"). Orders, tickets and
 * check-ins are written straight into the database, so their times can be
 * chosen; who may read them, and that a report never holds a buyer, is here too.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
type Host = { token: string; userId: string; organiserId: string };
let host: Host;

const TICKETS = [
  { id: "early", name: "Early bird", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 40 },
  { id: "ga", name: "General", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
];

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  host = await approvedOrganiser(api, admin);
  await givePro(host);
});

async function givePro(to: Host) {
  const res = await api.call(adminGiveFreePro, {
    token: admin.token,
    params: { organiserId: to.organiserId },
    body: { until: new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10), reason: "Trial host" },
  });
  expect(res.status).toBe(200);
}

/** A published event moved to start at `startsAt` for 4 hours, first live at `publishedAt` (60 days before it, unless given). */
async function eventAt(startsAt: number, options: { publishedAt?: number; title?: string; timeZone?: string; tickets?: unknown[]; owner?: Host } = {}) {
  const event = await publishedEvent(api, options.owner ?? host, admin, { title: options.title ?? "Test event", ticketTypes: options.tickets ?? TICKETS });
  await api.db.query(
    `update public.events set starts_at = to_timestamp($2::float8), ends_at = to_timestamp($3::float8), state = $4, time_zone = $5 where id = $1`,
    [event.eventId, startsAt / 1000, (startsAt + 4 * HOUR) / 1000, options.timeZone ? "WA" : "VIC", options.timeZone ?? "Australia/Melbourne"],
  );
  await api.db.query(`update public.event_moderation_log set created_at = to_timestamp($2::float8) where event_id = $1 and action = 'approved'`, [
    event.eventId,
    (options.publishedAt ?? startsAt - 60 * DAY) / 1000,
  ]);
  return event;
}

interface Sale {
  at: number;
  quantity?: number;
  type?: string;
  admits?: number;
  status?: "paid" | "refunded" | "pending" | "failed";
  refundedCents?: number;
  /** When each ticket was scanned. */
  scannedAt?: number[];
}

async function sell(event: EventRecord, { at, quantity = 1, type = "ga", admits = 1, status = "paid", refundedCents = 0, scannedAt = [] }: Sale) {
  const unit = 3000;
  const fee = calculateBookingFeeCents(unit) * quantity;
  const id = `ord_${crypto.randomUUID().replace(/-/g, "")}`;
  // The database takes no order for an event that's over, so it isn't while this one is written.
  const [{ ends_at }] = await api.db.query<{ ends_at: Date }>(`select ends_at from public.events where id = $1`, [event.eventId]);
  await api.db.query(`update public.events set ends_at = greatest(ends_at, now() + interval '1 day') where id = $1`, [event.eventId]);
  await api.db.query(
    `insert into public.orders (id, event_id, organiser_id, event_title, buyer_email, buyer_name, line_items, subtotal_cents, buyer_fee_cents,
       total_cents, application_fee_cents, status, amount_refunded_cents, stripe_payment_intent_id, created_at)
     values ($1, $2, $3, 'Test event', 'buyer@example.com', 'Bea Buyer', $4::text::jsonb, $5, $6, $5::int + $6::int, $6, 'pending', $7, $8, now())`,
    [
      id,
      event.eventId,
      event.organiserId,
      JSON.stringify([{ ticketTypeId: type, ticketTypeName: type, unitPriceCents: unit, feePolicy: "buyer-pays", quantity, ...(admits > 1 ? { admits } : {}) }]),
      unit * quantity,
      fee,
      refundedCents,
      `pi_${id}`,
    ],
  );
  await api.db.query(`update public.events set ends_at = $2 where id = $1`, [event.eventId, ends_at]);
  await api.db.query(`update public.orders set status = $2::public.order_status, created_at = to_timestamp($3::float8) where id = $1`, [id, status, at / 1000]);
  for (let i = 0; i < quantity * admits && status === "paid"; i += 1) {
    await api.db.query(
      `insert into public.tickets (code, order_id, event_id, ticket_type_id, ticket_type_name, checked_in_at)
       values ($1, $2, $3, $4, $4, to_timestamp($5::float8))`,
      [generateTicketCode(), id, event.eventId, type, scannedAt[i] === undefined ? null : scannedAt[i] / 1000],
    );
  }
  return id;
}

const read = (event: { eventId: string }, token = host.token) => api.call(getEventInsights, { token, params: { eventId: event.eventId } });
async function insights(event: { eventId: string }): Promise<EventInsights> {
  const res = await read(event);
  expect(res.status).toBe(200);
  return res.body;
}
const compare = (ids: string[], token = host.token) => api.call(compareEvents, { token, query: { events: ids.join(",") } });

describe("who can read them", () => {
  it("401 signed out, 403 without an approved organiser, 404 for another host's event or none", async () => {
    const other = await approvedOrganiser(api, admin);
    await givePro(other);
    const [mine, theirs] = [await publishedEvent(api, host, admin), await publishedEvent(api, other, admin)];
    expect((await api.call(getEventInsights, { params: { eventId: mine.eventId } })).status).toBe(401);
    expect((await read(mine, (await api.signUp()).token)).status).toBe(403);
    expect((await read(mine, admin.token)).status).toBe(403);
    for (const eventId of [theirs.eventId, crypto.randomUUID(), "nope"]) {
      expect((await read({ eventId })).status).toBe(404);
      expect((await compare([mine.eventId, eventId])).status).toBe(404);
    }
    expect((await api.call(compareEvents, { query: { events: mine.eventId } })).status).toBe(401);
    expect((await compare([mine.eventId, theirs.eventId], (await api.signUp()).token)).status).toBe(403);
  });

  it("402 `pro_required` for a host's own events without Pro; 404 for anyone else's all the same", async () => {
    const other = await approvedOrganiser(api, admin);
    const own = [await publishedEvent(api, other, admin), await publishedEvent(api, other, admin)];
    const mine = await publishedEvent(api, host, admin);
    const one = await read(own[0], other.token);
    expect([one.status, one.body.code]).toEqual([402, "pro_required"]);
    const two = await compare(own.map((e) => e.eventId), other.token);
    expect([two.status, two.body.code]).toEqual([402, "pro_required"]);
    expect((await read(mine, other.token)).status).toBe(404);
  });

  it("409 for an event ticketed elsewhere", async () => {
    const event = await publishedEvent(api, host, admin);
    const elsewhere = await publishedEvent(api, host, admin, {
      ticketingMode: "external",
      externalTicketUrl: "https://tickets.example.com/show",
      ticketTypes: [],
    });
    const res = await read(elsewhere);
    expect([res.status, res.body.code]).toEqual([409, "external_ticketing"]);
    expect((await compare([event.eventId, elsewhere.eventId])).status).toBe(409);
  });

  it("never hold anything about a buyer", async () => {
    const start = Date.now() - 2 * DAY;
    const events = [await eventAt(start), await eventAt(start + HOUR)];
    const id = await sell(events[0], { at: start - DAY, scannedAt: [start] });
    const responses = [await read(events[0]), await compare(events.map((e) => e.eventId))];
    expect(responses.map((r) => [r.status, r.headers.get("cache-control")])).toEqual([
      [200, "private, no-store"],
      [200, "private, no-store"],
    ]);
    const everything = JSON.stringify(responses.map((r) => r.body));
    const [ticket] = await api.db.query<{ code: string }>(`select code from public.tickets where order_id = $1`, [id]);
    for (const secret of ["buyer@example.com", "Bea", id, ticket.code, `pi_${id}`]) expect(everything).not.toContain(secret);
  });
});

describe("sales pace", () => {
  it("counts by days before the event in its own time zone, leaving out what wasn't sold", async () => {
    // 8 pm on Saturday 20 February 2027 in Perth (UTC+8).
    const start = Date.parse("2027-02-20T12:00:00Z");
    const event = await eventAt(start, { timeZone: "Australia/Perth" });
    // 11 pm on the 9th in Perth is already the 10th in Melbourne.
    await sell(event, { at: Date.parse("2026-02-09T15:00:00Z") });
    await sell(event, { at: Date.parse("2026-12-20T15:00:00Z"), quantity: 2 });
    await sell(event, { at: Date.parse("2026-12-20T16:30:00Z"), quantity: 1, admits: 4 });
    await sell(event, { at: Date.parse("2026-12-20T15:00:00Z"), quantity: 9, status: "refunded" });
    await sell(event, { at: Date.parse("2026-12-20T15:00:00Z"), quantity: 9, status: "pending" });
    await sell(event, { at: Date.parse("2026-12-20T15:00:00Z"), quantity: 9, status: "failed" });
    const { salesPace } = await insights(event);
    expect(salesPace.points).toEqual([
      { daysBefore: 365, tickets: 1, total: 1 },
      { daysBefore: 62, tickets: 2, total: 3 },
      { daysBefore: 61, tickets: 4, total: 7 },
    ]);
    expect(salesPace).toMatchObject({ ticketsSold: 7, capacity: 140, earlierEvents: [], usual: null });
  });

  it("compares with the host's own earlier events at exactly the same distance", async () => {
    const start = Date.now() + 10 * DAY;
    const event = await eventAt(start, { title: "This one" });
    await sell(event, { at: Date.now() - DAY, quantity: 5 });
    const before = Date.now() - 40 * DAY;
    const earlier = await eventAt(before, { title: "Last one" });
    // 10 days and an hour before, and 10 days less an hour: only the first had been sold by now.
    await sell(earlier, { at: before - 10 * DAY - HOUR, quantity: 3 });
    await sell(earlier, { at: before - 10 * DAY + HOUR, quantity: 4 });
    await sell(earlier, { at: before + HOUR, quantity: 1 });

    const { salesPace } = await insights(event);
    expect(salesPace.daysBefore).toBe(10);
    expect(salesPace.earlierEvents).toHaveLength(1);
    expect(salesPace.earlierEvents[0]).toMatchObject({ eventId: earlier.eventId, title: "Last one", ticketsSold: 8, atThisPoint: 3, capacity: 140 });
    expect(salesPace.earlierEvents[0].points.at(-1)).toMatchObject({ daysBefore: 0, tickets: 1, total: 8 });

    // Once this event has started, each is its final number.
    await api.db.query(`update public.events set starts_at = now() - interval '1 minute' where id = $1`, [event.eventId]);
    const live = (await insights(event)).salesPace;
    expect(live.daysBefore).toBeNull();
    expect(live.earlierEvents[0].atThisPoint).toBe(8);
  });

  it("has no number for one that wasn't live yet that far ahead, and leaves it out of what's usual", async () => {
    const event = await eventAt(Date.now() + 30 * DAY);
    const add = async (i: number, soFar: number, publishedDaysBefore?: number) => {
      const start = Date.now() - (i + 2) * 10 * DAY;
      const e = await eventAt(start, { title: `Past ${i}`, publishedAt: publishedDaysBefore && start - publishedDaysBefore * DAY });
      if (soFar) await sell(e, { at: start - 40 * DAY, quantity: soFar });
      await sell(e, { at: start - 5 * DAY, quantity: 40 });
    };
    await add(0, 0, 14);
    await add(1, 10);
    // Live then, and really had sold none.
    await add(2, 0);
    const two = (await insights(event)).salesPace;
    expect(two.earlierEvents.map((e) => [e.title, e.ticketsSold, e.atThisPoint])).toEqual([["Past 0", 40, null], ["Past 1", 50, 10], ["Past 2", 40, 0]]);
    expect(two.usual).toBeNull();
    await add(3, 20);
    expect((await insights(event)).salesPace.usual).toEqual({ events: 3, lowest: 0, median: 10, highest: 20 });

    // Once this one has started it's about final numbers, which every one of them has.
    await api.db.query(`update public.events set starts_at = now() - interval '1 minute' where id = $1`, [event.eventId]);
    expect((await insights(event)).salesPace.usual).toEqual({ events: 4, lowest: 40, median: 45, highest: 60 });
  }, 60_000);

  it("goes by the time that passes, also when the clocks changed on the way", async () => {
    // 8 pm on 6 October 2026 in Melbourne, two days after daylight saving began: 5 days before is 7 pm by the clock.
    const start = Date.parse("2026-10-06T09:00:00Z");
    const past = await eventAt(start);
    await sell(past, { at: start - 5 * DAY - 60_000, quantity: 2 });
    await sell(past, { at: start - 5 * DAY + 60_000, quantity: 3 });
    const { salesPace } = await insights(await eventAt(Date.now() + 5 * DAY));
    expect(salesPace.earlierEvents[0]).toMatchObject({ atThisPoint: 2, points: [{ daysBefore: 5, tickets: 5, total: 5 }] });
  });

  it("takes each date of the same show as its own event", async () => {
    const show = "Night Market";
    const first = await eventAt(Date.now() - 7 * DAY, { title: show });
    const second = await eventAt(Date.now() + DAY, { title: show });
    const third = await eventAt(Date.now() + 8 * DAY, { title: show });
    await sell(first, { at: Date.now() - 20 * DAY, quantity: 3 });
    await sell(second, { at: Date.now() - DAY, quantity: 5 });
    await sell(third, { at: Date.now() - DAY, quantity: 7 });
    const { salesPace, salesTimes } = await insights(third);
    expect([salesPace.ticketsSold, salesPace.capacity, salesTimes.ticketsSold]).toEqual([7, 140, 7]);
    // The date before it isn't over yet.
    expect(salesPace.earlierEvents.map((e) => [e.eventId, e.ticketsSold])).toEqual([[first.eventId, 3]]);
    const { events } = (await compare([first.eventId, second.eventId, third.eventId])).body as EventComparison;
    expect(events.map((e) => [e.event.eventId, e.totals.ticketsSold])).toEqual([[first.eventId, 3], [second.eventId, 5], [third.eventId, 7]]);
  });

  it("leaves out other hosts' events, ones not over, taken down, without sales or later", async () => {
    const start = Date.now() + 10 * DAY;
    const event = await eventAt(start);
    const other = await approvedOrganiser(api, admin);
    const past = Date.now() - 20 * DAY;
    const sold = async (e: EventRecord) => (await sell(e, { at: past - DAY }), e);
    await sold(await eventAt(past, { owner: other }));
    await eventAt(past, { title: "No sales" });
    await sold(await eventAt(Date.now() + DAY, { title: "Not over" }));
    const cancelled = await sold(await eventAt(past, { title: "Taken down" }));
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [cancelled.eventId]);
    expect((await insights(event)).salesPace.earlierEvents).toEqual([]);

    const counted = await sold(await eventAt(past, { title: "Counts" }));
    expect((await insights(event)).salesPace.earlierEvents.map((e) => e.eventId)).toEqual([counted.eventId]);
    // From the earlier one, this one is later.
    expect((await insights(counted)).salesPace.earlierEvents).toEqual([]);
  });

  it("says what's usual only from 3 or more events with 30 or more tickets, and lists the newest 5", async () => {
    const event = await eventAt(Date.now() + 10 * DAY);
    const at = (i: number) => Date.now() - (i + 2) * 10 * DAY;
    const add = async (i: number, soFar: number, later: number) => {
      const e = await eventAt(at(i), { title: `Past ${i}` });
      await sell(e, { at: at(i) - 20 * DAY, quantity: soFar });
      if (later) await sell(e, { at: at(i) - DAY, quantity: later });
    };
    await add(0, 10, 25);
    await add(1, 20, 10);
    await add(2, 5, 5);
    expect((await insights(event)).salesPace.usual).toBeNull();
    await add(3, 30, 0);
    expect((await insights(event)).salesPace.usual).toEqual({ events: 3, lowest: 10, median: 20, highest: 30 });
    await add(4, 40, 0);
    await add(5, 1, 60);
    const { salesPace } = await insights(event);
    expect(salesPace.earlierEvents.map((e) => e.title)).toEqual(["Past 0", "Past 1", "Past 2", "Past 3", "Past 4"]);
    expect(salesPace.usual).toEqual({ events: 4, lowest: 10, median: 25, highest: 40 });
  }, 60_000);
});

describe("when tickets sell", () => {
  it("is by the event's own clock, daylight saving included, with every hour and day listed", async () => {
    const event = await eventAt(Date.parse("2027-05-01T09:00:00Z"));
    // 9 am UTC is 8 pm in Melbourne in summer, 7 pm in winter time.
    await sell(event, { at: Date.parse("2026-12-24T09:15:00Z"), quantity: 2 });
    await sell(event, { at: Date.parse("2026-12-24T09:45:00Z") });
    await sell(event, { at: Date.parse("2026-07-02T09:15:00Z") });
    await sell(event, { at: Date.parse("2026-12-24T09:15:00Z"), status: "refunded" });
    const { salesTimes } = await insights(event);
    expect(salesTimes.cells).toEqual([
      { weekday: 4, hour: 19, orders: 1, tickets: 1 },
      { weekday: 4, hour: 20, orders: 2, tickets: 3 },
    ]);
    expect(salesTimes).toMatchObject({ orders: 3, ticketsSold: 4, enough: false });
    expect(salesTimes.byHour.map((h) => h.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(salesTimes.byHour[20]).toEqual({ hour: 20, orders: 2, tickets: 3 });
    expect(salesTimes.byWeekday.map((d) => d.orders)).toEqual([0, 0, 0, 3, 0, 0, 0]);

    // The hour is the event's: the same orders for one in Perth.
    await api.db.query(`update public.events set state = 'WA', time_zone = 'Australia/Perth' where id = $1`, [event.eventId]);
    expect((await insights(event)).salesTimes.cells).toEqual([{ weekday: 4, hour: 17, orders: 3, tickets: 4 }]);
  });
});

describe("arrivals", () => {
  const start = Date.parse("2026-11-14T08:00:00Z");

  it("counts a ticket once, when it was last let in: scanned, undone and scanned again at the door", async () => {
    const event = await eventAt(Date.now() + HOUR);
    const orders = [await sell(event, { at: Date.now() - DAY }), await sell(event, { at: Date.now() - DAY })];
    const tickets = await api.db.query<{ code: string }>(`select code from public.tickets where order_id = any($1::text[])`, [orders]);
    const params = { eventId: event.eventId };
    const scan = async (code: string) => {
      const res = await api.call(checkInTicket, { token: host.token, params, body: { code, requestId: crypto.randomUUID() } });
      expect([res.status, res.body]).toEqual([200, expect.objectContaining({ checkInId: expect.any(String) })]);
      return res.body.checkInId as string;
    };
    const undo = async (checkInId: string) =>
      expect((await api.call(undoCheckIn, { token: host.token, params: { ...params, checkInId }, body: { reason: "Wrong ticket" } })).status).toBe(200);
    const people = (a: EventInsights["arrivals"]) => [a.checkedIn, a.buckets.reduce((sum, b) => sum + b.people, 0)];

    const first = await scan(tickets[0].code);
    await scan(tickets[1].code);
    expect(people((await insights(event)).arrivals)).toEqual([2, 2]);
    await undo(first);
    expect(people((await insights(event)).arrivals)).toEqual([1, 1]);
    await scan(tickets[0].code);
    const { arrivals } = await insights(event);
    expect(people(arrivals)).toEqual([2, 2]);
    for (const { at } of arrivals.buckets) expect(Date.parse(at) % (15 * 60_000)).toBe(0);
  });

  it("counts people by quarter hour, without refunded orders", async () => {
    const event = await eventAt(start);
    await sell(event, { at: start - DAY, quantity: 4, scannedAt: [start, start + 14 * 60_000, start + 15 * 60_000] });
    const refunded = await sell(event, { at: start - DAY, scannedAt: [start] });
    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [refunded]);
    const { arrivals } = await insights(event);
    expect(arrivals).toEqual({
      door: "counted",
      checkedIn: 3,
      ticketsSold: 4,
      enough: false,
      minutes: 15,
      buckets: [
        { at: "2026-11-14T08:00:00.000Z", people: 2 },
        { at: "2026-11-14T08:15:00.000Z", people: 1 },
      ],
    });
  });

  it("says when tickets weren't scanned, or few were, and only counts as enough from 50", async () => {
    const event = await eventAt(start);
    await sell(event, { at: start - DAY, quantity: 20 });
    expect((await insights(event)).arrivals).toMatchObject({ door: "not-scanned", checkedIn: 0, enough: false, buckets: [] });
    await sell(event, { at: start - DAY, scannedAt: [start] });
    expect((await insights(event)).arrivals).toMatchObject({ door: "few", checkedIn: 1, enough: false });
    await sell(event, { at: start - DAY, quantity: 49, scannedAt: Array.from({ length: 49 }, () => start) });
    expect((await insights(event)).arrivals).toMatchObject({ door: "counted", checkedIn: 50, enough: true });
    const coming = await eventAt(Date.now() + DAY);
    expect((await insights(coming)).arrivals.door).toBe("not-yet");
  });
});

describe("ticket releases", () => {
  const published = Date.now() - 20 * DAY;
  const soldOut = (event: EventRecord, type: string, at: number) =>
    api.db.query(
      `update public.ticket_types set quantity_sold = quantity_available, sold_out_at = to_timestamp($3::float8) where event_id = $1 and id = $2`,
      [event.eventId, type, at / 1000],
    );
  const waiting = (event: EventRecord) =>
    api.db.query(`update public.ticket_types set opens_after_previous = true where event_id = $1 and id = 'ga'`, [event.eventId]);
  const iso = (at: number) => new Date(at).toISOString();

  it("says when each went on sale, first and last sold, and sold out", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published });
    await waiting(event);
    await sell(event, { type: "early", at: published + HOUR, quantity: 10 });
    await sell(event, { type: "early", at: published + 3 * DAY, quantity: 30 });
    const [before] = [(await insights(event)).releases];
    expect(before.map((r) => [r.name, r.onSale, r.onSaleFrom, r.waitingFor])).toEqual([
      ["Early bird", "from_publish", iso(published), null],
      ["General", "waiting", null, "Early bird"],
    ]);

    const out = published + 3 * DAY + 60_000;
    await soldOut(event, "early", out);
    await sell(event, { at: published + 5 * DAY, quantity: 2 });
    expect((await insights(event)).releases).toEqual([
      {
        ticketTypeId: "early",
        name: "Early bird",
        priceCents: 2000,
        quantityAvailable: 40,
        ticketsSold: 40,
        onSale: "from_publish",
        onSaleFrom: iso(published),
        waitingFor: null,
        firstSaleAt: iso(published + HOUR),
        lastSaleAt: iso(published + 3 * DAY),
        soldOut: true,
        everSoldOut: true,
        soldOutAt: iso(out),
      },
      expect.objectContaining({
        ticketTypeId: "ga",
        ticketsSold: 2,
        onSale: "after_previous",
        onSaleFrom: iso(out),
        firstSaleAt: iso(published + 5 * DAY),
        soldOut: false,
        everSoldOut: false,
        soldOutAt: null,
      }),
    ]);
  });

  it("doesn't pass off a time nobody recorded", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published });
    await waiting(event);
    await sell(event, { type: "early", at: published + HOUR, quantity: 40 });
    // Given days after the last order, when times began to be kept.
    await soldOut(event, "early", published + 9 * DAY);
    const [early, ga] = (await insights(event)).releases;
    expect(early).toMatchObject({ soldOut: true, everSoldOut: true, soldOutAt: null });
    expect(ga).toMatchObject({ onSale: "unknown", onSaleFrom: null });
  });

  it("a refund after it sold out keeps the time, and one sold before it could have opened is unknown", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published });
    await sell(event, { type: "early", at: published + HOUR, quantity: 39 });
    const last = await sell(event, { type: "early", at: published + 4 * DAY });
    const out = published + 4 * DAY + 60_000;
    await soldOut(event, "early", out);
    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [last]);
    await api.db.query(`update public.ticket_types set quantity_sold = 39 where event_id = $1 and id = 'early'`, [event.eventId]);
    await sell(event, { at: published + DAY });
    // The host made it wait only after it had sold.
    await waiting(event);
    const [early, ga] = (await insights(event)).releases;
    expect(early).toMatchObject({ ticketsSold: 39, soldOut: false, everSoldOut: true, soldOutAt: iso(out) });
    expect(ga).toMatchObject({ onSale: "unknown", onSaleFrom: null });
  });

  const lock = async (event: EventRecord, opensAfterPrevious: boolean, when: number) => {
    const params = { eventId: event.eventId, ticketTypeId: "ga" };
    expect((await api.call(setTicketLock, { token: host.token, params, body: { opensAfterPrevious }, method: "PUT" })).status).toBe(200);
    await logged(event, when);
  };
  /** The newest edit, as made at `when`. */
  const logged = (event: EventRecord, when: number) =>
    api.db.query(
      `update public.event_moderation_log set created_at = to_timestamp($2::float8)
        where id = (select max(id) from public.event_moderation_log where event_id = $1 and action = 'edited')`,
      [event.eventId, when / 1000],
    );
  const adminEdit = async (event: EventRecord, ticketTypes: unknown[]) => {
    const [{ updated_at, starts_at, ends_at }] = await api.db.query<{ updated_at: Date; starts_at: Date; ends_at: Date }>(
      `select updated_at, starts_at, ends_at from public.events where id = $1`,
      [event.eventId],
    );
    const res = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      method: "PATCH",
      body: {
        ...eventInput({ title: "Test event", ticketTypes }),
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        ticketingMode: "sheltuh",
        expectedUpdatedAt: new Date(updated_at).toISOString(),
      },
    });
    expect([res.status, res.body.fieldErrors]).toEqual([200, undefined]);
    await api.db.query(`update public.events set starts_at = $2, ends_at = $3 where id = $1`, [event.eventId, starts_at, ends_at]);
  };
  const WAITING = [TICKETS[0], { ...TICKETS[1], opensAfterPrevious: true }];
  const general = async (event: EventRecord) => {
    const { onSale, onSaleFrom, waitingFor } = (await insights(event)).releases.find((r) => r.ticketTypeId === "ga")!;
    return [onSale, onSaleFrom, waitingFor];
  };

  it("one its host opened early is on sale from then, unless the one above had sold out first", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published, tickets: WAITING });
    const opened = published + 5 * DAY;
    await lock(event, false, opened);
    expect(await general(event)).toEqual(["opened_by_host", iso(opened), null]);
    // Made to wait again, it's shut; opened again, it first went on sale when it did.
    await lock(event, true, opened + DAY);
    expect(await general(event)).toEqual(["waiting", null, "Early bird"]);
    await lock(event, false, opened + 2 * DAY);
    expect(await general(event)).toEqual(["opened_by_host", iso(opened), null]);

    const out = published + 3 * DAY;
    await sell(event, { type: "early", at: out - 60_000, quantity: 40 });
    await soldOut(event, "early", out);
    expect(await general(event)).toEqual(["after_previous", iso(out), null]);
    // Sold out at a time nobody recorded: maybe before, maybe after.
    await soldOut(event, "early", published + 9 * DAY);
    expect(await general(event)).toEqual(["unknown", null, null]);
  });

  it("one opened early in an admin's edit is on sale from then", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published, tickets: WAITING });
    await adminEdit(event, TICKETS.map((t) => ({ ...t, opensAfterPrevious: false })));
    await logged(event, published + 2 * DAY);
    expect(await general(event)).toEqual(["opened_by_host", iso(published + 2 * DAY), null]);
  });

  it("one made to wait after it was on sale was on sale from the start", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published });
    await sell(event, { at: published + HOUR });
    await lock(event, true, published + DAY);
    expect(await general(event)).toEqual(["waiting", null, "Early bird"]);
    await sell(event, { type: "early", at: published + 3 * DAY, quantity: 40 });
    await soldOut(event, "early", published + 3 * DAY + 60_000);
    expect(await general(event)).toEqual(["from_publish", iso(published), null]);
  });

  it("doesn't guess when the order of tickets changed, or a change wasn't logged", async () => {
    const third = { id: "last", name: "Last", priceCents: 4000, feePolicy: "buyer-pays", quantityAvailable: 5 };
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published, tickets: [TICKETS[0], third, WAITING[1]] });
    // It waited for "Last" at first; now for "Early bird", which sold out.
    await adminEdit(event, [TICKETS[0], WAITING[1], third]);
    await logged(event, published + 5 * DAY);
    await sell(event, { type: "early", at: published + 3 * DAY, quantity: 40 });
    await soldOut(event, "early", published + 3 * DAY + 60_000);
    expect(await general(event)).toEqual(["unknown", null, null]);

    const other = await eventAt(Date.now() + 10 * DAY, { publishedAt: published, tickets: WAITING });
    await lock(other, false, published + 5 * DAY);
    await api.db.query(`update public.ticket_types set opens_after_previous = true where event_id = $1 and id = 'ga'`, [other.eventId]);
    await soldOut(other, "early", published + 6 * DAY);
    expect(await general(other)).toEqual(["unknown", null, null]);
  });

  it("after an event was taken down and published again, only a sale before that shows it was on sale", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published });
    await sell(event, { type: "early", at: published + HOUR });
    await api.db.query(
      `insert into public.event_moderation_log (event_id, action, actor_id, created_at)
       values ($1, 'unpublished', $2, to_timestamp($3::float8)), ($1, 'approved', $2, to_timestamp($4::float8))`,
      [event.eventId, admin.userId, (published + 2 * DAY) / 1000, (published + 3 * DAY) / 1000],
    );
    expect((await insights(event)).releases.map((r) => [r.onSale, r.onSaleFrom])).toEqual([
      ["from_publish", iso(published)],
      ["unknown", null],
    ]);
  });

  it("one an admin cut to what had sold, sold out then, long after its last order", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published, tickets: WAITING });
    await sell(event, { type: "early", at: published + HOUR, quantity: 10 });
    await api.db.query(`update public.ticket_types set quantity_sold = 10 where event_id = $1 and id = 'early'`, [event.eventId]);
    const before = Date.now() - 60_000;
    await adminEdit(event, [{ ...TICKETS[0], quantityAvailable: 10 }, WAITING[1]]);
    const [early, ga] = (await insights(event)).releases;
    expect(early).toMatchObject({ soldOut: true, everSoldOut: true, soldOutAt: expect.any(String) });
    expect(Date.parse(early.soldOutAt!)).toBeGreaterThan(before);
    expect(ga).toMatchObject({ onSale: "after_previous", onSaleFrom: early.soldOutAt });
  });

  it("a draft's waiting ticket isn't published, rather than waiting", async () => {
    const draft = await draftEvent(api, host, { ticketTypes: WAITING });
    expect((await insights(draft)).releases.map((r) => [r.onSale, r.waitingFor])).toEqual([["not_published", null], ["not_published", null]]);
  });

  it("one added to a live event is on sale from then, and a draft's not at all", async () => {
    const event = await eventAt(Date.now() + 10 * DAY, { publishedAt: published });
    const added = published + 6 * DAY;
    await api.db.query(
      `insert into public.event_moderation_log (event_id, action, actor_id, created_at, details)
       values ($1, 'edited', $2, to_timestamp($3::float8), '{"ticketTypes": {"old": [{"id": "early"}], "new": [{"id": "early"}, {"id": "ga"}]}}'::jsonb)`,
      [event.eventId, admin.userId, added / 1000],
    );
    expect((await insights(event)).releases.map((r) => r.onSaleFrom)).toEqual([iso(published), iso(added)]);
    const draft = await draftEvent(api, host);
    expect((await insights(draft)).releases[0]).toMatchObject({ onSale: "not_published", onSaleFrom: null, ticketsSold: 0, firstSaleAt: null });
  });
});

describe("a seated event", () => {
  it("is reported on like any other: people, seats on the map as capacity, and arrivals", async () => {
    const { event, map } = await seatedEvent(api, host, admin);
    api.stripe.checkout.sessions.create.mockResolvedValueOnce(embeddedSession("cs_seated"));
    const res = await api.call(createCheckout, {
      params: { eventId: event.eventId },
      body: { seats: { mapVersion: map.version, seatIds: ["A1", "A2", "B1"] } },
    });
    expect(res.status).toBe(201);
    const orderId = api.stripe.checkout.sessions.create.mock.lastCall![0].client_reference_id as string;
    const session = {
      id: "cs_seated",
      object: "checkout.session",
      client_reference_id: orderId,
      ...(await sessionAmount(api.db, orderId)),
      payment_status: "paid",
      payment_intent: "pi_seated",
      customer_details: { email: "buyer@example.com" },
    };
    expect((await api.send(stripeWebhook, stripeWebhookRequest({ type: "checkout.session.completed", data: { object: session } }))).status).toBe(200);
    await api.db.query(`update public.tickets set checked_in_at = now() where order_id = $1 and ticket_type_id = 'prem'`, [orderId]);

    const report = await insights(event);
    // 4 premium and 5 standard seats (one is blocked), and 10 standing.
    expect(report.salesPace).toMatchObject({ ticketsSold: 3, capacity: 19 });
    expect(report.salesTimes).toMatchObject({ orders: 1, ticketsSold: 3 });
    expect(report.arrivals).toMatchObject({ checkedIn: 2, ticketsSold: 3 });
    expect(report.releases.map((r) => [r.ticketTypeId, r.quantityAvailable, r.ticketsSold, r.onSale, r.soldOut])).toEqual([
      ["prem", 4, 2, "from_publish", false],
      ["std", 5, 1, "from_publish", false],
      ["ga", 10, 0, "from_publish", false],
    ]);
  });
});

describe("how often", () => {
  it("one account's reports share a limit, taken after every other refusal; another account has its own", async () => {
    const other = await approvedOrganiser(api, admin);
    await givePro(other);
    const events = [await publishedEvent(api, host, admin), await publishedEvent(api, host, admin)];
    const theirs = await publishedEvent(api, other, admin);
    for (let i = 0; i < 3; i += 1) await read(theirs);
    await compare([]);
    const hits = () => api.db.query<{ user_id: string; hits: number }>(`select user_id, hits from private.rate_limits where bucket = 'insights'`);
    expect(await hits()).toEqual([]);
    expect((await read(events[0])).status).toBe(200);
    expect((await compare(events.map((e) => e.eventId))).status).toBe(200);
    expect(await hits()).toEqual([{ user_id: host.userId, hits: 2 }]);

    await api.db.query(`update private.rate_limits set hits = $1 where bucket = 'insights'`, [REPORT_LIMITS.insights.hits]);
    for (const res of [await read(events[0]), await compare(events.map((e) => e.eventId))]) {
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([429, "rate_limited", "60"]);
    }
    expect((await read(theirs, other.token)).status).toBe(200);
    // The free analytics have their own, wider one.
    const analytics = () => api.call(getEventAnalytics, { token: host.token, params: { eventId: events[0].eventId } });
    expect((await analytics()).status).toBe(200);
    await api.db.query(`update private.rate_limits set hits = $1 where bucket = 'analytics'`, [REPORT_LIMITS.analytics.hits]);
    const refused = await analytics();
    expect([refused.status, refused.headers.get("retry-after")]).toEqual([429, "60"]);
  });

  it("a report runs two queries at a time at most, so it never holds every connection", async () => {
    const events = [await publishedEvent(api, host, admin), await publishedEvent(api, host, admin)];
    const { db } = api;
    let [running, most] = [0, 0];
    const counting = new TestApi({
      query: async (text, params, options) => {
        most = Math.max(most, (running += 1));
        try {
          return await db.query(text, params, options);
        } finally {
          running -= 1;
        }
      },
    });
    const token = counting.tokenFor({ userId: host.userId, email: "host@example.com", emailVerified: true, isAdmin: false });
    expect((await counting.call(getEventInsights, { token, params: { eventId: events[0].eventId } })).status).toBe(200);
    expect((await counting.call(compareEvents, { token, query: { events: events.map((e) => e.eventId).join(",") } })).status).toBe(200);
    expect(most).toBe(2);
  });
});

describe("events side by side", () => {
  it("has each event's figures as its own analytics has them, in the order asked", async () => {
    const start = Date.now() - 5 * DAY;
    const [first, second] = [await eventAt(start, { title: "First" }), await eventAt(Date.now() + 5 * DAY, { title: "Second" })];
    await sell(first, { at: start - 10 * DAY, quantity: 2, scannedAt: [start, start] });
    await sell(first, { at: start - 2 * DAY, quantity: 3, refundedCents: 1000 });
    await sell(first, { at: start - 2 * DAY, quantity: 4, status: "refunded" });
    await sell(first, { at: start + HOUR });
    await api.db.query(`insert into public.event_view_counts (event_id, day, source, views) values ($1, current_date - 3, 'instagram', 40)`, [first.eventId]);

    const res = await compare([second.eventId, first.eventId]);
    expect(res.status).toBe(200);
    const { events } = res.body as EventComparison;
    expect(events.map((e) => e.event.title)).toEqual(["Second", "First"]);
    expect(events[0]).toMatchObject({ ticketsInLastWeek: null, door: "not-yet", checkedIn: 0, totals: { orders: 0, ticketsSold: 0, grossCents: 0 } });
    expect(events[1]).toMatchObject({ capacity: 140, ticketsInLastWeek: 3, door: "counted", checkedIn: 2, onSaleFrom: expect.any(String) });

    const own = await api.call(getEventAnalytics, {
      token: host.token,
      params: { eventId: first.eventId },
      query: { from: new Date(start - 60 * DAY).toISOString().slice(0, 10) },
    });
    const { conversionRate: ignored, ...totals } = own.body.totals;
    void ignored;
    expect(totals).toMatchObject({ orders: 3, ticketsSold: 6, views: 40 });
    expect(events[1].totals).toMatchObject(totals);
  });

  it("has a conversion rate only when views were counted for the event's whole life", async () => {
    const events = [await eventAt(Date.now() + 5 * DAY), await eventAt(Date.now() + 6 * DAY)];
    await sell(events[0], { at: Date.now() });
    await api.db.query(`insert into public.event_view_counts (event_id, day, source, views) values ($1, current_date, 'direct', 10)`, [events[0].eventId]);
    const ids = events.map((e) => e.eventId);
    expect((await compare(ids)).body.events[0].totals.conversionRate).toBeCloseTo(0.1);
    await api.db.query(`update public.events set created_at = now() - interval '40 days' where id = $1`, [ids[0]]);
    expect((await compare(ids)).body.events[0].totals.conversionRate).toBeNull();
  });

  it("takes 2 to 5 different events", async () => {
    const [a, b] = [await publishedEvent(api, host, admin), await publishedEvent(api, host, admin)];
    for (const ids of [[], [a.eventId], [a.eventId, a.eventId.toUpperCase()], Array.from({ length: 6 }, () => crypto.randomUUID())]) {
      const res = await compare(ids);
      expect([ids.length, res.status, Object.keys(res.body.fieldErrors)]).toEqual([ids.length, 400, ["events"]]);
    }
    expect((await compare([a.eventId, b.eventId])).status).toBe(200);
  });
});
