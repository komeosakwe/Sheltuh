import postgres from "postgres";
import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import { runCheckoutExpiry } from "@/lib/server/handlers/checkout-expiry";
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
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, lapseTicketHolds, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// General admission holds (docs/architecture.md, "General admission holds";
// supabase/migrations/20261221000100_ga_ticket_holds.sql): a paid checkout
// holds its general admission tickets from the moment its order is made, for
// 20 minutes or until the order leaves pending. Nobody else can be sold held
// tickets, so a sell-out refuses checkouts up front instead of charging and
// refunding the late payers. The refund stays the backstop for a payment
// that arrives after its hold lapsed, and for an order made unheld: holding
// costs nothing, so the holds are capped (half of what's unsold per ticket
// type, 40 people per client and per order), and an order over a cap is made
// without a hold and competes first to pay, as before holds.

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

/**
 * An order made over a hold cap (so it holds nothing), paid: tickets sold first-to-pay, as a sale
 * that isn't held does. How a ticket type's live holds come to be more than half of what's unsold.
 */
async function sellUnheld(lineItems: Line[]) {
  const orderId = await pendingOrder(lineItems);
  expect(await holdRows(orderId)).toEqual([]);
  expect((await pay(orderId)).status).toBe(200);
  expect((await orderRow(orderId)).status).toBe("paid");
  return orderId;
}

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
    // Half of the 4 held: the most any holds may take of what's unsold.
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(await held()).toEqual({ ga: 2 });

    const three = await checkout([{ ticketTypeId: "ga", quantity: 3 }]);
    expect([three.status, three.body.code, three.body.error]).toEqual([
      409,
      TICKETS_HELD_CODE,
      `Only 2 of "GA" left right now (others are in people's baskets). Choose fewer, or try again in a few minutes.`,
    ]);
    // Over the share, made unheld: it pays first and takes the two that weren't held.
    const second = await sellUnheld([{ ticketTypeId: "ga", quantity: 2 }]);

    // Every unsold ticket is now held (the hold was made when it was half).
    const third = await checkout([{ ticketTypeId: "ga", quantity: 1 }]);
    expect([third.status, third.body.code, third.body.error]).toEqual([
      409,
      TICKETS_HELD_CODE,
      `The rest of the "GA" tickets are in other people's baskets right now. Try again in a few minutes: any they don't buy come back.`,
    ]);
    // A refusal writes nothing: no order, no hold, no Stripe session.
    expect(await api.db.query(`select count(*)::int as n from public.orders`)).toEqual([{ n: 2 }]);
    expect(await held()).toEqual({ ga: 2 });
    expect(api.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2);

    // The holder pays: nobody was charged for a ticket that wasn't there.
    expect((await pay(first)).status).toBe(200);
    expect([(await orderRow(first)).status, (await orderRow(second)).status]).toEqual(["paid", "paid"]);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold()).toMatchObject({ ga: 4 });
    expect(await held()).toEqual({});

    const after = await checkout([{ ticketTypeId: "ga", quantity: 1 }]);
    expect([after.status, after.body.code, after.body.error]).toEqual([409, undefined, `"GA" is sold out.`]);
  });

  it("buyers see what's left beside the holds; it isn't sold out until it's sold", async () => {
    expect(await publicTier("ga")).toMatchObject({ remaining: 4, soldOut: false });
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(await publicTier("ga")).toMatchObject({ remaining: 2, soldOut: false });
    await sellUnheld([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(await publicTier("ga")).toMatchObject({ remaining: 0, soldOut: false });

    // Released: back on sale.
    expect((await cancel(first)).body.status).toBe("released");
    expect(await publicTier("ga")).toMatchObject({ remaining: 2, soldOut: false });
    // A lapsed hold counts for nothing, even before anything tidies it.
    const again = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await publicTier("ga")).toMatchObject({ remaining: 1, soldOut: false });
    await lapseTicketHolds(api, { orderId: again });
    expect(await publicTier("ga")).toMatchObject({ remaining: 2, soldOut: false });
  });

  it("the payment page doesn't call an order's own held tickets sold out; another order's do count", async () => {
    const mine = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await payment(mine)).body).toMatchObject({ status: "open" });
    // The other two sold: every unsold ticket is this order's own.
    await sellUnheld([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await payment(mine)).body).toMatchObject({ status: "open" });
    expect((await payment(mine)).body.ticketsNotHeld).toBeUndefined();

    // Its hold lapsed and someone else held one: paying now would be refunded.
    await lapseTicketHolds(api, { orderId: mine });
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect((await payment(mine)).body).toMatchObject({ status: "sold_out" });
  });

  it("a free member order can't take tickets held by a paid checkout", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);
    await sellUnheld([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);
    const res = await checkout([{ ticketTypeId: "free", quantity: 1 }], {
      token: member.token,
      body: { buyerEmail: "mia@example.com" },
    });
    expect([res.status, res.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(await sold()).toMatchObject({ free: 2 });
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
      { ticketTypeId: "free", quantity: 2 },
    ]);
    // The other two sold: the last two are held.
    await sellUnheld([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);
    expect(await placeFree(`ord_${"5".repeat(32)}`, member.userId, 1)).toBe("sold_out");
    // Nothing kept: no order, no sale, no daily allowance used.
    expect(await api.db.query(`select id from public.orders where id = $1`, [`ord_${"5".repeat(32)}`])).toEqual([]);
    expect(await sold()).toMatchObject({ free: 2 });
    expect(await api.db.query(`select hits from private.rate_limits where user_id = $1`, [member.userId])).toEqual([]);

    // The holder pays, with no refund; once the rest are released, a member's order goes through.
    expect((await pay(paid)).status).toBe(200);
    expect((await orderRow(paid)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await placeFree(`ord_${"6".repeat(32)}`, member.userId, 1)).toBe("sold_out");
    await api.db.query(`update public.ticket_types set quantity_available = 5 where event_id = $1 and id = 'free'`, [event.eventId]);
    expect(await placeFree(`ord_${"6".repeat(32)}`, member.userId, 1)).toBe("paid");
  });

  it("a guest's link confirmed while a paid checkout holds the tickets: 409 sold out, nothing issued, the order failed", async () => {
    // Booked while nothing was held: a guest's pending booking holds nothing until its link is confirmed.
    const token = await guestBooking("fan@example.com", 2);
    const paid = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);
    await sellUnheld([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);

    const res = await confirmLink(token);
    expect([res.status, res.body.error]).toEqual([409, "Those tickets just ran out."]);
    const [guest] = await api.db.query<{ status: string; tickets: number }>(
      `select status::text as status, (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets
         from public.orders o where o.confirmation_token_hash is not null`,
    );
    expect(guest).toEqual({ status: "failed", tickets: 0 });
    expect(await sold()).toMatchObject({ free: 2 });

    // The holder's payment goes through: nobody charged and refunded.
    expect((await pay(paid)).status).toBe(200);
    expect((await orderRow(paid)).status).toBe("paid");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold()).toMatchObject({ free: 4 });
  });

  it("a guest's link confirmed after the hold ended takes the released tickets", async () => {
    const token = await guestBooking("fan@example.com", 2);
    const second = await guestBooking("fan2@example.com", 2);
    const paid = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);
    await sellUnheld([{ ticketTypeId: "ga", quantity: 1 }, { ticketTypeId: "free", quantity: 1 }]);
    // One left beside the hold, the link wants two.
    expect((await confirmLink(token)).status).toBe(409);

    expect((await cancel(paid)).body.status).toBe("released");
    const res = await confirmLink(second);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await sold()).toMatchObject({ free: 3 });
  });
});

