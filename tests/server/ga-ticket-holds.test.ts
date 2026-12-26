import postgres from "postgres";
import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import { adminGetTicketHolds, adminReleaseTicketHolds, adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { PAID_HOLD_FOR, runCheckoutExpiry, TICKET_HOLDS_WATCH } from "@/lib/server/handlers/checkout-expiry";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import {
  cancelPendingOrder,
  createCheckout,
  GA_HOLD_LIMITS,
  getOrderPayment,
  SEAT_HOLD_LIMITS,
  stripeWebhook,
  TICKET_LOCKED_CODE,
  TICKETS_HELD_CODE,
} from "@/lib/server/handlers/orders";
import { findEventById } from "@/lib/server/handlers/event-queries";
import { createPromoCode } from "@/lib/server/handlers/promo-codes";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, eventInput, lapseTicketHolds, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// General admission holds (docs/architecture.md, "General admission holds";
// supabase/migrations/20261230000000_ga_ticket_holds.sql): a paid checkout
// holds its general admission tickets from the moment its order is made, for
// 20 minutes or until the order leaves pending. Nobody else can be sold held
// tickets, so a sell-out refuses checkouts up front instead of charging and
// refunding the late payers. The refund stays the backstop for a payment
// that arrives after its hold lapsed, and for an order made unheld (past one
// client's limits, or while an event's holds are stopped).

const TICKETS = [
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 4 },
  { id: "free", name: "Free list", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 4 },
  { id: "big", name: "Big room", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 200 },
  { id: "hall", name: "Hall", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 200 },
  { id: "yard", name: "Yard", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 200 },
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

/** Stripe doesn't answer the next Checkout Session. */
const stripeTimesOut = () =>
  api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timeout" }));

/** How old an order is, its holds with it. */
async function age(orderId: string, minutes: number) {
  await api.db.query(`update public.orders set created_at = created_at - make_interval(mins => $2) where id = $1`, [orderId, minutes]);
  await api.db.query(
    `update private.ticket_holds set expires_at = expires_at - make_interval(mins => $2), extends_to = extends_to - make_interval(mins => $2)
      where order_id = $1`,
    [orderId, minutes],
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

// Free bookings are bound by the holds in the database, not only by the API's early check: both
// private.place_free_order and private.confirm_free_order take their tickets through
// private.fulfil_order_detailed, which counts other orders' live holds after locking the ticket type.
describe("free bookings respect holds in the database too", () => {
  const FREE_LINE = (quantity: number) =>
    JSON.stringify([{ ticketTypeId: "free", ticketTypeName: "Free list", unitPriceCents: 0, feePolicy: "buyer-pays", quantity }]);
  const codes = (n: number, prefix: string) =>
    JSON.stringify(
      Array.from({ length: n }, (_, i) => ({ ticketCode: `${prefix}${i}AA-AAAA`, ticketTypeId: "free", ticketTypeName: "Free list" })),
    );

  /** private.place_free_order as the API calls it for a member, past the API's own check. */
  async function placeFree(orderId: string, userId: string, quantity: number) {
    const [row] = await api.db.query<{ r: string }>(
      `select private.place_free_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 'mia@example.com', null, $5, $6::text::jsonb,
              4, 10, '24 hours') as r`,
      [orderId, event.eventId, event.organiserId, FREE_LINE(quantity), userId, codes(quantity, "F")],
    );
    return row.r;
  }

  /** A guest's free booking (202, link emailed); its token, from the email's link. */
  async function guestBooking(email: string, quantity: number): Promise<string> {
    const res = await checkout([{ ticketTypeId: "free", quantity }], { body: { buyerEmail: email } });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    await api.runDeferred();
    const match = api.sendEmail.mock.calls.at(-1)![0].text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/);
    if (!match) throw new Error("no confirmation link in the email");
    return match[1];
  }

  const confirmLink = (token: string) => api.call(confirmFreeOrder, { body: { token } });

  it("a member's free order that got past the API's check is sold out while a paid checkout holds the tickets", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    const paid = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 4 },
    ]);
    expect(await placeFree(`ord_${"5".repeat(32)}`, member.userId, 1)).toBe("sold_out");
    // Nothing kept: no order, no sale, no daily allowance used.
    expect(await api.db.query(`select id from public.orders where id = $1`, [`ord_${"5".repeat(32)}`])).toEqual([]);
    expect(await sold()).toMatchObject({ free: 0 });
    expect(await api.db.query(`select hits from private.rate_limits where user_id = $1`, [member.userId])).toEqual([]);

    // The holder pays, with no refund; once the rest are released, a member's order goes through.
    expect((await pay(paid)).status).toBe(200);
    expect((await orderRow(paid)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await placeFree(`ord_${"6".repeat(32)}`, member.userId, 1)).toBe("sold_out");
    await api.db.query(`update public.ticket_types set quantity_available = 5 where event_id = $1 and id = 'free'`, [event.eventId]);
    expect(await placeFree(`ord_${"6".repeat(32)}`, member.userId, 1)).toBe("paid");
  });

  it("a guest's link confirmed while a paid checkout holds the tickets: 409 tickets_held, nothing issued, and the link still good", async () => {
    // Booked while nothing was held: a guest's pending booking holds nothing until its link is confirmed.
    const token = await guestBooking("fan@example.com", 2);
    const paid = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 4 },
    ]);

    const res = await confirmLink(token);
    expect([res.status, res.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(res.body.error).toBe(
      "The last of these tickets are in other people's baskets right now, so nothing was booked. Try this link again in a few minutes: any they don't buy come back.",
    );
    const guest = async () => {
      const [row] = await api.db.query<{ status: string; tickets: number }>(
        `select status::text as status, (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets
           from public.orders o where o.confirmation_token_hash is not null`,
      );
      return row;
    };
    expect(await guest()).toEqual({ status: "pending", tickets: 0 });
    expect(await sold()).toMatchObject({ free: 0 });

    // The holder's payment goes through: nobody charged and refunded.
    expect((await pay(paid)).status).toBe(200);
    expect((await orderRow(paid)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold()).toMatchObject({ free: 4 });

    // Now they're sold, not held: the link says so, for good.
    const late = await confirmLink(token);
    expect([late.status, late.body.error, late.body.code]).toEqual([409, "Those tickets just ran out.", undefined]);
    expect(await guest()).toEqual({ status: "failed", tickets: 0 });
  });

  it("a guest's link confirmed after the hold ended takes the released tickets", async () => {
    const token = await guestBooking("fan@example.com", 2);
    const paid = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 3 },
    ]);
    // One left beside the hold, the link wants two.
    expect((await confirmLink(token)).status).toBe(409);

    expect((await cancel(paid)).body.status).toBe("released");
    // The very same link.
    const res = await confirmLink(token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await sold()).toMatchObject({ free: 2 });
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

