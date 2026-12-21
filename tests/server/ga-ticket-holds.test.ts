import postgres from "postgres";
import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import { runCheckoutExpiry } from "@/lib/server/handlers/checkout-expiry";
import {
  cancelPendingOrder,
  createCheckout,
  GA_HOLD_LIMITS,
  getOrderPayment,
  SEAT_HOLD_LIMITS,
  stripeWebhook,
  TICKETS_HELD_CODE,
} from "@/lib/server/handlers/orders";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, lapseTicketHolds, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// General admission holds (docs/architecture.md, "General admission holds";
// supabase/migrations/20261221000000_ga_ticket_holds.sql): a paid checkout
// holds its general admission tickets from the moment its order is made, for
// 20 minutes or until the order leaves pending. Nobody else can be sold held
// tickets, so a sell-out refuses checkouts up front instead of charging and
// refunding the late payers. The refund stays the backstop for a payment
// that arrives after its hold lapsed.

const TICKETS = [
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 4 },
  { id: "free", name: "Free list", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 4 },
  { id: "big", name: "Big room", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 200 },
];

type Line = { ticketTypeId: string; quantity: number };

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;
let ips = 0;
let sessions = 0;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  vi.spyOn(console, "info").mockImplementation(() => {});
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  await enablePayouts(api, organiser.organiserId);
  // A session per order (stripe_checkout_session_id is unique).
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_hold_${++sessions}`));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Each checkout from its own address unless told otherwise, so the per-client limits stay out of the way. */
function checkout(
  lineItems: Line[],
  options: { ip?: string | null; key?: string; eventId?: string; token?: string; body?: Record<string, unknown> } = {},
) {
  const ip = options.ip === undefined ? `198.51.100.${(++ips % 250) + 1}` : options.ip;
  return api.call(createCheckout, {
    token: options.token,
    params: { eventId: options.eventId ?? event.eventId },
    body: { lineItems, ...options.body },
    headers: { ...(ip ? { "x-forwarded-for": ip } : {}), ...(options.key ? { "idempotency-key": options.key } : {}) },
  });
}

/** A pending paid order, as checkout leaves it. */
async function pendingOrder(lineItems: Line[], options: Parameters<typeof checkout>[1] = {}): Promise<string> {
  const res = await checkout(lineItems, options);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.orderId as string;
}

/** Live holds per ticket type (people). */
async function held(eventId = event.eventId): Promise<Record<string, number>> {
  const rows = await api.db.query<{ ticket_type_id: string; people: number }>(
    `select ticket_type_id, sum(people)::int as people from private.ticket_holds
      where event_id = $1 and expires_at > now() group by ticket_type_id order by ticket_type_id`,
    [eventId],
  );
  return Object.fromEntries(rows.map((r) => [r.ticket_type_id, r.people]));
}

/** Every hold row of an order, lapsed or not. */
async function holdRows(orderId: string) {
  return api.db.query<{ ticket_type_id: string; people: number; minutes_left: number; client_key: string | null }>(
    `select ticket_type_id, people, extract(epoch from expires_at - now())::float8 / 60 as minutes_left, client_key
       from private.ticket_holds where order_id = $1 order by ticket_type_id`,
    [orderId],
  );
}

async function sold(eventId = event.eventId): Promise<Record<string, number>> {
  const rows = await api.db.query<{ id: string; sold: number }>(
    `select id, quantity_sold as sold from public.ticket_types where event_id = $1 order by id`,
    [eventId],
  );
  return Object.fromEntries(rows.map((r) => [r.id, r.sold]));
}

async function orderRow(orderId: string) {
  const [row] = await api.db.query<{ status: string; session: string | null; tickets: number }>(
    `select status::text as status, stripe_checkout_session_id as session,
            (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets
       from public.orders o where o.id = $1`,
    [orderId],
  );
  return row;
}

async function completed(orderId: string, paymentIntent = `pi_${orderId.slice(4, 20)}`) {
  return stripeWebhookRequest({
    type: "checkout.session.completed",
    id: `evt_${paymentIntent}`,
    data: {
      object: {
        id: (await orderRow(orderId)).session,
        object: "checkout.session",
        client_reference_id: orderId,
        ...(await sessionAmount(api.db, orderId)),
        payment_status: "paid",
        payment_intent: paymentIntent,
        customer_details: { email: "buyer@example.com" },
      },
    },
  });
}

const pay = async (orderId: string) => api.send(stripeWebhook, completed(orderId));

const cancel = (orderId: string) => api.call(cancelPendingOrder, { params: { sessionId: orderId }, method: "POST" });

const payment = (orderId: string) =>
  api.call(getOrderPayment, { params: { sessionId: orderId }, headers: { "x-forwarded-for": "192.0.2.10" } });

async function publicTier(id: string) {
  const res = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
  expect(res.status).toBe(200);
  return (res.body.ticketTypes as { id: string; remaining?: number; soldOut?: boolean }[]).find((t) => t.id === id)!;
}

describe("a paid checkout holds its general admission tickets", () => {
  it("from the moment its order is made, for the seats' window; payment turns the hold into the sale", async () => {
    const orderId = await pendingOrder([
      { ticketTypeId: "ga", quantity: 2 },
      { ticketTypeId: "free", quantity: 1 },
    ]);
    const rows = await holdRows(orderId);
    expect(rows.map((r) => [r.ticket_type_id, r.people])).toEqual([
      ["free", 1],
      ["ga", 2],
    ]);
    // 20 minutes: the pay deadline (15) plus time for a last-moment payment to be confirmed.
    expect(GA_HOLD_LIMITS.hold).toBe(SEAT_HOLD_LIMITS.hold);
    for (const r of rows) {
      expect(r.minutes_left).toBeGreaterThan(19.5);
      expect(r.minutes_left).toBeLessThanOrEqual(20);
      expect(r.client_key).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(await sold()).toMatchObject({ ga: 0, free: 0 });

    expect((await pay(orderId)).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 3 });
    expect(await sold()).toMatchObject({ ga: 2, free: 1 });
    expect(await holdRows(orderId)).toEqual([]);
  });

  it("while the rest are held: 409 tickets_held, worded for what's free now; once they're sold: plain sold out", async () => {
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);

    const two = await checkout([{ ticketTypeId: "ga", quantity: 2 }]);
    expect([two.status, two.body.code, two.body.error]).toEqual([
      409,
      TICKETS_HELD_CODE,
      `Only 1 of "GA" left right now (others are in people's baskets). Choose fewer, or try again in a few minutes.`,
    ]);
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);

    const third = await checkout([{ ticketTypeId: "ga", quantity: 1 }]);
    expect([third.status, third.body.code, third.body.error]).toEqual([
      409,
      TICKETS_HELD_CODE,
      `The rest of the "GA" tickets are in other people's baskets right now. Try again in a few minutes: any they don't buy come back.`,
    ]);
    // A refusal writes nothing: no order, no hold, no Stripe session.
    expect(await api.db.query(`select count(*)::int as n from public.orders`)).toEqual([{ n: 2 }]);
    expect(await held()).toEqual({ ga: 4 });
    expect(api.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2);

    // Both pay: nobody was charged for a ticket that wasn't there.
    expect((await pay(first)).status).toBe(200);
    expect((await pay(second)).status).toBe(200);
    expect([(await orderRow(first)).status, (await orderRow(second)).status]).toEqual(["paid", "paid"]);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold()).toMatchObject({ ga: 4 });
    expect(await held()).toEqual({});

    const after = await checkout([{ ticketTypeId: "ga", quantity: 1 }]);
    expect([after.status, after.body.code, after.body.error]).toEqual([409, undefined, `"GA" is sold out.`]);
  });

  it("buyers see what's left beside the holds; it isn't sold out until it's sold", async () => {
    expect(await publicTier("ga")).toMatchObject({ remaining: 4, soldOut: false });
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);
    expect(await publicTier("ga")).toMatchObject({ remaining: 1, soldOut: false });
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await publicTier("ga")).toMatchObject({ remaining: 0, soldOut: false });

    // Released: back on sale.
    expect((await cancel(second)).body.status).toBe("released");
    expect(await publicTier("ga")).toMatchObject({ remaining: 1, soldOut: false });
    // A lapsed hold counts for nothing, even before anything tidies it.
    await lapseTicketHolds(api, { orderId: first });
    expect(await publicTier("ga")).toMatchObject({ remaining: 4, soldOut: false });
  });

  it("the payment page doesn't call an order's own held tickets sold out; another order's do count", async () => {
    const mine = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    expect((await payment(mine)).body).toMatchObject({ status: "open" });

    // Its hold lapsed and someone else held the tickets: paying now would be refunded.
    await lapseTicketHolds(api, { orderId: mine });
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect((await payment(mine)).body).toMatchObject({ status: "sold_out" });
  });

  it("a free member order can't take tickets held by a paid checkout", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 4 },
    ]);
    const res = await checkout([{ ticketTypeId: "free", quantity: 1 }], {
      token: member.token,
      body: { buyerEmail: "mia@example.com" },
    });
    expect([res.status, res.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(await sold()).toMatchObject({ free: 0 });
  });
});