describe("holds end when the checkout does", () => {
  it("Back (the cancel route) releases them at once", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await sellUnheld([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }])).status).toBe(409);
    expect((await cancel(orderId)).body.status).toBe("released");
    expect(await holdRows(orderId)).toEqual([]);
    await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await held()).toEqual({ ga: 1 });
  });

  it("Stripe's checkout.session.expired releases them", async () => {
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(await held()).toEqual({ ga: 2 });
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
    const overdue = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const fresh = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await held()).toEqual({ ga: 2 });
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
    const first = await checkout([{ ticketTypeId: "ga", quantity: 2 }], { ip: "203.0.113.50", key });
    expect([first.status, first.body.code]).toEqual([503, "payment_provider_unavailable"]);
    const [kept] = await api.db.query<{ id: string }>(`select id from public.orders where event_id = $1`, [event.eventId]);
    expect(await held()).toEqual({ ga: 2 });
    // The other two sold: the retry's own held tickets are all that's left.
    await sellUnheld([{ ticketTypeId: "ga", quantity: 2 }]);

    // The same key again: its own held tickets aren't someone else's, so the retry goes through on the same order.
    const retry = await checkout([{ ticketTypeId: "ga", quantity: 2 }], { ip: "203.0.113.50", key });
    expect(retry.status, JSON.stringify(retry.body)).toBe(201);
    expect(retry.body.orderId).toBe(kept.id);
    expect(await held()).toEqual({ ga: 2 });

    // Another kept order, never retried: the purge fails it two days on, and its holds go too.
    const other = crypto.randomUUID();
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timeout" }));
    expect((await cancel(kept.id)).body.status).toBe("released");
    expect((await checkout([{ ticketTypeId: "ga", quantity: 1 }], { ip: "203.0.113.51", key: other })).status).toBe(503);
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
    const late = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await lapseTicketHolds(api, { orderId: late });
    const holder = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await sellUnheld([{ ticketTypeId: "ga", quantity: 1 }]);

    // One left unsold beside the live hold, but the late order needs two: refunded, never part-filled.
    expect((await pay(late)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(late)).status);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect((await pay(holder)).status).toBe(200);
    expect((await orderRow(holder)).status).toBe("paid");
    expect(await sold()).toMatchObject({ ga: 3 });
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
    const page = await payment(large);
    expect(page.body).toMatchObject({ status: "open", ticketsNotHeld: true });
    const keyless = await pendingOrder(lines, { ip: null });
    expect(await holdRows(keyless)).toEqual([]);
    expect(await held()).toEqual({});

    // The same address can still hold up to the cap: the unheld order counts for nothing.
    await pendingOrder(lines.slice(0, 2), { ip });
    expect(await held()).toEqual({ big: 20, hall: 20 });
    const over = await checkout([{ ticketTypeId: "yard", quantity: 1 }], { ip });
    expect([over.status, over.body.code]).toEqual([429, "client_rate_limited"]);

    // An unheld order is fulfilled first-to-pay while its tickets are there.
    expect((await pay(large)).status).toBe(200);
    expect((await orderRow(large)).status).toBe("paid");
    expect(await sold()).toMatchObject({ big: 20, hall: 20, yard: 1 });
  });
});

