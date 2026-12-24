import postgres from "postgres";
import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import { adminReleaseTicketHolds, adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { runCheckoutExpiry, TICKET_HOLDS_WATCH } from "@/lib/server/handlers/checkout-expiry";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import {
  cancelPendingOrder,
  createCheckout,
  GA_HOLD_LIMITS,
  getOrderPayment,
  SEAT_HOLD_LIMITS,
  stripeWebhook,
  TICKETS_HELD_CODE,
} from "@/lib/server/handlers/orders";
import { findEventById } from "@/lib/server/handlers/event-queries";
import { createPromoCode } from "@/lib/server/handlers/promo-codes";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, lapseTicketHolds, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// General admission holds (docs/architecture.md, "General admission holds";
// supabase/migrations/20261230000000_ga_ticket_holds.sql): a paid checkout
// holds its general admission tickets from the moment its order is made, for
// 20 minutes or until the order leaves pending. Nobody else can be sold held
// tickets, so a sell-out refuses checkouts up front instead of charging and
// refunding the late payers. The refund stays the backstop for a payment
// that arrives after its hold lapsed, and for an order made unheld (more
// than 40 people). Anti-hoarding: 40 people per client per event, the first
// order included; many addresses holding a ticket type are reported ("OPS:
// ticket holds high") and an admin can release the holds.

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

  it("the cap counts a client's first order too: one over it alone is made unheld, never held", async () => {
    const clientKey = "c".repeat(64);
    const hold = (orderId: string, quantity: number) =>
      api.db.query<{ result: string; hold_expires_at: string | null }>(
        `select result, hold_expires_at
           from private.create_ga_order($1, $2, $3, 'Neon Static', $4::text::jsonb, 20000, 1500, 21500, 1500, 'fan@example.com',
                                        null, 0, null, '20 minutes'::interval, $5, 5)`,
        [
          orderId,
          event.eventId,
          event.organiserId,
          JSON.stringify([{ ticketTypeId: "big", ticketTypeName: "Big room", unitPriceCents: 2000, feePolicy: "buyer-pays", quantity }]),
          clientKey,
        ],
      );
    // A cap of 5 people: a first order of 10 is made but holds nothing; one of 5 is held; one more is refused
    // and rolled back (no order row).
    expect((await hold(`ord_${"a".repeat(32)}`, 10))[0]).toEqual({ result: "unheld", hold_expires_at: null });
    expect((await hold(`ord_${"b".repeat(32)}`, 5))[0].result).toBe("held");
    expect((await hold(`ord_${"d".repeat(32)}`, 1))[0].result).toBe("client_cap");
    expect(await api.db.query(`select id from public.orders order by id`)).toEqual([
      { id: `ord_${"a".repeat(32)}` },
      { id: `ord_${"b".repeat(32)}` },
    ]);
    expect(await held()).toEqual({ big: 5 });
  });

  it(`one order of more than ${GA_HOLD_LIMITS.perClientPeople} people is made unheld, with or without a client address`, async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ip = "203.0.113.78";
    const lines = [
      { ticketTypeId: "big", quantity: 20 },
      { ticketTypeId: "hall", quantity: 20 },
      { ticketTypeId: "yard", quantity: 1 },
    ];
    const large = await pendingOrder(lines, { ip });
    expect(await holdRows(large)).toEqual([]);
    // The payment page doesn't say they're held.
    expect((await payment(large)).body).toMatchObject({ status: "open", ticketsHeld: false });
    const keyless = await pendingOrder(lines, { ip: null });
    expect(await holdRows(keyless)).toEqual([]);
    expect(await held()).toEqual({});

    // The same address can still hold up to the cap with its first held order: the unheld one counts for nothing.
    const forty = await pendingOrder(lines.slice(0, 2), { ip });
    expect(await held()).toEqual({ big: 20, hall: 20 });
    expect((await payment(forty)).body.ticketsHeld).toBe(true);
    const over = await checkout([{ ticketTypeId: "yard", quantity: 1 }], { ip });
    expect([over.status, over.body.code]).toEqual([429, "client_rate_limited"]);

    // An unheld order is fulfilled first-to-pay while its tickets are there.
    expect((await pay(large)).status).toBe(200);
    expect((await orderRow(large)).status).toBe("paid");
    expect(await sold()).toMatchObject({ big: 20, hall: 20, yard: 1 });
  });

  it("no cap per ticket type: checkouts from many addresses can hold all of it (the ops signal and the admin release cover that)", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const last = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect((await holdRows(last)).map((r) => r.people)).toEqual([1]);
    expect(await held()).toMatchObject({ ga: 4 });
  });
});