describe("holds end when the checkout does", () => {
  it("Back (the cancel route) releases them at once", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).status).toBe(409);
    expect((await cancel(orderId)).body.status).toBe("released");
    expect(await holdRows(orderId)).toEqual([]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
  });

  it("Stripe's checkout.session.expired releases them", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    const { session } = await orderRow(orderId);
    await api.send(
      stripeWebhook,
      stripeWebhookRequest({
        type: "checkout.session.expired",
        id: "evt_expired",
        data: { object: { id: session, object: "checkout.session", client_reference_id: orderId, status: "expired" } },
      }),
    );
    expect((await orderRow(orderId)).status).toBe("failed");
    expect(await holdRows(orderId)).toEqual([]);
    expect(await held()).toEqual({});
  });

  it("the sweeper releases an overdue checkout's; a fresh one keeps its hold", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const overdue = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);
    const fresh = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    await api.db.query(`update public.orders set created_at = created_at - make_interval(mins => $2) where id = $1`, [
      overdue,
      CHECKOUT_PAY_MINUTES + 1,
    ]);
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ claimed: 1, released: 1 });
    expect((await orderRow(overdue)).status).toBe("failed");
    expect(await holdRows(overdue)).toEqual([]);
    expect(await held()).toEqual({ ga: 1 });
    expect((await orderRow(fresh)).status).toBe("pending");
  });

  it("past its pay deadline the payment page closes it, and its holds go with it", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.db.query(`update public.orders set created_at = created_at - make_interval(mins => $2) where id = $1`, [
      orderId,
      CHECKOUT_PAY_MINUTES + 1,
    ]);
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "time_up" });
    expect(await holdRows(orderId)).toEqual([]);
  });

  it("a lapsed hold is tidied by the next hold on its ticket type; its order stays pending (it can still pay)", async () => {
    const lapsed = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await lapseTicketHolds(api, { orderId: lapsed });
    expect(await holdRows(lapsed)).toHaveLength(1);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await holdRows(lapsed)).toEqual([]);
    expect((await orderRow(lapsed)).status).toBe("pending");
  });

  it("any move out of pending releases them (the trigger); staying pending doesn't", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.db.query(`update public.orders set status = 'pending', buyer_email = 'fan@example.com' where id = $1`, [orderId]);
    expect(await held()).toEqual({ ga: 2 });
    await api.db.query(`update public.orders set status = 'failed' where id = $1`, [orderId]);
    expect(await held()).toEqual({});
  });

  it("a checkout kept for a retry (Stripe didn't answer) keeps its hold for the retry; the purge releases one never retried", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const key = crypto.randomUUID();
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timeout" }));
    const first = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip: "203.0.113.50", key });
    expect([first.status, first.body.code]).toEqual([503, "payment_provider_unavailable"]);
    const [kept] = await api.db.query<{ id: string }>(`select id from public.orders where event_id = $1`, [event.eventId]);
    expect(await held()).toEqual({ ga: 4 });

    // The same key again: its own held tickets aren't someone else's, so the retry goes through on the same order.
    const retry = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip: "203.0.113.50", key });
    expect(retry.status, JSON.stringify(retry.body)).toBe(201);
    expect(retry.body.orderId).toBe(kept.id);
    expect(await held()).toEqual({ ga: 4 });

    // Another kept order, never retried: the purge fails it two days on, and its holds go too.
    const other = crypto.randomUUID();
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timeout" }));
    expect((await cancel(kept.id)).body.status).toBe("released");
    expect((await checkout([{ ticketTypeId: "ga", quantity: 2 }], { ip: "203.0.113.51", key: other })).status).toBe(503);
    const [abandoned] = await api.db.query<{ order_id: string }>(
      `select order_id from private.checkout_attempts where idempotency_key = $1::uuid`,
      [other],
    );
    await api.db.query(`update private.checkout_attempts set created_at = now() - interval '3 days' where idempotency_key = $1::uuid`, [other]);
    await api.db.query(`select * from private.purge_operational_data()`);
    expect((await orderRow(abandoned.order_id)).status).toBe("failed");
    expect(await holdRows(abandoned.order_id)).toEqual([]);
  });
});