describe("one client's limits: past them the order is made without a hold, never refused", () => {
  const LIMITS = GA_HOLD_LIMITS.client;
  const setStock = (id: string, stock: number) =>
    api.db.query(`update public.ticket_types set quantity_available = $3 where event_id = $1 and id = $2`, [event.eventId, id, stock]);
  /** The client's hits on its checkout limits. */
  const hits = () =>
    api.db.query<{ bucket: string; hits: number }>(
      `select replace(bucket, $1, '<event>') as bucket, hits from private.client_rate_limits where bucket like '%checkouts%' order by bucket`,
      [event.eventId],
    );

  it("many buyers behind one address: all are sold to; past the event's limit theirs aren't held, and the page says so", async () => {
    expect(LIMITS.eventPeople).toBe(40);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const ip = "203.0.113.77";
    const heldOrders: string[] = [];
    for (let i = 0; i < 4; i++) heldOrders.push(await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip }));
    const next = await checkout([{ ticketTypeId: "big", quantity: 2 }], { ip });
    expect([next.status, next.body.ticketsHeld]).toEqual([201, undefined]);
    expect(await holdRows(next.body.orderId)).toEqual([]);
    expect((await payment(next.body.orderId)).body).toMatchObject({ status: "open", ticketsHeld: false });
    expect(await held()).toEqual({ big: 40 });
    // Logged as a count: no order, address or key.
    const lines = info.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("Checkout made without a ticket hold"));
    expect(lines).toEqual([`Checkout made without a ticket hold: event ${event.eventId}, 2 people.`]);

    // Unheld, unsold: paid for, it gets its tickets.
    expect((await pay(next.body.orderId)).status).toBe(200);
    expect(await orderRow(next.body.orderId)).toMatchObject({ status: "paid", tickets: 2 });
    // Another address isn't affected; one of theirs paid for makes room to hold again.
    expect((await holdRows(await pendingOrder([{ ticketTypeId: "big", quantity: 1 }])))).toHaveLength(1);
    expect((await pay(heldOrders[0])).status).toBe(200);
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip }))).toHaveLength(1);
  });

  it("of one ticket type, at most the larger of 8 people and a quarter of what's unsold", async () => {
    expect([LIMITS.typePeople, LIMITS.typeShare]).toEqual([8, 0.25]);
    const ip = "203.0.113.79";
    // 24 unsold: 8. An order past it is made unheld; one within it still is held.
    await setStock("big", 24);
    await pendingOrder([{ ticketTypeId: "big", quantity: 6 }], { ip });
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "big", quantity: 3 }], { ip }))).toEqual([]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 2 }], { ip });
    expect(await held()).toEqual({ big: 8 });
    // 60 unsold: 15. The other ticket type's holds don't count against it.
    await setStock("hall", 60);
    await pendingOrder([{ ticketTypeId: "hall", quantity: 15 }], { ip });
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "hall", quantity: 1 }], { ip }))).toEqual([]);
    expect(await held()).toEqual({ big: 8, hall: 15 });
  });

  it("over an hour, twice that; what's paid for is given back", async () => {
    expect([LIMITS.windowTimes, LIMITS.window]).toEqual([2, "1 hour"]);
    const ip = "203.0.113.80";
    await setStock("big", 24);
    const eight = () => pendingOrder([{ ticketTypeId: "big", quantity: 8 }], { ip });
    for (let i = 0; i < 2; i++) {
      const orderId = await eight();
      expect(await holdRows(orderId)).toHaveLength(1);
      expect((await cancel(orderId)).body.status).toBe("released");
    }
    // Nothing is held now, but 16 people's were within the hour.
    const third = await eight();
    expect(await holdRows(third)).toEqual([]);
    expect((await cancel(third)).body.status).toBe("released");
    await api.db.query(`update private.ticket_hold_log set held_at = held_at - interval '61 minutes'`);
    const later = await eight();
    expect(await holdRows(later)).toHaveLength(1);

    // Buyers who pay never use it up.
    expect((await pay(later)).status).toBe(200);
    expect(await api.db.query(`select 1 from private.ticket_hold_log where order_id = $1`, [later])).toEqual([]);
    await setStock("big", 60);
    for (let i = 0; i < 4; i++) {
      const orderId = await eight();
      expect(await holdRows(orderId)).toHaveLength(1);
      expect((await pay(orderId)).status).toBe(200);
    }
  });

  // One address that takes tickets again the moment it can and never pays, minute by minute: each checkout has its
  // Stripe session at once and is closed by the sweeper at 17 minutes, as late as it can be.
  it.each([
    { admits: 1, left: 1, sizes: [1] },
    { admits: 1, left: 4, sizes: [4] },
    { admits: 1, left: 4, sizes: [1] },
    { admits: 1, left: 4, sizes: [3, 1] },
    { admits: 1, left: 6, sizes: [6, 2, 1] },
    { admits: 1, left: 10, sizes: [8, 2] },
    // Groups, up to 20 people at once. What's left is always whole groups (ticket_types_admits_multiple).
    { admits: 10, left: 10, sizes: [1] },
    { admits: 10, left: 20, sizes: [1] },
    { admits: 10, left: 20, sizes: [2, 1] },
    { admits: 10, left: 30, sizes: [2, 1] },
    { admits: 5, left: 15, sizes: [2, 1] },
    { admits: 4, left: 20, sizes: [3, 1] },
    { admits: 3, left: 18, sizes: [6, 1] },
    { admits: 2, left: 4, sizes: [1] },
    { admits: 2, left: 20, sizes: [5, 1] },
  ])("the last $left, $admits a ticket (taken $sizes at a time), can't be kept off sale by one address, hour after hour", async ({ admits, left, sizes }) => {
    await setStock("ga", left);
    await api.db.query(`update public.ticket_types set admits = $2 where event_id = $1 and id = 'ga'`, [event.eventId, admits]);
    const key = "a".repeat(64);
    const MINUTES = 180;
    let n = 0;
    const heldAt: number[] = [];
    const open: { id: string; age: number }[] = [];
    for (let minute = 0; minute < MINUTES; minute++) {
      for (const size of sizes) {
        for (;;) {
          const id = `ord_${(++n).toString(16).padStart(32, "0")}`;
          const [row] = await api.db.query<{ result: string }>(
            `select result from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, $5, 0, $5, 0, 'fan@example.com',
                                                        null, 0, null, $6::interval, $7, $8::text::jsonb, $9::interval)`,
            [
              id, event.eventId, event.organiserId,
              JSON.stringify([
                { ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 3000, feePolicy: "organiser-absorbs", quantity: size, ...(admits > 1 ? { admits } : {}) },
              ]),
              3000 * size, GA_HOLD_LIMITS.hold, key, JSON.stringify(LIMITS), GA_HOLD_LIMITS.firstHold,
            ],
          );
          if (row.result !== "held") break;
          await api.db.query(`update public.orders set stripe_checkout_session_id = $2 where id = $1`, [id, `cs_${id}`]);
          open.push({ id, age: 0 });
        }
      }
      heldAt.push((await held()).ga ?? 0);
      // A minute later.
      await api.db.query(`update private.ticket_holds set expires_at = expires_at - interval '1 minute'`);
      await api.db.query(`update private.ticket_hold_log set held_at = held_at - interval '1 minute'`);
      for (const order of open) if (++order.age === 17) await api.db.query(`update public.orders set status = 'failed' where id = $1`, [order.id]);
    }
    // In every hour: something can be bought for a good part of it, and no more than two rounds of what's left are held.
    for (let start = 0; start + 60 <= MINUTES; start++) {
      const hour = heldAt.slice(start, start + 60);
      expect(hour.filter((people) => left - people >= admits).length, `from minute ${start}`).toBeGreaterThanOrEqual(20);
      expect(hour.reduce((sum, people) => sum + people, 0)).toBeLessThanOrEqual(2 * left * 20);
    }
  });

  it("the last ticket: a buyer who goes Back twice is held for twice, and can still buy it the third time", async () => {
    await setStock("ga", 1);
    const ip = "203.0.113.84";
    for (let i = 0; i < 2; i++) {
      const res = await checkout([{ ticketTypeId: "ga", quantity: 1 }], { ip });
      expect([res.status, res.body.ticketsHeld]).toEqual([201, true]);
      expect((await cancel(res.body.orderId)).body.status).toBe("released");
    }
    const third = await checkout([{ ticketTypeId: "ga", quantity: 1 }], { ip });
    expect([third.status, third.body.ticketsHeld]).toEqual([201, undefined]);
    expect((await payment(third.body.orderId)).body).toMatchObject({ status: "open", ticketsHeld: false });
    expect((await pay(third.body.orderId)).status).toBe(200);
    expect(await orderRow(third.body.orderId)).toMatchObject({ status: "paid", tickets: 1 });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("a checkout Stripe never answered isn't counted: nobody could pay for it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stripeTimesOut();
    expect((await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip: "203.0.113.81" })).status).toBe(503);
    expect(await api.db.query(`select people from private.ticket_hold_log`)).toEqual([{ people: 4 }]);
    await api.db.query(`update public.orders set status = 'failed'`);
    expect(await api.db.query(`select people from private.ticket_hold_log`)).toEqual([]);
  });

  it("without a client address only the order itself counts, as the checkout limits do", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) await pendingOrder([{ ticketTypeId: "big", quantity: 10 }], { ip: null });
    expect(await held()).toEqual({ big: 50 });
    expect(await api.db.query(`select count(*)::int as n from private.ticket_holds where client_key is null`)).toEqual([{ n: 5 }]);
    expect(await api.db.query(`select 1 from private.ticket_hold_log`)).toEqual([]);
  });

  it(`one order of more than ${LIMITS.eventPeople} people is made unheld, with or without a client address`, async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ip = "203.0.113.78";
    const lines = [
      { ticketTypeId: "big", quantity: 20 },
      { ticketTypeId: "hall", quantity: 20 },
      { ticketTypeId: "yard", quantity: 1 },
    ];
    const large = await pendingOrder(lines, { ip });
    expect(await holdRows(large)).toEqual([]);
    expect((await payment(large)).body).toMatchObject({ status: "open", ticketsHeld: false });
    const keyless = await pendingOrder(lines, { ip: null });
    expect(await holdRows(keyless)).toEqual([]);
    expect(await held()).toEqual({});

    // The unheld one counts for nothing: the same address can still hold up to the limit.
    const forty = await pendingOrder(lines.slice(0, 2), { ip });
    expect(await held()).toEqual({ big: 20, hall: 20 });
    expect((await payment(forty)).body.ticketsHeld).toBe(true);

    expect((await pay(large)).status).toBe(200);
    expect((await orderRow(large)).status).toBe("paid");
    expect(await sold()).toMatchObject({ big: 20, hall: 20, yard: 1 });
  });

  it("an unheld buyer whose tickets went meanwhile gets the whole payment back, once, however often Stripe says so", async () => {
    const ip = "203.0.113.82";
    api.ticketHoldsOff = true;
    const unheld = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { ip });
    api.ticketHoldsOff = false;
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    expect((await pay(first)).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await pay(unheld)).status).toBe(200);
    await api.runDeferred();
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(unheld)).status);
    expect((await orderRow(unheld)).tickets).toBe(0);
    expect(new Set(api.stripe.refunds.create.mock.calls.map((call) => call[1]?.idempotencyKey)).size).toBe(1);
    expect(api.stripe.refunds.create.mock.calls[0][0]).not.toHaveProperty("amount");
    expect(await sold()).toMatchObject({ ga: 4 });
  });

  it("tickets in other people's checkouts, or gone in a race for them, don't use up the address's checkouts", async () => {
    const ip = "203.0.113.83";
    await pendingOrder([{ ticketTypeId: "big", quantity: 1 }], { ip });
    await pendingOrder([{ ticketTypeId: "big", quantity: 1 }], { ip });
    const before = await hits();
    expect(before.map((row) => row.hits)).toEqual([2, 2, 2]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    for (let i = 0; i < 3; i++) expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }], { ip })).body.code).toBe(TICKETS_HELD_CODE);
    const mine = () => api.db.query<{ n: number }>(`select count(*)::int as n from public.orders`);
    const [{ n }] = await mine();

    // Past the early check (the tickets were free when it looked): refused as the order is made, and given back.
    const racing = new TestApi({
      ...api.db,
      query: async <T,>(sql: string, params?: unknown[]) => {
        const rows = await api.db.query(sql, params);
        return (sql.includes("quantity_sold as remaining") ? rows.map((row) => ({ ...(row as object), held: 0 })) : rows) as T[];
      },
    });
    const raced = await racing.call(createCheckout, {
      params: { eventId: event.eventId },
      body: { lineItems: [{ ticketTypeId: "ga", quantity: 1 }] },
      headers: { "x-forwarded-for": ip },
    });
    expect([raced.status, raced.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect((await mine())[0].n).toBe(n);
    // The other buyer's address made its own three; this one's are unchanged.
    expect((await hits()).map((row) => row.hits).sort()).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it("buyers on different connections can between them hold all of a ticket type", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const last = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect((await holdRows(last)).map((r) => r.people)).toEqual([1]);
    expect(await held()).toMatchObject({ ga: 4 });
  });

  it("TICKET_HOLDS_OFF: new checkouts hold nothing; one already held keeps its tickets", async () => {
    const before = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    api.ticketHoldsOff = true;
    const off = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await holdRows(off)).toEqual([]);
    expect(await held()).toEqual({ ga: 2 });
    expect((await checkout([{ ticketTypeId: "ga", quantity: 3 }])).body.code).toBe(TICKETS_HELD_CODE);
    expect((await pay(before)).status).toBe(200);
    expect((await pay(off)).status).toBe(200);
    expect(await sold()).toMatchObject({ ga: 3 });
  });
});