describe("anti-hoarding: holds per ticket type", () => {
  it("live holds take at most half of what's unsold; an order over it is made unheld and competes first to pay", async () => {
    const a = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    const b = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await held()).toEqual({ ga: 2 });
    // Over the share: made all the same, holding nothing (all or nothing: its other line isn't held either).
    const c = await pendingOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "big", quantity: 1 },
    ]);
    expect(await holdRows(c)).toEqual([]);
    expect(await held()).toEqual({ ga: 2 });
    expect((await payment(c)).body).toMatchObject({ status: "open", ticketsNotHeld: true });
    expect((await payment(a)).body.ticketsNotHeld).toBeUndefined();
    // The last ticket of a type is never held (half of 1, rounded down, is none), with no other holds at all.
    await api.db.query(`update public.ticket_types set quantity_available = 1 where event_id = $1 and id = 'yard'`, [event.eventId]);
    const last = await pendingOrder([{ ticketTypeId: "yard", quantity: 1 }]);
    expect(await holdRows(last)).toEqual([]);

    // Paid in any order, the held ones are always fulfilled; the unheld one while its tickets are there.
    for (const id of [c, a, b]) expect((await pay(id)).status).toBe(200);
    expect(await Promise.all([a, b, c].map(async (id) => (await orderRow(id)).status))).toEqual(["paid", "paid", "paid"]);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await sold()).toMatchObject({ ga: 3, big: 1 });
  });

  it("an unheld order whose tickets went to the holders meanwhile is refused at payment (the backstop), never a holder", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const first = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    const second = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect([await holdRows(first), await holdRows(second)]).toEqual([[], []]);
    expect((await pay(first)).status).toBe(200);
    expect((await orderRow(first)).status).toBe("paid");
    // Both unheld, two tickets not held: the first to pay got them.
    expect((await payment(second)).body).toMatchObject({ status: "sold_out" });
    expect((await pay(second)).status).toBe(200);
    expect(["refunded", "oversold_refund_required"]).toContain((await orderRow(second)).status);
  });

  it("renewing can't keep more than the caps: a hold made when it was half is capped again once it ends", async () => {
    const ip = "203.0.113.79";
    const griefer = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { ip });
    await sellUnheld([{ ticketTypeId: "ga", quantity: 2 }]);
    // Until it ends the hold is every unsold ticket; started again, it gets half of them.
    expect(await publicTier("ga")).toMatchObject({ remaining: 0, soldOut: false });
    expect((await cancel(griefer)).body.status).toBe("released");
    const renewed = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { ip });
    expect(await holdRows(renewed)).toEqual([]);
    const smaller = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], { ip });
    expect((await holdRows(smaller)).map((r) => r.people)).toEqual([1]);
    // From many addresses alike: the type's cap is everyone's.
    const another = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect(await holdRows(another)).toEqual([]);
    expect(await held()).toEqual({ ga: 1 });
    expect(await publicTier("ga")).toMatchObject({ remaining: 1, soldOut: false });

    // A lapsed hold renewed the same way is capped the same way.
    await lapseTicketHolds(api, { orderId: smaller });
    const lapsedRenewal = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { ip });
    expect(await holdRows(lapsedRenewal)).toEqual([]);
  });

  it("an exact count isn't given away while the unsold stock is large, even when most of it is held", async () => {
    // 24 unsold: 12 may be held.
    await api.db.query(`update public.ticket_types set quantity_available = 24 where event_id = $1 and id = 'big'`, [event.eventId]);
    await pendingOrder([{ ticketTypeId: "big", quantity: 12 }]);
    expect(await held()).toEqual({ big: 12 });
    await sellUnheld([{ ticketTypeId: "big", quantity: 10 }]);
    // 14 unsold, 2 of them free: more than REMAINING_SHOWN_AT_MOST unsold, so no count (it used to say 2).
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
    await sellUnheld([{ ticketTypeId: "big", quantity: 2 }]);
    expect(await publicTier("big")).toMatchObject({ remaining: 0, soldOut: false });
    const one = await checkout([{ ticketTypeId: "big", quantity: 1 }]);
    expect([one.status, one.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect(one.body.error).not.toMatch(/\d/);
  });
});