describe("the backstop: a payment after its hold lapsed", () => {
  it("is refunded if someone else got the tickets meanwhile; the holder's payment goes through", async () => {
    const late = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    await lapseTicketHolds(api, { orderId: late });
    const holder = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);

    // Two left unsold beside the live hold, but the late order needs four: refunded, never part-filled.
    expect((await pay(late)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(late)).status);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect((await pay(holder)).status).toBe(200);
    expect((await orderRow(holder)).status).toBe("paid");
    expect(await sold()).toMatchObject({ ga: 2 });
  });

  it("is fulfilled if the tickets are still there", async () => {
    const late = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await lapseTicketHolds(api, { orderId: late });
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await pay(late)).status).toBe(200);
    expect((await orderRow(late)).status).toBe("paid");
    expect(await sold()).toMatchObject({ ga: 2 });
  });
});

describe("anti-hoarding: one client's holds per event", () => {
  it(`one address can hold ${GA_HOLD_LIMITS.perClientPeople} people's tickets at once; then 429 until one ends`, async () => {
    expect(GA_HOLD_LIMITS.perClientPeople).toBe(40);
    const ip = "203.0.113.77";
    const a = await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip });
    await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip });
    await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip });
    await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip });
    const over = await checkout([{ ticketTypeId: "big", quantity: 1 }], { ip });
    expect([over.status, over.body.code, over.headers.get("retry-after")]).toEqual([429, "client_rate_limited", "1200"]);
    expect(await held()).toEqual({ big: 40 });

    // Another address isn't affected; ending one of this client's checkouts makes room again.
    await pendingOrder([{ ticketTypeId: "big", quantity: 1 }]);
    expect((await cancel(a)).body.status).toBe("released");
    await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip });
  });

  it("without a client address it fails open, as the checkout limits do", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip: null });
    expect(await held()).toEqual({ big: 50 });
    expect(await api.db.query(`select count(*)::int as n from private.ticket_holds where client_key is null`)).toEqual([{ n: 5 }]);
  });

  it("a client holding nothing is never refused by it, however large its one order", async () => {
    const clientKey = "c".repeat(64);
    const hold = (orderId: string) =>
      api.db.query<{ result: string }>(
        `select result
           from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 20000, 1500, 21500, 1500, 'fan@example.com',
                                        null, 0, null, '20 minutes'::interval, $5, 5)`,
        [
          orderId,
          event.eventId,
          event.organiserId,
          JSON.stringify([{ ticketTypeId: "big", ticketTypeName: "Big room", unitPriceCents: 2000, feePolicy: "buyer-pays", quantity: 10 }]),
          clientKey,
        ],
      );
    // A cap of 5 people: the first order of 10 is held, a second refused and rolled back (no order row).
    expect((await hold(`ord_${"a".repeat(32)}`))[0].result).toBe("held");
    expect((await hold(`ord_${"b".repeat(32)}`))[0].result).toBe("client_cap");
    expect(await api.db.query(`select id from public.orders order by id`)).toEqual([{ id: `ord_${"a".repeat(32)}` }]);
    expect(await held()).toEqual({ big: 10 });
  });
});