describe("a hold is short until the buyer can pay", () => {
  it("full length once the checkout has its Stripe session", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const [row] = await holdRows(orderId);
    expect(row.minutes_left).toBeGreaterThan(19);
    expect(row.minutes_left).toBeLessThanOrEqual(20);
    expect(row.client_key).toMatch(/^[0-9a-f]{64}$/);
  });

  it("Stripe never answered: back on sale in about 3 minutes, not 20", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stripeTimesOut();
    expect((await checkout([{ ticketTypeId: "ga", quantity: 4 }])).status).toBe(503);
    const [{ id }] = await api.db.query<{ id: string }>(`select id from public.orders`);
    const [row] = await holdRows(id);
    expect(row.minutes_left).toBeGreaterThan(2.9);
    expect(row.minutes_left).toBeLessThanOrEqual(3);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 4 }])).body.code).toBe(TICKETS_HELD_CODE);
    await age(id, 3);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 4 }])).body.ticketsHeld).toBe(true);
  });

  it("the slowest checkout that can still succeed keeps its tickets: a retry just inside 2 minutes, then a slow Stripe", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const key = crypto.randomUUID();
    const ip = "203.0.113.84";
    stripeTimesOut();
    expect((await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key })).status).toBe(503);
    const [{ id }] = await api.db.query<{ id: string }>(`select id from public.orders`);
    await api.db.query(`update public.orders set created_at = created_at - interval '115 seconds' where id = $1`, [id]);
    await api.db.query(`update private.ticket_holds set expires_at = expires_at - interval '115 seconds', extends_to = extends_to - interval '115 seconds'`);
    api.stripe.checkout.sessions.create.mockImplementationOnce(async () => {
      // 33 seconds pass: two tries of 15 and the pause between them.
      await api.db.query(`update private.ticket_holds set expires_at = expires_at - interval '33 seconds', extends_to = extends_to - interval '33 seconds'`);
      return embeddedSession("cs_hold_slow");
    });
    const retry = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key });
    expect([retry.status, retry.body.orderId, retry.body.ticketsHeld]).toEqual([201, id, true]);
    expect((await holdRows(id))[0].minutes_left).toBeGreaterThan(17);
  });

  it("one that did lapse first: held again if the tickets are free, or the answer doesn't promise them", async () => {
    const lapsesMeanwhile = (id: string, meanwhile?: () => Promise<unknown>) =>
      api.stripe.checkout.sessions.create.mockImplementationOnce(async () => {
        await lapseTicketHolds(api, { eventId: event.eventId });
        await meanwhile?.();
        return embeddedSession(id);
      });
    lapsesMeanwhile("cs_hold_lapsed_1");
    const again = await checkout([{ ticketTypeId: "ga", quantity: 4 }]);
    expect([again.status, again.body.ticketsHeld]).toEqual([201, true]);
    expect(await held()).toEqual({ ga: 4 });
    expect((await cancel(again.body.orderId)).body.status).toBe("released");

    let other = "";
    lapsesMeanwhile("cs_hold_lapsed_2", async () => {
      other = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    });
    const missed = await checkout([{ ticketTypeId: "ga", quantity: 4 }]);
    expect([missed.status, missed.body.ticketsHeld]).toEqual([201, undefined]);
    expect(await held()).toEqual({ ga: 1 });
    expect((await holdRows(other))[0].minutes_left).toBeGreaterThan(19);
  });

  it("the app's payment intent counts as the session does", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    // The app's checkout is a signed-in member's.
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], {
      token: (await api.signUp({ email: "fan@example.com" })).token,
      body: { paymentUi: "payment_sheet", buyerEmail: "fan@example.com", buyerName: "Zoë Smith" },
    });
    expect((await holdRows(orderId))[0].minutes_left).toBeGreaterThan(19);
  });
});

describe("paid, but the webhook is late", () => {
  const complete = () => {
    api.stripe.checkout.sessions.expire.mockRejectedValue(new Error("Only open sessions can be expired"));
    api.stripe.checkout.sessions.retrieve.mockResolvedValue({ status: "complete", payment_status: "paid" } as never);
  };

  it("the sweeper finds the payment and keeps the tickets past 20 minutes: the buyer still gets them", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    await age(orderId, CHECKOUT_PAY_MINUTES + 3);
    complete();
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ complete: 1, released: 0 });
    // Two hours from when the order was made, and no longer counted against its address.
    const [row] = await holdRows(orderId);
    expect(Math.round(row.minutes_left)).toBe(120 - CHECKOUT_PAY_MINUTES - 3);
    expect(row.client_key).toBeNull();
    expect(await api.db.query(`select 1 from private.ticket_hold_log`)).toEqual([]);

    await age(orderId, 30);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).body.code).toBe(TICKETS_HELD_CODE);
    expect((await pay(orderId)).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 4 });
    expect(await held()).toEqual({});
  });

  it("a hold that had already lapsed (or never was) is made again if there's room, never over someone else's", async () => {
    api.ticketHoldsOff = true;
    const unheld = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    api.ticketHoldsOff = false;
    const lapsed = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await age(lapsed, 25);
    await age(unheld, 25);
    const other = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    complete();
    expect((await runCheckoutExpiry(api.deps)).complete).toBe(2);
    // Two were free, for whichever the sweeper reached first; the other buyer's two weren't touched.
    expect(await held()).toEqual({ ga: 4 });
    expect((await holdRows(other)).map((r) => r.people)).toEqual([2]);
  });

  it("fewer tickets than are held: the paid order's own live hold is still kept", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.db.query(`update public.ticket_types set quantity_available = 2 where event_id = $1 and id = 'ga'`, [event.eventId]);
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    complete();
    expect((await runCheckoutExpiry(api.deps)).complete).toBe(1);
    expect((await holdRows(orderId))[0].minutes_left).toBeGreaterThan(100);
    expect((await pay(orderId)).status).toBe(200);
    expect((await orderRow(orderId)).status).toBe("paid");
  });

  it("complete but not paid (a payment that takes days to clear): held no longer than any other checkout, and still counted", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const [{ client_key: key }] = await holdRows(orderId);
    await age(orderId, CHECKOUT_PAY_MINUTES + 3);
    api.stripe.checkout.sessions.expire.mockRejectedValue(new Error("Only open sessions can be expired"));
    api.stripe.checkout.sessions.retrieve.mockResolvedValue({ status: "complete", payment_status: "unpaid" } as never);
    expect((await runCheckoutExpiry(api.deps)).complete).toBe(1);
    const [row] = await holdRows(orderId);
    expect(row.minutes_left).toBeLessThanOrEqual(20 - CHECKOUT_PAY_MINUTES - 3);
    expect(row.client_key).toBe(key);
    expect(await api.db.query(`select client_key, people from private.ticket_hold_log`)).toEqual([{ client_key: key, people: 2 }]);

    // Its tickets are on sale again after that; it still gets them if they're there once it clears.
    await age(orderId, 3);
    expect(await held()).toEqual({});
    expect((await pay(orderId)).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
  });

  it("the app's card payment still going through (it can still fail): kept as long, but counted against its address until it's paid", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const [{ client_key: key }] = await holdRows(orderId);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    await api.db.query(`update public.orders set stripe_checkout_session_id = 'pi_processing' where id = $1`, [orderId]);
    await age(orderId, CHECKOUT_PAY_MINUTES + 3);
    api.stripe.paymentIntents.cancel.mockRejectedValue(new Error("It can't be cancelled while processing"));
    api.stripe.paymentIntents.retrieve.mockResolvedValue({ status: "processing" } as never);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await runCheckoutExpiry(api.deps)).failed).toBe(1);
    let [row] = await holdRows(orderId);
    expect(Math.round(row.minutes_left)).toBe(120 - CHECKOUT_PAY_MINUTES - 3);
    expect(row.client_key).toBe(key);
    expect(await api.db.query(`select client_key, people from private.ticket_hold_log`)).toEqual([{ client_key: key, people: 2 }]);

    // Paid by the next look: no longer counted.
    api.stripe.paymentIntents.retrieve.mockResolvedValue({ status: "succeeded" } as never);
    await api.db.query(`update private.checkout_expiry_checks set next_check_at = now() - interval '1 second'`);
    expect((await runCheckoutExpiry(api.deps)).complete).toBe(1);
    [row] = await holdRows(orderId);
    expect(row.client_key).toBeNull();
    expect(await api.db.query(`select 1 from private.ticket_hold_log`)).toEqual([]);
  });

  it("not paid, and never held (past its address's limits): it isn't given a hold; paid, it is", async () => {
    api.ticketHoldsOff = true;
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    api.ticketHoldsOff = false;
    const extend = (paid: boolean, processing: boolean) =>
      api.db.query<{ held: boolean }>(`select private.extend_order_hold($1, now() + interval '1 hour', $2, $3) as held`, [orderId, paid, processing]);
    expect(await extend(false, true)).toEqual([{ held: false }]);
    expect(await holdRows(orderId)).toEqual([]);
    expect(await extend(true, false)).toEqual([{ held: true }]);
    expect(await holdRows(orderId)).toHaveLength(1);
  });

  it("never longer than two hours, and an order that's settled holds nothing", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const extend = () =>
      api.db.query<{ held: boolean }>(
        `select private.extend_order_hold(o.id, o.created_at + $2::interval, true) as held from public.orders o where o.id = $1`,
        [orderId, PAID_HOLD_FOR],
      );
    await age(orderId, 121);
    expect(await extend()).toEqual([{ held: false }]);
    expect(await held()).toEqual({});
    await api.db.query(`update public.orders set status = 'failed', created_at = now() where id = $1`, [orderId]);
    expect(await extend()).toEqual([{ held: false }]);
    expect(await holdRows(orderId)).toEqual([]);
  });
});

describe("a ticket type that opens after another", () => {
  let staged: EventRecord;

  beforeEach(async () => {
    staged = await publishedEvent(api, organiser, admin, {
      title: "Staged",
      ticketTypes: [
        { id: "early", name: "Early bird", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 2 },
        { id: "second", name: "Second release", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 50, opensAfterPrevious: true },
      ],
    });
  });

  const buy = (ticketTypeId: string, options: Parameters<typeof checkout>[1] = {}) =>
    checkout([{ ticketTypeId, quantity: 1 }], { eventId: staged.eventId, ...options });
  const second = async () => {
    const res = await api.call(getPublicEventBySlug, { params: { slug: staged.slug } });
    return (res.body.ticketTypes as { id: string; opensAfter?: { name: string } }[]).find((t) => t.id === "second")!.opensAfter?.name;
  };

  it("opens while all that's left above it is held, waits again if that's released; sold out still means sold", async () => {
    expect([await second(), (await buy("second")).body.code]).toEqual(["Early bird", TICKET_LOCKED_CODE]);
    const first = await buy("early");
    expect(first.status).toBe(201);
    // One is still free to buy.
    expect((await buy("second")).body.code).toBe(TICKET_LOCKED_CODE);
    const last = await buy("early");
    expect(last.status).toBe(201);

    expect(await second()).toBeUndefined();
    const started = await buy("second");
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const early = await api.db.query(`select quantity_sold, sold_out_at from public.ticket_types where event_id = $1 and id = 'early'`, [staged.eventId]);
    expect(early).toEqual([{ quantity_sold: 0, sold_out_at: null }]);

    // Released: early birds first again. The order already made keeps going.
    expect((await cancel(last.body.orderId)).body.status).toBe("released");
    expect([await second(), (await buy("second")).body.code]).toEqual(["Early bird", TICKET_LOCKED_CODE]);
    expect((await pay(started.body.orderId)).status).toBe(200);
    expect((await orderRow(started.body.orderId)).status).toBe("paid");

    // Really sold out: open for good.
    const again = await buy("early");
    for (const res of [first, again]) expect((await pay(res.body.orderId)).status).toBe(200);
    expect(await second()).toBeUndefined();
    expect((await buy("second")).status).toBe(201);
  });

  it("a retry of an order already made goes through though its ticket type waits again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const early = [await buy("early"), await buy("early")];
    const key = crypto.randomUUID();
    const ip = "203.0.113.85";
    stripeTimesOut();
    expect((await buy("second", { ip, key })).status).toBe(503);
    expect((await cancel(early[0].body.orderId)).body.status).toBe("released");
    expect((await buy("second")).body.code).toBe(TICKET_LOCKED_CODE);
    const retry = await buy("second", { ip, key });
    expect(retry.status, JSON.stringify(retry.body)).toBe(201);
    expect(await api.db.query(`select 1 from public.orders where event_id = $1 and line_items->0->>'ticketTypeId' = 'second'`, [staged.eventId])).toHaveLength(1);
  });

  it("after a seated ticket type: when every seat left is held or sold", async () => {
    const made = await seatedEvent(api, organiser, admin);
    await api.db.query(`update public.ticket_types set opens_after_previous = true where event_id = $1 and id = 'ga'`, [made.event.eventId]);
    const locked = async () =>
      (await api.db.query<{ blocker_id: string }>(`select blocker_id from private.ticket_type_locks($1)`, [made.event.eventId])).map((r) => r.blocker_id);
    expect(await locked()).toEqual(["std"]);
    const orderId = await pendingOrder([], {
      eventId: made.event.eventId,
      body: { seats: { mapVersion: made.map.version, seatIds: ["A1"] } },
    });
    // Every unsold seat above it held by a live checkout.
    await api.db.query(
      `update public.event_seats set hold_order_id = $2, hold_expires_at = now() + interval '5 minutes'
        where event_id = $1 and ticket_type_id = 'std' and not blocked and sold_order_id is null`,
      [made.event.eventId, orderId],
    );
    expect(await locked()).toEqual([]);
    await api.db.query(`update public.event_seats set hold_expires_at = now() - interval '1 second' where event_id = $1 and ticket_type_id = 'std' and hold_order_id is not null`, [made.event.eventId]);
    expect(await locked()).toEqual(["std"]);
  });
});