describe("what's left isn't given away exactly while the unsold stock is large", () => {
  it("public remaining and the tickets_held 409: a count only at 10 or fewer unsold; 0 when all of a large stock is held", async () => {
    // 24 unsold: 12 held, then 10 sold (held, then paid).
    await api.db.query(`update public.ticket_types set quantity_available = 24 where event_id = $1 and id = 'big'`, [event.eventId]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 12 }]);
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

describe("hoarding from many addresses: the ops signal", () => {
  const warned = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith("OPS: ticket holds high"));
  const backdate = (minutes: number) =>
    api.db.query(`update private.ticket_hold_watch set high_since = now() - make_interval(mins => $1) where event_id = $2`, [
      minutes,
      event.eventId,
    ]);

  it(`warns once when over ${TICKET_HOLDS_WATCH.share * 100}% of what's unsold stays held for ${TICKET_HOLDS_WATCH.for}, at most once an hour`, async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const orders = [
      await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { body: { buyerEmail: "fan@example.com" } }),
      await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]),
    ];
    // High (3 of 4), but only just seen: recorded, not reported.
    expect((await runCheckoutExpiry(api.deps)).holdsHigh).toBe(0);
    expect(await api.db.query(`select event_id from private.ticket_hold_watch`)).toEqual([{ event_id: event.eventId }]);
    await backdate(9);
    expect((await runCheckoutExpiry(api.deps)).holdsHigh).toBe(0);

    await backdate(11);
    expect((await runCheckoutExpiry(api.deps)).holdsHigh).toBe(1);
    const lines = warned(warn);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`OPS: ticket holds high: event ${event.eventId}, ticket type "ga": 3 of 4 unsold held in checkouts by 2 client(s)`);
    // Counts and ids only: no order, email or client key.
    for (const id of orders) expect(lines[0]).not.toContain(id);
    expect(lines[0]).not.toContain("fan@example.com");
    expect(lines[0]).not.toMatch(/[0-9a-f]{64}/);

    // Still high: not again within the hour.
    expect((await runCheckoutExpiry(api.deps)).holdsHigh).toBe(0);
    expect(warned(warn)).toHaveLength(1);
    await api.db.query(`update private.ticket_hold_watch set alerted_at = now() - interval '61 minutes'`);
    expect((await runCheckoutExpiry(api.deps)).holdsHigh).toBe(1);

    // No longer high (one checkout ended): the run is over; the next high spell starts again from 0.
    expect((await cancel(orders[0])).body.status).toBe("released");
    expect((await runCheckoutExpiry(api.deps)).holdsHigh).toBe(0);
    expect(await api.db.query(`select event_id from private.ticket_hold_watch`)).toEqual([]);
  });

  it("half or less held isn't high", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 20 }]);
    await runCheckoutExpiry(api.deps);
    expect(await api.db.query(`select event_id from private.ticket_hold_watch`)).toEqual([]);
  });
});

describe("hoarding from many addresses: an admin releases the holds", () => {
  const release = (token?: string, eventId = event.eventId, body?: Record<string, unknown>) =>
    api.call(adminReleaseTicketHolds, { token, params: { eventId }, method: "POST", body });

  it("only an admin: 401 signed out, 403 anyone else, 404 an unknown event; nothing released", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    const member = await api.signUp({ email: "mia@example.com" });
    expect((await release()).status).toBe(401);
    expect((await release(member.token)).status).toBe(403);
    expect((await release(organiser.token)).status).toBe(403);
    expect((await release(admin.token, crypto.randomUUID())).status).toBe(404);
    expect((await release(admin.token, "not-an-event")).status).toBe(404);
    expect(await held()).toEqual({ ga: 4 });
  });

  it("releases every hold of the event: the orders stay pending and compete first to pay; audited", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 3 }]);
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }, { ticketTypeId: "big", quantity: 2 }]);
    const lapsed = await pendingOrder([{ ticketTypeId: "hall", quantity: 1 }]);
    await lapseTicketHolds(api, { orderId: lapsed });
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).status).toBe(409);

    const res = await release(admin.token, event.eventId, { reason: "Held from many addresses" });
    expect([res.status, res.body]).toEqual([200, { orders: 2, people: 6 }]);
    expect(await api.db.query(`select count(*)::int as n from private.ticket_holds`)).toEqual([{ n: 0 }]);
    for (const id of [first, second, lapsed]) expect((await orderRow(id)).status).toBe("pending");
    expect((await payment(first)).body).toMatchObject({ status: "open", ticketsHeld: false });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();

    // Back on sale: a new checkout holds them; the released order now needs the room to be free to pay.
    const newcomer = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await pay(newcomer)).status).toBe(200);
    expect((await orderRow(newcomer)).status).toBe("paid");
    expect((await pay(first)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(first)).status);
    expect((await pay(second)).status).toBe(200);
    expect((await orderRow(second)).status).toBe("paid");

    // The audit entry: who, why and how much; not part of the event's history.
    const log = await api.db.query<{ action: string; actor_id: string; reason: string; details: unknown }>(
      `select action::text as action, actor_id, reason, details from public.event_moderation_log
        where event_id = $1 and action = 'holds_released'`,
      [event.eventId],
    );
    expect(log).toEqual([{ action: "holds_released", actor_id: admin.userId, reason: "Held from many addresses", details: { orders: 2, people: 6 } }]);
    const record = await findEventById(api.db, event.eventId);
    expect(record!.moderationLog.map((entry) => entry.action)).not.toContain("holds_released");
  });

  it("nothing held: 200 with 0 and 0, still logged", async () => {
    const res = await release(admin.token);
    expect([res.status, res.body]).toEqual([200, { orders: 0, people: 0 }]);
    expect(
      await api.db.query(`select count(*)::int as n from public.event_moderation_log where event_id = $1 and action = 'holds_released'`, [
        event.eventId,
      ]),
    ).toEqual([{ n: 1 }]);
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
                                                    null, 0, null, '20 minutes'::interval, $6, 40)`,
        [id, event.eventId, event.organiserId, JSON.stringify(lines), total, n.toString(16).padStart(64, "0")],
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