describe("the app's payment sheet (a payment intent)", () => {
  it("holds as the web does; Back releases them", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    const body = { paymentUi: "payment_sheet", buyerEmail: "fan@example.com", buyerName: "Zoë Smith" };
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }], { body });
    expect((await orderRow(orderId)).session).toMatch(/^pi_/);
    expect(await held()).toEqual({ ga: 4 });
    const refused = await checkout([{ ticketTypeId: "ga", quantity: 1 }], { body });
    expect([refused.status, refused.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(api.stripe.paymentIntents.create).toHaveBeenCalledTimes(1);

    expect((await cancel(orderId)).body.status).toBe("released");
    expect(await held()).toEqual({});
  });
});

describe("seated orders with general admission lines", () => {
  let seated: EventRecord;
  let mapVersion: number;

  beforeEach(async () => {
    const made = await seatedEvent(api, organiser, admin);
    seated = made.event;
    mapVersion = made.map.version;
  });

  const seatedBody = (seatIds: string[]) => ({ seats: { mapVersion, seatIds } });

  it("hold their general admission lines with the seats, in one step; payment sells both", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { eventId: seated.eventId, body: seatedBody(["A1"]) });
    expect(await held(seated.eventId)).toEqual({ ga: 2 });
    expect((await seatStates(api, seated.eventId)).A1).toBe(`held:${orderId}`);

    expect((await pay(orderId)).status).toBe(200);
    expect((await orderRow(orderId)).status).toBe("paid");
    expect(await sold(seated.eventId)).toMatchObject({ ga: 2 });
    expect(await held(seated.eventId)).toEqual({});
  });

  it("are refused, holding no seat, when their general admission tickets are in other baskets", async () => {
    // The standing tier's 10: all held by general admission checkouts.
    await pendingOrder([{ ticketTypeId: "ga", quantity: 10 }], { eventId: seated.eventId });
    const res = await checkout([{ ticketTypeId: "ga", quantity: 1 }], { eventId: seated.eventId, body: seatedBody(["A2"]) });
    expect([res.status, res.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect((await seatStates(api, seated.eventId)).A2).toBe("free");
    expect(await held(seated.eventId)).toEqual({ ga: 10 });
  });

  it("the database still serves the previous app version's call (no general admission hold): deploys can go DB first", async () => {
    const orderId = `ord_${"7".repeat(32)}`;
    const [{ result }] = await api.db.query<{ result: string }>(
      `select result
         from private.hold_seats($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9, $10, $11, $12, $13::text[],
                                 $14::interval, $15, $16::interval, $17, $18, $19, $20)`,
      [
        orderId,
        seated.eventId,
        seated.organiserId,
        seated.title,
        JSON.stringify([
          { ticketTypeId: "prem", ticketTypeName: "Premium", unitPriceCents: 5000, feePolicy: "buyer-pays", quantity: 1 },
          { ticketTypeId: "ga", ticketTypeName: "Standing", unitPriceCents: 2000, feePolicy: "buyer-pays", quantity: 1 },
        ]),
        7000,
        420,
        7420,
        420,
        null,
        null,
        mapVersion,
        ["A3"],
        SEAT_HOLD_LIMITS.hold,
        SEAT_HOLD_LIMITS.attempts.limit,
        SEAT_HOLD_LIMITS.attempts.window,
        SEAT_HOLD_LIMITS.capMin,
        SEAT_HOLD_LIMITS.capShare,
        0,
        null,
      ],
    );
    expect(result).toBe("held");
    expect((await seatStates(api, seated.eventId)).A3).toBe(`held:${orderId}`);
    expect(await holdRows(orderId)).toEqual([]);
  });
});