describe("what's left isn't given away exactly while the unsold stock is large", () => {
  it("public remaining and the tickets_held 409: a count only at 10 or fewer unsold; 0 when all of a large stock is held", async () => {
    // 24 unsold: 12 held, then 10 sold.
    await api.db.query(`update public.ticket_types set quantity_available = 24 where event_id = $1 and id = 'big'`, [event.eventId]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 6 }]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 6 }]);
    const sale = await pendingOrder([{ ticketTypeId: "big", quantity: 10 }]);
    expect((await pay(sale)).status).toBe(200);
    // 14 unsold, 2 of them free: more than REMAINING_SHOWN_AT_MOST unsold, so no count (it was 2).
    const tier = await publicTier("big");
    expect(tier.soldOut).toBe(false);
    expect(tier).not.toHaveProperty("remaining");
    const three = await checkout([{ ticketTypeId: "big", quantity: 3 }]);
    expect([three.status, three.body.code, three.body.error]).toEqual([
      409,
      TICKETS_HELD_CODE,
      `There aren't that many "Big room" tickets left right now (others are in people's baskets). Choose fewer, or try again in a few minutes.`,
    ]);
    // Every unsold ticket held: 0 (not sold out), still no large number.
    await pendingOrder([{ ticketTypeId: "big", quantity: 2 }]);
    expect(await publicTier("big")).toMatchObject({ remaining: 0, soldOut: false });
    const one = await checkout([{ ticketTypeId: "big", quantity: 1 }]);
    expect([one.status, one.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(one.body.error).not.toMatch(/\d/);
  });
});

describe("much of a ticket type held for a while: an ops notice", () => {
  const notices = () => api.sendEmail.mock.calls.map(([email]) => email).filter((email) => email.subject.includes("Many tickets are held in checkouts"));
  /** One sweep of the pay deadline; the notes before it made two minutes older. */
  async function sweep(minutes = 2) {
    await api.db.query(
      `update private.ticket_hold_watch w set high_at = array(select x.at - make_interval(mins => $1) from unnest(w.high_at) x (at) order by 1)`,
      [minutes],
    );
    const { holdsHigh } = await runCheckoutExpiry(api.deps);
    await api.runDeferred();
    return holdsHigh;
  }

  it("after several high readings, in a row or not; one email an hour per event, with counts only", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.opsAlertEmail = "ops@example.com";
    await api.db.query(`update public.ticket_types set quantity_available = 12 where event_id = $1 and id = 'big'`, [event.eventId]);
    const orders = [
      await pendingOrder([{ ticketTypeId: "big", quantity: 5 }], { body: { buyerEmail: "fan@example.com" } }),
      await pendingOrder([{ ticketTypeId: "big", quantity: 4 }]),
    ];
    for (let i = 1; i < TICKET_HOLDS_WATCH.readings; i++) expect(await sweep()).toBe(0);
    // A quiet sweep in between doesn't start it again.
    await api.db.query(`update private.ticket_holds set expires_at = expires_at - interval '1 hour'`);
    expect(await sweep()).toBe(0);
    await api.db.query(`update private.ticket_holds set expires_at = expires_at + interval '1 hour'`);
    expect(await sweep()).toBe(1);

    expect(notices()).toHaveLength(1);
    const { text } = notices()[0];
    expect(text).toContain(event.eventId);
    expect(text).toContain("9 of 12 unsold");
    // What it's about, by name, and where to act on it: not Stripe or the payouts.
    expect(text).toContain(event.title);
    expect(text).toContain("Big room");
    expect(text).toContain(`/admin/events?status=published&view=all&q=${encodeURIComponent(event.title).replace(/%20/g, "+")}`);
    expect(text).not.toMatch(/stripe|payouts/i);
    for (const id of orders) expect(text).not.toContain(id);
    expect(text).not.toContain("fan@example.com");
    expect(text).not.toMatch(/[0-9a-f]{64}/);

    // Still high: not emailed again within the hour.
    expect(await sweep()).toBe(1);
    expect(notices()).toHaveLength(1);
    await api.db.query(`update private.platform_rate_limits set window_started_at = now() - interval '61 minutes'`);
    expect(await sweep()).toBe(1);
    expect(notices()).toHaveLength(2);

    // Readings older than the window are forgotten.
    expect((await cancel(orders[0])).body.status).toBe("released");
    expect(await sweep(31)).toBe(0);
    expect(await api.db.query(`select event_id from private.ticket_hold_watch`)).toEqual([]);
  });

  it("half or less, or most of a few tickets but not all, isn't high", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 20 }]);
    await sweep();
    expect(await api.db.query(`select event_id from private.ticket_hold_watch`)).toEqual([]);
  });

  it.each([1, 4])("every one of the last %i held for longer than one checkout can last: a notice", async (left) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.opsAlertEmail = "ops@example.com";
    await api.db.query(`update public.ticket_types set quantity_available = $2 where event_id = $1 and id = 'ga'`, [event.eventId, left]);
    // Each left unpaid until the sweep closes it, and taken again at once.
    const noticed: number[] = [];
    for (let round = 0; round < 2; round++) {
      const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: left }]);
      for (let minutes = 0; minutes < 16; minutes += 2) {
        if (await sweep()) noticed.push(round * 16 + minutes);
        await age(orderId, 2);
      }
      expect((await cancel(orderId)).body.status).toBe("released");
    }
    // One checkout, however slow, is a normal sale.
    expect(noticed[0]).toBe(2 * (TICKET_HOLDS_WATCH.allReadings - 1));
    expect(noticed[0]).toBeGreaterThan(CHECKOUT_PAY_MINUTES + 2);
    expect(notices()).toHaveLength(1);
    expect(notices()[0].text).toContain(`${left} of ${left} unsold`);
    expect(notices()[0].text).toContain("Every ticket left of a type");
  });

  // Someone buying the last table of 10, or 8 of the last 15, holds as much as a busy sale does, alone.
  it.each([
    { what: "the last table of 10", admits: 10, left: 10, quantity: 1 },
    { what: "8 of the last 15", admits: 1, left: 15, quantity: 8 },
  ])("one connection holding $what: nothing for one checkout, a notice once it's longer", async ({ admits, left, quantity }) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    api.opsAlertEmail = "ops@example.com";
    const { eventId } = await publishedEvent(api, organiser, admin, {
      ticketTypes: [{ id: "last", name: "Last ones", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: left, ...(admits > 1 ? { admits } : {}) }],
    });
    const take = () => pendingOrder([{ ticketTypeId: "last", quantity }], { eventId, ip: "203.0.113.87" });
    const first = await take();
    // The whole of its hold, 20 minutes.
    for (let i = 0; i < 10; i++) expect(await sweep(), `reading ${i + 1}`).toBe(0);
    expect((await cancel(first)).body.status).toBe("released");
    await take();
    for (let reading = 11; reading < TICKET_HOLDS_WATCH.allReadings; reading++) expect(await sweep()).toBe(0);
    expect(await sweep()).toBe(1);
    expect(notices()).toHaveLength(1);
    expect(notices()[0].text).toContain(`${admits * quantity} of ${left} unsold`);
    expect(notices()[0].text).toContain("Connections holding them: 1");
  });

  it("the same 8 of the last 15, held by two connections: a notice after the usual few readings", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await api.db.query(`update public.ticket_types set quantity_available = 15 where event_id = $1 and id = 'big'`, [event.eventId]);
    for (let i = 0; i < 2; i++) await pendingOrder([{ ticketTypeId: "big", quantity: 4 }]);
    for (let reading = 1; reading < TICKET_HOLDS_WATCH.readings; reading++) expect(await sweep()).toBe(0);
    expect(await sweep()).toBe(1);
  });

  it("the last ticket held for the whole of one checkout: no notice; nor for one ticket type after another", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const id of ["ga", "hall", "yard"]) {
      await api.db.query(`update public.ticket_types set quantity_available = 1 where event_id = $1 and id = $2`, [event.eventId, id]);
      const orderId = await pendingOrder([{ ticketTypeId: id, quantity: 1 }]);
      // The whole of its hold, 20 minutes.
      for (let i = 0; i < 10; i++) expect(await sweep()).toBe(0);
      expect((await pay(orderId)).status).toBe(200);
    }
  });
});

