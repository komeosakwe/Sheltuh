import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EventComparison, EventInsights } from "@/lib/api/types";
import { calculateBookingFeeCents } from "@/lib/fees";
import { getEventAnalytics } from "@/lib/server/handlers/analytics";
import { adminGiveFreePro } from "@/lib/server/handlers/host-plan";
import { compareEvents, getEventInsights } from "@/lib/server/handlers/insights";
import { generateTicketCode } from "@/lib/server/ticket-issuance";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin } from "./helpers/fixtures";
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

/** A published event moved to start at `startsAt` for 4 hours, first live at `publishedAt`. */
async function eventAt(startsAt: number, options: { publishedAt?: number; title?: string; timeZone?: string; tickets?: unknown[]; owner?: Host } = {}) {
  const event = await publishedEvent(api, options.owner ?? host, admin, { title: options.title ?? "Test event", ticketTypes: options.tickets ?? TICKETS });
  await api.db.query(
    `update public.events set starts_at = to_timestamp($2::float8), ends_at = to_timestamp($3::float8), state = $4, time_zone = $5 where id = $1`,
    [event.eventId, startsAt / 1000, (startsAt + 4 * HOUR) / 1000, options.timeZone ? "WA" : "VIC", options.timeZone ?? "Australia/Melbourne"],
  );
  if (options.publishedAt) {
    await api.db.query(`update public.event_moderation_log set created_at = to_timestamp($2::float8) where event_id = $1 and action = 'approved'`, [
      event.eventId,
      options.publishedAt / 1000,
    ]);
  }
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

  it("counts people by quarter hour, without undone check-ins or refunded orders", async () => {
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