describe("GET …/payment and the cancel route when Stripe is busy", () => {
  const busy = [
    ["rate-limited", () => new Stripe.errors.StripeRateLimitError({ message: "Too many requests" })],
    ["unreachable", () => new Stripe.errors.StripeConnectionError({ message: "timeout" })],
    ["failing on its side", () => new Stripe.errors.StripeAPIError({ message: "boom", statusCode: 500 } as never)],
  ] as const;

  it.each(busy)("Stripe %s reading a Checkout Session: 503 with Retry-After, not a 500, and nothing logged that identifies the order", async (_, error) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    api.stripe.checkout.sessions.retrieve.mockRejectedValueOnce(error());
    const res = await payment(orderId);
    expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "payment_provider_unavailable", "2"]);
    const logged = warn.mock.calls.flat().map(String).join("\n");
    expect(logged).not.toContain(orderId);
    expect(logged).not.toContain("cs_hold_");
    // Nothing changed: the next read answers normally.
    expect((await payment(orderId)).body).toMatchObject({ status: "open" });
    expect(await held()).toEqual({ ga: 1 });
  });

  it("the app's payment intent rate-limited: 503 too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], {
      body: { paymentUi: "payment_sheet", buyerEmail: "fan@example.com", buyerName: "Zoë Smith" },
    });
    api.stripe.paymentIntents.retrieve.mockRejectedValueOnce(new Stripe.errors.StripeRateLimitError({ message: "slow down" }));
    const res = await payment(orderId);
    expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "payment_provider_unavailable", "2"]);
  });

  it("a refusal that isn't Stripe being busy is still an error (500), not a 503", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    api.stripe.checkout.sessions.retrieve.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({ message: "No such checkout.session", statusCode: 400 } as never),
    );
    expect((await payment(orderId)).status).toBe(500);
  });

  it("Back while Stripe is busy: 503, the order and its hold kept", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    api.stripe.checkout.sessions.expire.mockRejectedValueOnce(new Stripe.errors.StripeRateLimitError({ message: "slow down" }));
    api.stripe.checkout.sessions.retrieve.mockRejectedValueOnce(new Stripe.errors.StripeRateLimitError({ message: "slow down" }));
    const res = await cancel(orderId);
    expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "payment_provider_unavailable", "2"]);
    expect((await orderRow(orderId)).status).toBe("pending");
    expect(await held()).toEqual({ ga: 2 });
  });
});