describe("an admin's say over an event's holds", () => {
  const release = (token?: string, eventId = event.eventId, body?: Record<string, unknown>) =>
    api.call(adminReleaseTicketHolds, { token, params: { eventId }, method: "POST", body });
  const state = (token?: string, eventId = event.eventId) => api.call(adminGetTicketHolds, { token, params: { eventId } });
  const minutesUntil = (iso: string) => Math.round((Date.parse(iso) - Date.now()) / 60_000);

  it("only an admin: 401 signed out, 403 anyone else, 404 an unknown event; nothing released or shown", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    const member = await api.signUp({ email: "mia@example.com" });
    const releaseAll = (token?: string, eventId = event.eventId) => release(token, eventId, { release: true, stopMinutes: 60 });
    for (const ask of [releaseAll, state]) {
      expect((await ask()).status).toBe(401);
      expect((await ask(member.token)).status).toBe(403);
      expect((await ask(organiser.token)).status).toBe(403);
      expect((await ask(admin.token, crypto.randomUUID())).status).toBe(404);
      expect((await ask(admin.token, "not-an-event")).status).toBe(404);
    }
    expect(await held()).toEqual({ ga: 4 });
    expect((await state(admin.token)).body).toEqual({ orders: 1, people: 4, stoppedUntil: null });
  });

  it("releases every hold and stops new ones for an hour: the orders stay pending, whoever pays first gets the tickets; audited", async () => {
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }, { ticketTypeId: "big", quantity: 2 }]);
    const lapsed = await pendingOrder([{ ticketTypeId: "hall", quantity: 1 }]);
    await lapseTicketHolds(api, { orderId: lapsed });
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).status).toBe(409);

    const res = await release(admin.token, event.eventId, { reason: "On sale checked", release: true, stopMinutes: 60 });
    expect([res.status, res.body]).toEqual([200, { orders: 2, people: 6, stoppedUntil: expect.any(String) }]);
    expect(minutesUntil(res.body.stoppedUntil)).toBe(60);
    expect(await api.db.query(`select count(*)::int as n from private.ticket_holds`)).toEqual([{ n: 0 }]);
    for (const id of [first, second, lapsed]) expect((await orderRow(id)).status).toBe("pending");
    expect((await payment(first)).body).toMatchObject({ status: "open", ticketsHeld: false });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();

    // Nobody can take them out of reach again: a new checkout goes through, holding nothing.
    const newcomer = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(await holdRows(newcomer)).toEqual([]);
    expect((await state(admin.token)).body).toMatchObject({ orders: 0, people: 0, stoppedUntil: res.body.stoppedUntil });
    expect((await pay(newcomer)).status).toBe(200);
    expect((await orderRow(newcomer)).status).toBe("paid");
    expect((await pay(first)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(first)).status);
    expect((await pay(second)).status).toBe(200);
    expect((await orderRow(second)).status).toBe("paid");

    // The audit entry: who, why and how much; not part of the event's history.
    const log = await api.db.query<{ actor_id: string; reason: string; details: Record<string, unknown> }>(
      `select actor_id, reason, details from public.event_moderation_log where event_id = $1 and action = 'holds_released'`,
      [event.eventId],
    );
    expect(log).toEqual([
      { actor_id: admin.userId, reason: "On sale checked", details: { orders: 2, people: 6, stoppedUntil: expect.any(String) } },
    ]);
    const record = await findEventById(api.db, event.eventId);
    expect(record!.moderationLog.map((entry) => entry.action)).not.toContain("holds_released");

    // The hour ends by itself.
    await api.db.query(`update private.ticket_hold_stops set stopped_until = now() - interval '1 second'`);
    expect((await state(admin.token)).body.stoppedUntil).toBeNull();
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]))).toHaveLength(1);
  });

  it("only stopping spares the buyers paying now; an admin can start holds again early; another event isn't touched", async () => {
    const paying = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const res = await release(admin.token, event.eventId, { reason: "Looking into it", release: false, stopMinutes: 180 });
    expect([res.body.orders, res.body.people, minutesUntil(res.body.stoppedUntil)]).toEqual([0, 0, 180]);
    expect(await held()).toEqual({ ga: 2 });
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]))).toEqual([]);
    expect((await pay(paying)).status).toBe(200);
    expect((await orderRow(paying)).status).toBe("paid");

    const other = await publishedEvent(api, organiser, admin, { title: "Other", ticketTypes: TICKETS });
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], { eventId: other.eventId }))).toHaveLength(1);

    const back = await release(admin.token, event.eventId, { reason: "All fine", release: false, stopMinutes: 0 });
    expect([back.status, back.body]).toEqual([200, { orders: 0, people: 0, stoppedUntil: null }]);
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "big", quantity: 1 }]))).toHaveLength(1);
  });

  it("a stop covers the general admission tickets beside seats, not the seats", async () => {
    const made = await seatedEvent(api, organiser, admin);
    expect((await release(admin.token, made.event.eventId, { reason: "On sale checked", release: true, stopMinutes: 60 })).status).toBe(200);
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], {
      eventId: made.event.eventId,
      body: { seats: { mapVersion: made.map.version, seatIds: ["A1"] } },
    });
    expect((await seatStates(api, made.event.eventId)).A1).toBe(`held:${orderId}`);
    expect(await holdRows(orderId)).toEqual([]);
    expect((await payment(orderId)).body.ticketsHeld).toBe(false);
  });

  it.each([
    ["release", { release: "yes", stopMinutes: 60 }],
    ["release", { release: null, stopMinutes: 60 }],
    ["release", { reason: "On sale checked", stopMinutes: 60 }],
    ["stopMinutes", { release: true }],
    ["stopMinutes", { release: true, stopMinutes: null }],
    ["stopMinutes", { release: true, stopMinutes: "60" }],
    ["stopMinutes", { release: true, stopMinutes: -1 }],
    ["stopMinutes", { release: true, stopMinutes: 1441 }],
    ["stopMinutes", { release: true, stopMinutes: 1.5 }],
    ["reason", { release: true, stopMinutes: 60, reason: "x".repeat(501) }],
  ])("a bad %s is a 400 and changes nothing", async (field, body) => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const res = await release(admin.token, event.eventId, body);
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toHaveProperty(field);
    expect(await held()).toEqual({ ga: 1 });
  });

  it("an empty or broken request releases nothing: 400, holds still on, nothing logged", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    for (const body of ["", "{", "null", "[]", '"release"']) {
      const res = await api.send(
        adminReleaseTicketHolds,
        new Request("http://localhost/api", {
          method: "POST",
          headers: { authorization: `Bearer ${admin.token}`, "content-type": "application/json" },
          body,
        }),
        { eventId: event.eventId },
      );
      expect([res.status, Object.keys(res.body.fieldErrors ?? {})], body).toEqual([400, ["release", "stopMinutes"]]);
    }
    expect(await held()).toEqual({ ga: 1 });
    expect((await state(admin.token)).body.stoppedUntil).toBeNull();
    expect(await api.db.query(`select 1 from public.event_moderation_log where action = 'holds_released'`)).toEqual([]);
  });

  it("nothing held: 200 with 0 and 0, still logged", async () => {
    const res = await release(admin.token, event.eventId, { release: true, stopMinutes: 60 });
    expect([res.status, res.body.orders, res.body.people]).toEqual([200, 0, 0]);
    expect(
      await api.db.query(`select count(*)::int as n from public.event_moderation_log where event_id = $1 and action = 'holds_released'`, [
        event.eventId,
      ]),
    ).toEqual([{ n: 1 }]);
  });
});

describe("an admin cuts the tickets below what's sold and held", () => {
  const edit = async (quantityAvailable: number) => {
    const current = await findEventById(api.db, event.eventId);
    return api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      method: "PATCH",
      body: {
        ...eventInput({ ticketTypes: TICKETS.map((t) => (t.id === "ga" ? { ...t, quantityAvailable } : t)) }),
        ticketingMode: "sheltuh",
        expectedUpdatedAt: current!.updatedAt,
      },
    });
  };

  it("saved, and the answer says which ticket type and by how much; nothing said when there's room", async () => {
    const paid = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect((await pay(paid)).status).toBe(200);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const roomy = await edit(3);
    expect(roomy.status, JSON.stringify(roomy.body)).toBe(200);
    expect(roomy.body).not.toHaveProperty("belowHeld");
    const cut = await edit(2);
    expect([cut.status, cut.body.belowHeld]).toEqual([
      200,
      [{ ticketTypeId: "ga", name: "GA", quantityAvailable: 2, sold: 1, held: 2 }],
    ]);
    // Only about what this edit cut.
    expect((await edit(2)).body).not.toHaveProperty("belowHeld");
  });
});

describe("retention", () => {
  it("the purge deletes holds that lapsed more than a day ago, and nothing newer", async () => {
    const old = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const recent = await pendingOrder([{ ticketTypeId: "big", quantity: 1 }]);
    const live = await pendingOrder([{ ticketTypeId: "hall", quantity: 1 }]);
    await api.db.query(`update private.ticket_holds set expires_at = now() - interval '25 hours' where order_id = $1`, [old]);
    await api.db.query(`update private.ticket_holds set expires_at = now() - interval '23 hours' where order_id = $1`, [recent]);
    const [purged] = await api.db.query<{ ticket_holds_deleted: number }>(`select * from private.purge_operational_data()`);
    expect(purged.ticket_holds_deleted).toBe(1);
    expect(await holdRows(old)).toEqual([]);
    expect(await holdRows(recent)).toHaveLength(1);
    expect(await holdRows(live)).toHaveLength(1);
    // Its order is untouched (still pending: it can still pay).
    expect((await orderRow(old)).status).toBe("pending");
  });
});

/** The app's checkout is a verified member's own (requireAppBuyer): their token, and their email as the buyer's. */
async function appBuyer(email = "fan@example.com") {
  return {
    token: (await api.signUp({ email })).token,
    body: { paymentUi: "payment_sheet", buyerEmail: email, buyerName: "Zoë Smith" },
  };
}

describe("the app's payment sheet (a payment intent)", () => {
  it("holds as the web does; Back releases them", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }], await appBuyer());
    expect((await orderRow(orderId)).session).toMatch(/^pi_/);
    expect(await held()).toEqual({ ga: 4 });
    const refused = await checkout([{ ticketTypeId: "ga", quantity: 1 }], await appBuyer("other@example.com"));
    expect([refused.status, refused.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(api.stripe.paymentIntents.create).toHaveBeenCalledTimes(1);

    expect((await cancel(orderId)).body.status).toBe("released");
    expect(await held()).toEqual({});
  });

  it("an account's new app checkout closes its open one and releases that one's holds", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    const buyer = await appBuyer();
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], buyer);
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], buyer);
    expect((await orderRow(first)).status).toBe("failed");
    expect(await holdRows(first)).toEqual([]);
    expect((await orderRow(second)).status).toBe("pending");
    expect(await held()).toEqual({ ga: 1 });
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
    for (let i = 0; i < 2; i++) await pendingOrder([{ ticketTypeId: "ga", quantity: 5 }], { eventId: seated.eventId });
    const res = await checkout([{ ticketTypeId: "ga", quantity: 1 }], { eventId: seated.eventId, body: seatedBody(["A2"]) });
    expect([res.status, res.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect((await seatStates(api, seated.eventId)).A2).toBe("free");
    expect(await held(seated.eventId)).toEqual({ ga: 10 });
  });

  it("past one client's limit: the seats are held, the other tickets aren't, and the page can tell", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const ip = "203.0.113.86";
    await pendingOrder([{ ticketTypeId: "ga", quantity: 7 }], { ip, eventId: seated.eventId });
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { ip, eventId: seated.eventId, body: seatedBody(["A1"]) });
    expect((await seatStates(api, seated.eventId)).A1).toBe(`held:${orderId}`);
    expect(await holdRows(orderId)).toEqual([]);
    expect((await payment(orderId)).body).toMatchObject({ seated: true, ticketsHeld: false });
    expect(info.mock.calls.map((call) => String(call[0]))).toContain(`Checkout made without a ticket hold: event ${seated.eventId}, 2 people.`);
    expect((await pay(orderId)).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 3 });
  });

  it("paid with a late webhook: the sweeper keeps the seats and the tickets past 20 minutes", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], { eventId: seated.eventId, body: seatedBody(["A1"]) });
    await age(orderId, CHECKOUT_PAY_MINUTES + 3);
    api.stripe.checkout.sessions.expire.mockRejectedValue(new Error("Only open sessions can be expired"));
    api.stripe.checkout.sessions.retrieve.mockResolvedValue({ status: "complete", payment_status: "paid" } as never);
    expect((await runCheckoutExpiry(api.deps)).complete).toBe(1);
    const [seat] = await api.db.query<{ minutes_left: number }>(
      `select extract(epoch from hold_expires_at - now())::float8 / 60 as minutes_left from public.event_seats where event_id = $1 and id = 'A1'`,
      [seated.eventId],
    );
    expect(seat.minutes_left).toBeGreaterThan(100);
    expect((await holdRows(orderId))[0].minutes_left).toBeGreaterThan(100);
    expect((await pay(orderId)).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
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
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], await appBuyer());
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