describe("the app's payment sheet (a payment intent)", () => {
  it("holds as the web does; Back releases them", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    const body = { paymentUi: "payment_sheet", buyerEmail: "fan@example.com", buyerName: "Zoë Smith" };
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 2 }], { body });
    expect((await orderRow(orderId)).session).toMatch(/^pi_/);
    expect(await held()).toEqual({ ga: 2 });
    const refused = await checkout([{ ticketTypeId: "ga", quantity: 3 }], { body });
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
    // The standing tier's 10: half held by a general admission checkout (the most holds may take).
    await pendingOrder([{ ticketTypeId: "ga", quantity: 5 }], { eventId: seated.eventId });
    const res = await checkout([{ ticketTypeId: "ga", quantity: 6 }], { eventId: seated.eventId, body: seatedBody(["A2"]) });
    expect([res.status, res.body.code]).toEqual([409, TICKETS_HELD_CODE]);
    expect((await seatStates(api, seated.eventId)).A2).toBe("free");
    expect(await held(seated.eventId)).toEqual({ ga: 5 });
  });

  it("over the general admission share: the seats are held, the general admission lines aren't", async () => {
    await pendingOrder([{ ticketTypeId: "ga", quantity: 5 }], { eventId: seated.eventId });
    const orderId = await pendingOrder([{ ticketTypeId: "ga", quantity: 1 }], { eventId: seated.eventId, body: seatedBody(["A2"]) });
    expect((await seatStates(api, seated.eventId)).A2).toBe(`held:${orderId}`);
    expect(await holdRows(orderId)).toEqual([]);
    expect(await held(seated.eventId)).toEqual({ ga: 5 });
    expect((await payment(orderId)).body).toMatchObject({ status: "open", seated: true, ticketsNotHeld: true });
    expect((await pay(orderId)).status).toBe(200);
    expect((await orderRow(orderId)).status).toBe("paid");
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

describe("a sell-out rush", () => {
  // Concurrent on a real Postgres (TEST_DATABASE_URL: the pool runs these at once); one at a time on PGlite.
  it("many buyers for the last tickets: half are held, the rest compete first to pay; every held checkout is fulfilled", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const results = await Promise.all(Array.from({ length: 16 }, () => checkout([{ ticketTypeId: "ga", quantity: 1 }])));
    expect(results.map((r) => r.status)).toEqual(Array.from({ length: 16 }, () => 201));
    const made = results.map((r) => r.body.orderId as string);
    const heldIds = (await api.db.query<{ order_id: string }>(`select order_id from private.ticket_holds`)).map((r) => r.order_id);
    expect(heldIds).toHaveLength(2);
    expect(await held()).toEqual({ ga: 2 });

    const paid = await Promise.all(made.map((orderId) => pay(orderId)));
    expect(paid.map((r) => r.status)).toEqual(made.map(() => 200));
    const statuses = await Promise.all(made.map(async (id) => [id, (await orderRow(id)).status] as const));
    // The held ones always; two of the unheld ones (first to pay); the rest refunded, the backstop.
    for (const [id, status] of statuses) if (heldIds.includes(id)) expect(status).toBe("paid");
    expect(statuses.filter(([, status]) => status === "paid")).toHaveLength(4);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(12);
    expect(await sold()).toMatchObject({ ga: 4 });
    expect(await held()).toEqual({});
  });

  it("mixed sizes: the people held never pass half the stock", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sizes = [3, 2, 2, 1, 1, 4, 1, 2, 3, 1];
    const results = await Promise.all(sizes.map((quantity) => checkout([{ ticketTypeId: "ga", quantity }])));
    expect((await held()).ga ?? 0).toBeLessThanOrEqual(2);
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
      expect((await createGaOrder(one, `ord_${"1".repeat(32)}`, 2))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = createGaOrder(two, `ord_${"2".repeat(32)}`, 3).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0]).toMatchObject({ result: "held_by_others", ticket_type_id: "ga" });
    } finally {
      await one.end();
      await two.end();
    }
    expect(await held()).toEqual({ ga: 2 });
    expect(await api.db.query(`select count(*)::int as n from public.orders`)).toEqual([{ n: 1 }]);
  });

  it("two checkouts at once can't both take the share: the second waits for the first's hold, then is made unheld", async () => {
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await createGaOrder(one, `ord_${"1".repeat(32)}`, 2))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = createGaOrder(two, `ord_${"2".repeat(32)}`, 1).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0]).toMatchObject({ result: "unheld" });
    } finally {
      await one.end();
      await two.end();
    }
    expect(await held()).toEqual({ ga: 2 });
    expect(await api.db.query(`select count(*)::int as n from public.orders`)).toEqual([{ n: 2 }]);
  });

  it("a payment with no live hold (made unheld, or lapsed) waits on a new hold being made, then is refused, not sold over it", async () => {
    // Four of four: over the share, so made unheld.
    const late = await pendingOrder([{ ticketTypeId: "ga", quantity: 4 }]);
    expect(await holdRows(late)).toEqual([]);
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
  // Half of the free tier: the most that may be held.
  const MIXED = JSON.stringify([
    { ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 3000, feePolicy: "buyer-pays", quantity: 1 },
    { ticketTypeId: "free", ticketTypeName: "Free list", unitPriceCents: 0, feePolicy: "buyer-pays", quantity: 2 },
  ]);
  const holdHalfFree = (conn: postgres.Sql, orderId: string) =>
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

  it("a member's free order racing a paid hold: it waits for the hold, then is sold out if the rest won't do", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await holdHalfFree(one, `ord_${"4".repeat(32)}`))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = placeFree(two, `ord_${"5".repeat(32)}`, member.userId, 3).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].r).toBe("sold_out");
    } finally {
      await one.end();
      await two.end();
    }
    expect(await sold()).toMatchObject({ free: 0 });
    expect(await held()).toEqual({ free: 2, ga: 1 });
    expect(await api.db.query(`select id from public.orders order by id`)).toEqual([{ id: `ord_${"4".repeat(32)}` }]);
  });

  it("a paid hold racing a member's free order: it waits for the sale, then is sold out if the rest won't do", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await placeFree(one, `ord_${"5".repeat(32)}`, member.userId, 3))[0].r).toBe("paid");
      const blocked = await waitUntilBlocked(two);
      const pending = holdHalfFree(two, `ord_${"4".repeat(32)}`).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0]).toMatchObject({ result: "sold_out", ticket_type_id: "free" });
    } finally {
      await one.end();
      await two.end();
    }
    expect(await sold()).toMatchObject({ free: 3 });
    expect(await held()).toEqual({});
  });

  it("a guest's link confirmed while a paid hold is being made: it waits, then is sold out and failed if the rest won't do", async () => {
    const booked = await checkout([{ ticketTypeId: "free", quantity: 3 }], { body: { buyerEmail: "fan@example.com" } });
    expect(booked.status).toBe(202);
    const [{ hash }] = await api.db.query<{ hash: string }>(
      `select confirmation_token_hash as hash from public.orders where confirmation_token_hash is not null`,
    );
    const one = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    const two = postgres(serverUrl as string, { max: 1, onnotice: () => {} });
    try {
      await one.unsafe("begin");
      expect((await holdHalfFree(one, `ord_${"4".repeat(32)}`))[0].result).toBe("held");
      const blocked = await waitUntilBlocked(two);
      const pending = two.unsafe(`select * from private.confirm_free_order($1, $2::text::jsonb, 4)`, [hash, freeCodes(3, "G")]).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].result).toBe("sold_out");
    } finally {
      await one.end();
      await two.end();
    }
    const [guest] = await api.db.query<{ status: string }>(
      `select status::text as status from public.orders where confirmation_token_hash = $1`,
      [hash],
    );
    expect(guest.status).toBe("failed");
    expect(await sold()).toMatchObject({ free: 0 });
    expect(await held()).toEqual({ free: 2, ga: 1 });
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