describe("a sell-out rush", () => {
  // Concurrent on a real Postgres (TEST_DATABASE_URL: the pool runs these at once); one at a time on PGlite.
  it("many buyers for the last tickets: never more held than left, every held checkout is fulfilled, nobody is charged and refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const results = await Promise.all(Array.from({ length: 16 }, () => checkout([{ ticketTypeId: "ga", quantity: 1 }])));
    const made = results.filter((r) => r.status === 201).map((r) => r.body.orderId as string);
    const refused = results.filter((r) => r.status !== 201);
    expect(made).toHaveLength(4);
    expect(refused.map((r) => [r.status, r.body.code])).toEqual(Array.from({ length: 12 }, () => [409, TICKETS_HELD_CODE]));
    expect(await held()).toEqual({ ga: 4 });

    const paid = await Promise.all(made.map((orderId) => pay(orderId)));
    expect(paid.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await Promise.all(made.map(async (id) => (await orderRow(id)).status))).toEqual(["paid", "paid", "paid", "paid"]);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold()).toMatchObject({ ga: 4 });
    expect(await held()).toEqual({});
  });

  it("mixed sizes: the people held never pass the stock", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sizes = [3, 2, 2, 1, 1, 4, 1, 2, 3, 1];
    const results = await Promise.all(sizes.map((quantity) => checkout([{ ticketTypeId: "ga", quantity }])));
    const heldPeople = results.reduce((n, r, i) => n + (r.status === 201 ? sizes[i] : 0), 0);
    expect(heldPeople).toBeLessThanOrEqual(4);
    expect((await held()).ga ?? 0).toBe(heldPeople);
    for (const r of results) if (r.status !== 201) expect([r.status, r.body.code]).toEqual([409, TICKETS_HELD_CODE]);
  });
});