describe("a retry of the same checkout (the same Idempotency-Key)", () => {
  const KEY = "3f0d7a52-3b1c-4e8f-9a2d-1c5b7e9f0a11";
  const ip = "203.0.113.60";

  it("replays the same answer, held tickets included, while they're still held", async () => {
    const first = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key: KEY });
    expect([first.status, first.body.ticketsHeld]).toEqual([201, true]);
    // Its own order has every ticket left: still its replay, not "in other people's baskets".
    const again = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key: KEY });
    expect([again.status, again.body]).toEqual([200, first.body]);
    expect(await held()).toEqual({ ga: 4 });

    await lapseTicketHolds(api, { orderId: first.body.orderId });
    const lapsed = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key: KEY });
    expect([lapsed.status, lapsed.body.orderId, lapsed.body.ticketsHeld]).toEqual([200, first.body.orderId, undefined]);
  });

  it("after Stripe didn't answer: the kept order's tickets are still held, and the answer says so", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timeout" }));
    expect((await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key: KEY })).status).toBe(503);
    const again = await checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key: KEY });
    expect([again.status, again.body.ticketsHeld]).toEqual([201, true]);
    expect(await held()).toEqual({ ga: 4 });
  });

  it("a double click for the last tickets: one order; the other waits for it or is its replay, never told someone else has them", async () => {
    const both = await Promise.all([0, 1].map(() => checkout([{ ticketTypeId: "ga", quantity: 4 }], { ip, key: KEY })));
    for (const res of both) {
      if (res.status === 409) expect(res.body.code).toBe("checkout_in_progress");
      else expect([200, 201]).toContain(res.status);
    }
    expect(both.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await api.db.query(`select count(*)::int as n from public.orders`)).toEqual([{ n: 1 }]);
    expect(await held()).toEqual({ ga: 4 });
  });
});

describe("promo codes", () => {
  async function promoCode(body: Record<string, unknown>) {
    const res = await api.call(createPromoCode, { token: organiser.token, params: { eventId: event.eventId }, body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  /** The orders a code's limit counts. */
  async function uses() {
    const [row] = await api.db.query<{ n: number }>(
      `select coalesce(sum(private.promo_code_uses(c.id, null)), 0)::int as n from private.event_promo_codes c`,
    );
    return row.n;
  }
  const withCode = (code: string, quantity = 1, ticketTypeId = "ga") =>
    checkout([{ ticketTypeId, quantity }], { body: { promoCode: code, buyerEmail: "fan@example.com" } });

  it("the discount, the use and the hold come together and end together: Back gives back both", async () => {
    await promoCode({ code: "EARLY50", percentOff: 50, maxUses: 1 });
    const first = await withCode("EARLY50", 2);
    expect([first.status, first.body.ticketsHeld]).toEqual([201, true]);
    expect([await uses(), await held()]).toEqual([1, { ga: 2 }]);
    // The last use is taken, though two tickets are left.
    expect((await withCode("EARLY50")).status).toBe(409);
    expect([await uses(), await held()]).toEqual([1, { ga: 2 }]);

    expect((await cancel(first.body.orderId)).body.status).toBe("released");
    expect([await uses(), await held()]).toEqual([0, {}]);

    // The next buyer gets both, pays the discounted price, and it's still one use.
    const next = await withCode("EARLY50", 2);
    expect(next.status).toBe(201);
    expect((await pay(next.body.orderId)).status).toBe(200);
    expect(await orderRow(next.body.orderId)).toMatchObject({ status: "paid", tickets: 2 });
    expect([await uses(), await held(), (await sold()).ga]).toEqual([1, {}, 2]);
    const [order] = await api.db.query<{ subtotal: number }>(`select subtotal_cents as subtotal from public.orders where id = $1`, [next.body.orderId]);
    expect(order.subtotal).toBe(3000);
  });

  it("a checkout refused for its tickets keeps no use of the code, in the database too", async () => {
    await promoCode({ code: "EARLY50", percentOff: 50, maxUses: 5 });
    await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    const refused = await withCode("EARLY50");
    expect([refused.status, refused.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(await uses()).toBe(0);

    // Past the API's early check: the order, which is the use, is undone with the refusal.
    const [code] = await api.db.query<{ id: string }>(`select id from private.event_promo_codes`);
    const line = {
      ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 1500, feePolicy: "buyer-pays", quantity: 1,
      promo: { codeId: code.id, code: "EARLY50", fullPriceCents: 3000 },
    };
    const [made] = await api.db.query<{ result: string }>(
      `select result from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 1500, 140, 1640, 140, 'fan@example.com',
                                                  null, 0, null, '20 minutes'::interval, null, null)`,
      [`ord_${"8".repeat(32)}`, event.eventId, event.organiserId, JSON.stringify([line])],
    );
    expect(made.result).toBe("held_by_others");
    expect(await uses()).toBe(0);
  });

  it("a checkout that runs out of time gives back its hold and its use; a hold that lapses alone changes neither price nor count", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await promoCode({ code: "EARLY50", percentOff: 50, maxUses: 1 });
    const { body } = await withCode("EARLY50", 2);
    await lapseTicketHolds(api, { orderId: body.orderId });
    expect([await uses(), await held()]).toEqual([1, {}]);
    expect((await withCode("EARLY50")).status).toBe(409);

    await api.db.query(`update public.orders set created_at = now() - make_interval(mins => $2) where id = $1`, [body.orderId, CHECKOUT_PAY_MINUTES + 10]);
    await runCheckoutExpiry(api.deps);
    expect((await orderRow(body.orderId)).status).toBe("failed");
    expect(await uses()).toBe(0);
    expect((await withCode("EARLY50", 4)).status).toBe(201);
    expect([await uses(), await held()]).toEqual([1, { ga: 4 }]);
  });

  it("a 100% code's emailed link while the tickets are held: nothing booked, no use taken; the same link works once they're back", async () => {
    await promoCode({ code: "ONTHEHOUSE", percentOff: 100, maxUses: 1 });
    const booked = await withCode("ONTHEHOUSE", 2);
    expect(booked.status, JSON.stringify(booked.body)).toBe(202);
    await api.runDeferred();
    const token = api.sendEmail.mock.calls.at(-1)![0].text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/)![1];
    const buyer = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);

    const early = await api.call(confirmFreeOrder, { body: { token } });
    expect([early.status, early.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect([await uses(), (await sold()).ga]).toEqual([0, 0]);

    expect((await cancel(buyer)).body.status).toBe("released");
    const res = await api.call(confirmFreeOrder, { body: { token } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect([await uses(), (await sold()).ga]).toEqual([1, 2]);
  });
});

describe("orders the previous app version makes on this database (the SQL run before the app deploys)", () => {
  const LINE = [{ ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 3000, feePolicy: "buyer-pays", quantity: 2 }];
  /** A checkout's order exactly as the previous version inserts it. */
  async function previousAppsOrder(digit: string) {
    const orderId = `ord_${digit.repeat(32)}`;
    await api.db.query(
      `insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents,
         buyer_fee_cents, total_cents, application_fee_cents, buyer_email, tracking_code, support_cents, buyer_name)
       values ($1, $2, $3, $4, $5::text::jsonb, 6000, 460, 6460, 460, null, null, 0, null)`,
      [orderId, event.eventId, event.organiserId, event.title, JSON.stringify(LINE)],
    );
    await api.db.query(`update public.orders set stripe_checkout_session_id = $2 where id = $1`, [orderId, `cs_previous_${digit}`]);
    return orderId;
  }

  it("hold nothing, and are paid, or refunded once the tickets are gone, as before", async () => {
    const [a, b, c] = [await previousAppsOrder("a"), await previousAppsOrder("b"), await previousAppsOrder("c")];
    expect(await held()).toEqual({});
    expect((await publicTier("ga")).remaining).toBe(4);
    for (const orderId of [a, b, c]) expect((await pay(orderId)).status).toBe(200);
    expect([(await orderRow(a)).status, (await orderRow(b)).status]).toEqual(["paid", "paid"]);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(c)).status);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
  });

  it("can't take tickets the new version's checkouts hold while both run: refunded, and the holder gets theirs", async () => {
    const previous = await previousAppsOrder("a");
    const holder = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);
    expect((await payment(previous)).body).toMatchObject({ status: "sold_out" });
    expect((await pay(previous)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(previous)).status);
    expect((await pay(holder)).status).toBe(200);
    expect((await orderRow(holder)).status).toBe("paid");
  });
});

describe("group tickets", () => {
  it("are held by the people they let in, and refused in groups when too few people's places are free", async () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    const group = await publishedEvent(api, organiser, admin, {
      ticketTypes: [{ id: "crew", name: "Crew of 4", priceCents: 8000, feePolicy: "buyer-pays", quantityAvailable: 8, admits: 4 }],
    });
    const orderId = await pendingOrder([{ ticketTypeId: "crew", quantity: 1 }], { eventId: group.eventId });
    expect(await held(group.eventId)).toEqual({ crew: 4 });
    const two = await checkout([{ ticketTypeId: "crew", quantity: 2 }], { eventId: group.eventId });
    expect([two.status, two.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(two.body.error).toContain('Only 1 of "Crew of 4" left right now');
    expect((await pay(orderId)).status).toBe(200);
    expect(await sold(group.eventId)).toEqual({ crew: 4 });
  });

  // A group is held whole however few are left: one of 10 is more than the 8 people one address may otherwise hold.
  const crewOf10 = (quantityAvailable: number) =>
    publishedEvent(api, organiser, admin, {
      ticketTypes: [{ id: "crew", name: "Crew of 10", priceCents: 20000, feePolicy: "buyer-pays", quantityAvailable, admits: 10 }],
    });
  const crew = (eventId: string, ip?: string) => checkout([{ ticketTypeId: "crew", quantity: 1 }], { eventId, ...(ip ? { ip } : {}) });

  it("groups of 10, 10 places left: the first is held, the next told so, and nobody is charged then refunded", async () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    const { eventId } = await crewOf10(10);
    const first = await crew(eventId);
    expect([first.status, first.body.ticketsHeld]).toEqual([201, true]);
    expect(await held(eventId)).toEqual({ crew: 10 });
    const second = await crew(eventId);
    expect([second.status, second.body.code]).toEqual([409, TICKETS_HELD_CODE]);

    expect((await pay(first.body.orderId)).status).toBe(200);
    expect((await orderRow(first.body.orderId)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("groups of 10, 30 places left: three buyers are held and paid, the fourth refused before paying", async () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    const { eventId } = await crewOf10(30);
    const buyers = [await crew(eventId), await crew(eventId), await crew(eventId)];
    expect(buyers.map((r) => [r.status, r.body.ticketsHeld])).toEqual([[201, true], [201, true], [201, true]]);
    expect((await crew(eventId)).body.code).toBe(TICKETS_HELD_CODE);
    for (const { body } of buyers) expect((await pay(body.orderId)).status).toBe(200);
    for (const { body } of buyers) expect((await orderRow(body.orderId)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold(eventId)).toEqual({ crew: 30 });
  });

  // One order may be for 20 people (MAX_PEOPLE_PER_TYPE), so an order for several groups is held whole near the end too:
  // otherwise two of them could both be paid for when only one fits, and the later one refunded.
  it.each([
    { admits: 10, quantity: 2, left: 30 },
    { admits: 5, quantity: 2, left: 35 },
    { admits: 4, quantity: 3, left: 20 },
    { admits: 2, quantity: 5, left: 20 },
    { admits: 10, quantity: 2, left: 20 },
  ])("$quantity groups of $admits an order, $left places left: each is held while it fits, the next refused before paying", async ({ admits, quantity, left }) => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    const { eventId } = await publishedEvent(api, organiser, admin, {
      ticketTypes: [{ id: "crew", name: "Crew", priceCents: 20000, feePolicy: "buyer-pays", quantityAvailable: left, admits }],
    });
    const order = () => checkout([{ ticketTypeId: "crew", quantity }], { eventId });
    const fit = Math.floor(left / (admits * quantity));
    const buyers = [];
    for (let i = 0; i < fit; i++) buyers.push(await order());
    expect(buyers.map((r) => [r.status, r.body.ticketsHeld])).toEqual(buyers.map(() => [201, true]));
    const next = await order();
    expect([next.status, next.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    for (const { body } of buyers) expect((await pay(body.orderId)).status).toBe(200);
    for (const { body } of buyers) expect((await orderRow(body.orderId)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold(eventId)).toEqual({ crew: fit * admits * quantity });
  });

  // This was one group of 10 at a time and two in an hour, while the limit near the end was one group. It's now one
  // whole order, 20 people, so that an order for two groups is held: two groups at a time, and 40 people in an hour.
  it("one address holds 20 people's groups at a time near the end, and 40 in an hour", async () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    expect(GA_HOLD_LIMITS.client.groupPeople).toBe(20);
    const { eventId } = await crewOf10(30);
    const ip = "203.0.113.85";
    for (let round = 0; round < 2; round++) {
      const two = [await crew(eventId, ip), await crew(eventId, ip)];
      expect(two.map((r) => r.body.ticketsHeld)).toEqual([true, true]);
      // The last 10 stay on sale for everyone else.
      const third = await crew(eventId, ip);
      expect([third.status, third.body.ticketsHeld]).toEqual([201, undefined]);
      expect(await held(eventId)).toEqual({ crew: 20 });
      for (const { body } of [...two, third]) expect((await cancel(body.orderId)).body.status).toBe("released");
    }
    expect((await crew(eventId, ip)).body.ticketsHeld).toBeUndefined();
    expect(await held(eventId)).toEqual({});
  });

  it("an ordinary ticket type of the same event keeps its own limit: 8 people near the end", async () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    const { eventId } = await publishedEvent(api, organiser, admin, {
      ticketTypes: [
        { id: "crew", name: "Crew of 10", priceCents: 20000, feePolicy: "buyer-pays", quantityAvailable: 30, admits: 10 },
        { id: "solo", name: "Solo", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 30 },
      ],
    });
    const ip = "203.0.113.86";
    expect((await checkout([{ ticketTypeId: "solo", quantity: 9 }], { eventId, ip })).body.ticketsHeld).toBeUndefined();
    expect((await checkout([{ ticketTypeId: "solo", quantity: 8 }], { eventId, ip })).body.ticketsHeld).toBe(true);
    expect((await checkout([{ ticketTypeId: "crew", quantity: 2 }], { eventId, ip })).body.ticketsHeld).toBe(true);
    expect(await held(eventId)).toEqual({ crew: 20, solo: 8 });
  });
});

describe("the event changes while tickets are held", () => {
  it("fewer tickets than are held: whoever holds and pays first gets theirs; the other is refunded, never left without either", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.db.query(`update public.ticket_types set quantity_available = 3 where event_id = $1 and id = 'ga'`, [event.eventId]);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).status).toBe(409);

    expect((await pay(second)).status).toBe(200);
    expect((await pay(first)).status).toBe(200);
    expect((await orderRow(second)).status).toBe("paid");
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(first)).status);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect((await sold()).ga).toBe(2);
  });

  it("more tickets put on sale can be bought at once, beside the held ones", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    await api.db.query(`update public.ticket_types set quantity_available = 6 where event_id = $1 and id = 'ga'`, [event.eventId]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).body.code).toBe(TICKETS_HELD_CODE);
  });

  it("taken down while a buyer pays: refunded in full as before, its hold gone", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: event.eventId }, body: {} })).status).toBe(200);
    expect((await pay(orderId)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(orderId)).status);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(await holdRows(orderId)).toEqual([]);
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

  it.each([
    ["more uses than tickets", 40, 6],
    ["fewer uses than tickets", 3, 3],
  ])("half with a promo code, half without (%s): never past the stock or the code's limit; the rest go round again when holds end", async (_, maxUses, mostWithCode) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await api.call(createPromoCode, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { code: "RUSH", percentOff: 20, maxUses },
    });
    expect(res.status).toBe(201);
    await api.db.query(`update public.ticket_types set quantity_available = 6 where event_id = $1 and id = 'ga'`, [event.eventId]);
    const uses = async () =>
      (await api.db.query<{ n: number }>(`select private.promo_code_uses(id, null)::int as n from private.event_promo_codes`))[0].n;
    const wave = () =>
      Promise.all(
        Array.from({ length: 24 }, (_, i) => checkout([{ ticketTypeId: "ga", quantity: 1 }], i % 2 ? { body: { promoCode: "RUSH" } } : {})),
      );
    /** Only ever made, or refused with a 409: a deadlock or a lock timeout would be a 500. */
    const made = (results: Awaited<ReturnType<typeof wave>>) => {
      for (const r of results) if (r.status !== 201) expect(r.status, JSON.stringify(r.body)).toBe(409);
      return results.filter((r) => r.status === 201).map((r) => r.body.orderId as string);
    };

    const first = made(await wave());
    expect(first).toHaveLength(6);
    expect(await held()).toEqual({ ga: 6 });
    expect(await uses()).toBeLessThanOrEqual(mostWithCode);

    // Half pay while the other half leave and a new wave arrives.
    const [paid, , second] = await Promise.all([
      Promise.all(first.slice(0, 3).map((id) => pay(id))),
      Promise.all(first.slice(3).map((id) => cancel(id))),
      wave(),
    ]);
    expect(paid.map((r) => r.status)).toEqual([200, 200, 200]);
    const more = [...made(second), ...made(await wave())];
    expect(more).toHaveLength(3);
    expect(await held()).toEqual({ ga: 3 });
    expect((await Promise.all(more.map((id) => pay(id)))).map((r) => r.status)).toEqual([200, 200, 200]);

    expect((await sold()).ga).toBe(6);
    expect(await held()).toEqual({});
    expect(await uses()).toBeLessThanOrEqual(mostWithCode);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from public.orders where status = 'paid'`);
    expect(n).toBe(6);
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

  // Free bookings against paid holds: whichever locks the ticket type first wins, and the other sees it.
  const MIXED = JSON.stringify([
    { ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 3000, feePolicy: "buyer-pays", quantity: 1 },
    { ticketTypeId: "free", ticketTypeName: "Free list", unitPriceCents: 0, feePolicy: "buyer-pays", quantity: 4 },
  ]);
  const holdAllFree = (conn: postgres.Sql, orderId: string) =>
    conn.unsafe(
      `select result, ticket_type_id
         from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 3000, 230, 3230, 230, 'fan@example.com',
                                      null, 0, null, '20 minutes'::interval, null, null)`,
      [orderId, event.eventId, event.organiserId, MIXED],
    );
  const freeCodes = (n: number, prefix: string) =>
    JSON.stringify(
      Array.from({ length: n }, (_, i) => ({ ticketCode: `${prefix}${i}AA-AAAA`, ticketTypeId: "free", ticketTypeName: "Free list" })),
    );
  const placeFree = (conn: postgres.Sql, orderId: string, userId: string, quantity: number) =>
    conn.unsafe(
      `select private.place_free_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 'mia@example.com', null, $5, $6::text::jsonb,
              4, 10, '24 hours') as r`,
      [
        orderId,
        event.eventId,
        event.organiserId,
        JSON.stringify([{ ticketTypeId: "free", ticketTypeName: "Free list", unitPriceCents: 0, feePolicy: "buyer-pays", quantity }]),
        userId,
        freeCodes(quantity, "M"),
      ],
    );

  it("a member's free order racing a paid hold of the last tickets: it waits for the hold, then is sold out", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await holdAllFree(one, `ord_${"4".repeat(32)}`))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = placeFree(two, `ord_${"5".repeat(32)}`, member.userId, 1).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].r).toBe("sold_out");
    } finally {
      await one.end();
      await two.end();
    }
    expect(await sold()).toMatchObject({ free: 0 });
    expect(await held()).toEqual({ free: 4, ga: 1 });
    expect(await api.db.query(`select id from public.orders order by id`)).toEqual([{ id: `ord_${"4".repeat(32)}` }]);
  });

  it("a paid hold racing a member's free order for the last tickets: it waits for the sale, then is sold out", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await placeFree(one, `ord_${"5".repeat(32)}`, member.userId, 1))[0].r).toBe("paid");
      const blocked = await waitUntilBlocked(two);
      const pending = holdAllFree(two, `ord_${"4".repeat(32)}`).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0]).toMatchObject({ result: "sold_out", ticket_type_id: "free" });
    } finally {
      await one.end();
      await two.end();
    }
    expect(await sold()).toMatchObject({ free: 1 });
    expect(await held()).toEqual({});
  });

  it("a guest's link confirmed while a paid hold of the last tickets is being made: it waits, then is told they're held, its booking kept", async () => {
    const booked = await checkout([{ ticketTypeId: "free", quantity: 2 }], { body: { buyerEmail: "fan@example.com" } });
    expect(booked.status).toBe(202);
    const [{ hash }] = await api.db.query<{ hash: string }>(
      `select confirmation_token_hash as hash from public.orders where confirmation_token_hash is not null`,
    );
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await holdAllFree(one, `ord_${"4".repeat(32)}`))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = two.unsafe(`select * from private.confirm_free_order($1, $2::text::jsonb, 4)`, [hash, freeCodes(2, "G")]).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].result).toBe("tickets_held");
    } finally {
      await one.end();
      await two.end();
    }
    const [guest] = await api.db.query<{ status: string }>(
      `select status::text as status from public.orders where confirmation_token_hash = $1`,
      [hash],
    );
    expect(guest.status).toBe("pending");
    expect(await sold()).toMatchObject({ free: 0 });
    expect(await held()).toEqual({ free: 4, ga: 1 });
  });

  it("a rush of 40 buyers at once, 12 tries each: checkouts with and without a code, payments, Backs and lapsed holds; never oversold, over the code's limit or deadlocked", { timeout: 120_000 }, async () => {
    const STOCK = { ga: 40, big: 60 };
    const MAX_USES = 25;
    const made = await api.call(createPromoCode, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { code: "RUSH", percentOff: 20, maxUses: MAX_USES },
    });
    expect(made.status).toBe(201);
    const [{ id: codeId }] = await api.db.query<{ id: string }>(`select id from private.event_promo_codes`);
    for (const [id, stock] of Object.entries(STOCK)) {
      await api.db.query(`update public.ticket_types set quantity_available = $3 where event_id = $1 and id = $2`, [event.eventId, id, stock]);
    }
    const PRICE = { ga: 3000, big: 2000 };
    const order = async (conn: postgres.Sql, n: number, step: number) => {
      const id = `ord_${(n * 1000 + step).toString(16).padStart(32, "0")}`;
      const coded = (n + step) % 3 === 0;
      // Both ticket types, asked for in either order; 1 or 2 of each.
      const tiers = (n + step) % 2 ? (["ga", "big"] as const) : (["big", "ga"] as const);
      const lines = tiers.map((tier, i) => {
        const unitPriceCents = coded ? PRICE[tier] * 0.8 : PRICE[tier];
        return {
          ticketTypeId: tier, ticketTypeName: tier, unitPriceCents, feePolicy: "organiser-absorbs", quantity: 1 + ((n + step + i) % 2),
          ...(coded ? { promo: { codeId, code: "RUSH", fullPriceCents: PRICE[tier] } } : {}),
        };
      });
      const total = lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
      const [row] = await conn.unsafe(
        `select result from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, $5, 0, $5, 100, 'fan@example.com',
                                                    null, 0, null, '20 minutes'::interval, $6, $7::text::jsonb, '3 minutes'::interval)`,
        [
          id, event.eventId, event.organiserId, JSON.stringify(lines), total, n.toString(16).padStart(64, "0"),
          // Room for every try, so each is held or refused: this is about the holds themselves.
          JSON.stringify({ ...GA_HOLD_LIMITS.client, windowTimes: 100 }),
        ],
      );
      const codes = lines.flatMap((l) =>
        Array.from({ length: l.quantity }, (_, i) => ({
          ticketCode: `${id.slice(-8).toUpperCase()}-${l.ticketTypeId}${i}`, ticketTypeId: l.ticketTypeId, ticketTypeName: l.ticketTypeName,
        })),
      );
      return { id, result: row.result as string, codes: JSON.stringify(codes) };
    };

    const errors: string[] = [];
    let refunds = 0;
    let lateRefunds = 0;
    const conns = Array.from({ length: 40 }, () => postgres(serverUrl as string, { max: 1, onnotice: () => {} }));
    try {
      await Promise.all(
        conns.map(async (conn, n) => {
          for (let step = 0; step < 12; step++) {
            try {
              const { id, result, codes } = await order(conn, n, step);
              if (result !== "held") continue;
              // As the app does: the session is recorded, and the short hold gets its full length.
              await conn.unsafe(`update public.orders set stripe_checkout_session_id = $2 where id = $1`, [id, `cs_${id}`]);
              const fate = (n * 7 + step) % 5;
              if (fate <= 1) {
                // Back, or the pay deadline.
                await conn.unsafe(`update public.orders set status = 'failed' where id = $1 and status = 'pending'`, [id]);
                continue;
              }
              const lapsed = fate === 2;
              if (lapsed) await conn.unsafe(`update private.ticket_holds set expires_at = now() - interval '1 second' where order_id = $1`, [id]);
              const [paid] = await conn.unsafe(`select private.fulfil_order($1, 'fan@example.com', $2, $3::text::jsonb) as status`, [id, `pi_${id}`, codes]);
              if (paid.status !== "paid") {
                if (lapsed) lateRefunds++;
                else refunds++;
              }
            } catch (err) {
              // The code's last use has gone: a refusal the API words. Anything else (a deadlock, 40P01) isn't expected.
              const { code, constraint_name } = err as { code?: string; constraint_name?: string };
              if (code !== "23514" || !constraint_name?.startsWith("orders_promo_code")) errors.push(`${code} ${(err as Error).message}`);
            }
          }
        }),
      );
    } finally {
      await Promise.all(conns.map((conn) => conn.end()));
    }
    expect(errors).toEqual([]);
    // Whoever held their tickets when they paid got them.
    expect(refunds).toBe(0);
    const taken = await sold();
    const live = await held();
    for (const [id, stock] of Object.entries(STOCK)) expect(taken[id] + (live[id] ?? 0), id).toBeLessThanOrEqual(stock);
    // Sales and tickets agree, and every order is settled: paid, or its payment is one to refund, or it was left.
    const issued = await api.db.query<{ ticket_type_id: string; n: number }>(
      `select t.ticket_type_id, count(*)::int as n from public.tickets t join public.orders o on o.id = t.order_id
        where o.status = 'paid' group by 1`,
    );
    expect(Object.fromEntries(issued.map((r) => [r.ticket_type_id, r.n]))).toEqual({ ga: taken.ga, big: taken.big });
    const states = await api.db.query<{ status: string; n: number }>(`select status::text as status, count(*)::int as n from public.orders group by 1`);
    const byState = Object.fromEntries(states.map((r) => [r.status, r.n]));
    expect(Object.keys(byState).filter((s) => !["paid", "failed", "oversold_refund_required"].includes(s))).toEqual([]);
    expect(byState.oversold_refund_required ?? 0).toBe(lateRefunds);
    expect(live).toEqual({});
    const [{ uses }] = await api.db.query<{ uses: number }>(`select private.promo_code_uses($1::uuid, null)::int as uses`, [codeId]);
    expect(uses).toBeLessThanOrEqual(MAX_USES);
    // Nothing leaked: exactly what isn't sold can still be bought.
    const left = STOCK.big - taken.big;
    if (left > 0) await pendingOrder([{ ticketTypeId: "big", quantity: Math.min(left, 10) }]);
    expect((await publicTier("ga")).soldOut).toBe(taken.ga === STOCK.ga);
    expect((await publicTier("ga")).remaining).toBe(STOCK.ga - taken.ga <= 10 ? STOCK.ga - taken.ga : undefined);
  });

  it("one client's concurrent checkouts can't pass its limit together: all are sold to, 40 people's tickets are held", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ip = "203.0.113.99";
    const results = await Promise.all(
      Array.from({ length: 6 }, () => checkout([{ ticketTypeId: "big", quantity: 10 }], { ip })),
    );
    expect(results.map((r) => r.status)).toEqual(Array.from({ length: 6 }, () => 201));
    expect(await held()).toEqual({ big: 40 });
    expect(results.filter((r) => r.body.ticketsHeld === true)).toHaveLength(4);
  });

  it("a hold given its full length while another checkout wants the lapsing tickets: one of them has them, never both", async () => {
    const orderId = `ord_${"4".repeat(32)}`;
    await api.db.query(
      `select private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 12000, 920, 12920, 920, 'fan@example.com',
                                      null, 0, null, '20 minutes'::interval, null, null, '1 second'::interval)`,
      [orderId, event.eventId, event.organiserId, LINE(4)],
    );
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      // Began before the hold lapsed, so its clock still says it's live.
      await one.unsafe("begin");
      await one.unsafe("select now()");
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await two.unsafe("begin");
      expect((await createGaOrder(two, `ord_${"5".repeat(32)}`, 1))[0].result).toBe("held");
      const extending = one.unsafe(`update public.orders set stripe_checkout_session_id = 'cs_race' where id = $1`, [orderId]).execute();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await two.unsafe("commit");
      await extending;
      await one.unsafe("commit");
    } finally {
      await one.end();
      await two.end();
    }
    expect(await held()).toEqual({ ga: 1 });
  });

  it.each([
    ["the buyer's session is recorded", `update public.orders set stripe_checkout_session_id = 'cs_edit' where id = $1`],
    ["the sweeper keeps a paid order's tickets", `select private.extend_order_hold($1, now() + interval '2 hours', true)`],
  ])("the tickets are edited while %s: one waits for the other, neither is a deadlock", async (_, extend) => {
    // Both ticket types, in the edit's order and the hold's: not the same.
    const orderId = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "hall", quantity: 1 },
    ]);
    await api.db.query(`alter table public.orders disable trigger orders_extend_ticket_holds`);
    await api.db.query(`update public.orders set stripe_checkout_session_id = null where id = $1`, [orderId]);
    await api.db.query(`alter table public.orders enable trigger orders_extend_ticket_holds`);
    await api.db.query(`update private.ticket_holds set expires_at = now() + interval '3 minutes', extends_to = now() + interval '20 minutes'`);
    const editor = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const buyer = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      const blocked = await waitUntilBlocked(buyer);
      await editor.unsafe("begin");
      // As every edit does: the event, then its ticket types in no fixed order.
      await editor.unsafe(`select 1 from public.events where id = $1 for no key update`, [event.eventId]);
      await editor.unsafe(`update public.ticket_types set quantity_available = 100 where event_id = $1 and id = 'hall'`, [event.eventId]);
      const extending = buyer.unsafe(extend, [orderId]).execute().then(() => "extended", (err: { code: string }) => err.code);
      await blocked();
      const edited = await editor
        .unsafe(`update public.ticket_types set quantity_available = 5 where event_id = $1 and id = 'ga'`, [event.eventId])
        .then(() => "edited", (err: { code: string }) => err.code);
      if (edited === "edited") await editor.unsafe("commit");
      else await editor.unsafe("rollback");
      expect([edited, await extending]).toEqual(["edited", "extended"]);
    } finally {
      await editor.end();
      await buyer.end();
    }
    const rows = await holdRows(orderId);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.minutes_left).toBeGreaterThan(19);
  });

  it("an admin's stop waits for a checkout being made, releases it, and the next one holds nothing", async () => {
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      const orderId = `ord_${"6".repeat(32)}`;
      expect((await createGaOrder(one, orderId, 2))[0].result).toBe("held");
      const stopping = api.call(adminReleaseTicketHolds, {
        token: admin.token, params: { eventId: event.eventId }, method: "POST", body: { reason: "On sale checked", release: true, stopMinutes: 60 },
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      await one.unsafe("commit");
      expect((await stopping).body).toMatchObject({ orders: 1, people: 2 });
    } finally {
      await one.end();
    }
    expect(await held()).toEqual({});
    expect(await holdRows(await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]))).toEqual([]);
  });
});