// Two sessions at once on the same ticket type: only a real server (PGlite is one connection).
describe.skipIf(!process.env.TEST_DATABASE_URL)("concurrency (real Postgres only)", () => {
  const LINE = (quantity: number) =>
    JSON.stringify([{ ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 3000, feePolicy: "buyer-pays", quantity }]);

  const createGaOrder = (conn: postgres.Sql, orderId: string, quantity: number) =>
    conn.unsafe(
      `select result, ticket_type_id
         from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, $5, $6, $7, $8, 'fan@example.com',
                                      null, 0, null, '20 minutes'::interval, null, null)`,
      [orderId, event.eventId, event.organiserId, LINE(quantity), 3000 * quantity, 230 * quantity, 3230 * quantity, 230 * quantity],
    );

  async function waitUntilBlocked(conn: postgres.Sql) {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid");
    return async () => {
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]);
        if (row?.wait_event_type === "Lock") return;
        if (i > 200) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
  }

  it("a second checkout for the same tickets waits on the first, then sees its hold", async () => {
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await createGaOrder(one, `ord_${"1".repeat(32)}`, 3))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = createGaOrder(two, `ord_${"2".repeat(32)}`, 2).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0]).toMatchObject({ result: "held_by_others", ticket_type_id: "ga" });
    } finally {
      await one.end();
      await two.end();
    }
    expect(await held()).toEqual({ ga: 3 });
    expect(await api.db.query(`select count(*)::int as n from public.orders`)).toEqual([{ n: 1 }]);
  });

  it("a late payment (its hold lapsed) waits on a new hold being made, then is refused, not sold over it", async () => {
    const late = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    await lapseTicketHolds(api, { orderId: late });
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await createGaOrder(one, `ord_${"3".repeat(32)}`, 1))[0].result).toBe("held");
      // The webhook's fulfilment for the late order runs meanwhile, on the app's pool: it waits for the tier.
      const paying = pay(late);
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
        );
        if (row.n > 0) break;
        if (i > 200) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
      await one.unsafe("commit");
      expect((await paying).status).toBe(200);
    } finally {
      await one.end();
    }
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(late)).status);
    expect(await sold()).toMatchObject({ ga: 0 });
    expect(await held()).toEqual({ ga: 1 });
  });

  it("one client's concurrent checkouts can't pass its cap together (the client lock)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ip = "203.0.113.99";
    // Six checkouts of 10 at once from one address: 40 people at most get held.
    const results = await Promise.all(
      Array.from({ length: 6 }, () => checkout([{ ticketTypeId: "big", quantity: 10 }], { ip })),
    );
    const made = results.filter((r) => r.status === 201).length;
    expect(made).toBeLessThanOrEqual(4);
    expect((await held()).big ?? 0).toBe(made * 10);
    for (const r of results) if (r.status !== 201) expect(r.status).toBe(429);
  });
});
