import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateBookingFeeCents } from "@/lib/fees";
import { CHECKOUT_PAY_MINUTES } from "@/lib/checkout-window";
import { STRIPE_SESSION_REQUEST, UNUSED_INTENT_CANCEL_REQUEST } from "@/lib/server/checkout-attempts";
import { CHECKOUT_EXPIRY_STRIPE_REQUEST, runCheckoutExpiry } from "@/lib/server/handlers/checkout-expiry";
import { PLATFORM_KEY } from "@/lib/server/client-key";
import type { Deps } from "@/lib/server/deps";
import { runHandler } from "@/lib/server/route";
import { PAYMENT_SHEET_OFF } from "@/lib/server/order-input";
import {
  APP_BUYER_EMAIL_MISMATCH,
  APP_CHECKOUT_LIMITS,
  APP_CHECKOUTS_LIMITED,
  APP_DECLINE_LIMITS,
  APP_DECLINES_LIMITED,
  APP_PAYMENT_LATEST_MINUTES,
  BUYER_STRIPE_REQUEST,
  cancelPendingOrder,
  createCheckout,
  getOrderPayment,
  stripeWebhook,
} from "@/lib/server/handlers/orders";
import type { EventRecord } from "@/lib/server/types";
import {
  embeddedSession,
  expectIntentPaymentOptions,
  type FakeIntent,
  PUBLISHABLE_KEY,
  stripeWebhookRequest,
  TestApi,
} from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// The native app's checkout (docs/architecture.md, "App checkout"): POST
// …/checkout with `paymentUi: "payment_sheet"` makes the order's payment
// intent instead of an embedded Checkout Session (lib/server/checkout-attempts.ts),
// recorded in orders.stripe_checkout_session_id. GET …/payment hands the app
// its client secret and the server's publishable key; closing (Back, the
// deadline, the sweeper) cancels it; payment_intent.succeeded /
// payment_intent.canceled settle it, only for the payment intent recorded on
// the order its metadata names. Card-testing protection: the checkout is a
// verified member's own (requireAppBuyer), and payment_intent.payment_failed
// counts declines per order and per account, closing the checkout over
// either (APP_DECLINE_LIMITS).

const IP = "203.0.113.7";
const KEY = "6f0d7a52-3b1c-4e8f-9a2d-1c5b7e9f0a11";
const OTHER_KEY = "0b9e4c3a-8d7f-4a6b-b5c4-d3e2f1a0b9c8";

const TICKETS = [
  // Room for the several pending orders a test makes: each paid checkout holds its tickets (general admission holds).
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 12 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 8 },
  { id: "free", name: "Free list", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 },
];

const APP = { paymentUi: "payment_sheet", buyerEmail: "fan@example.com", buyerName: "Zoë Smith" } as const;
const BASKET = { lineItems: [{ ticketTypeId: "ga", quantity: 2 }], ...APP };
/** The same basket from the web (no paymentUi). */
const WEB_BASKET = { lineItems: BASKET.lineItems, buyerEmail: APP.buyerEmail, buyerName: APP.buyerName };
/** Two A$30 buyer-pays tickets: A$60 + 2 x A$2.30 fee. */
const BASKET_TOTAL = 2 * (3000 + calculateBookingFeeCents(3000));
const BASKET_FEE = 2 * calculateBookingFeeCents(3000);

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;
/** The app's signed-in member, whose own verified email the app checkouts here buy with (APP.buyerEmail). */
let fan: { token: string; userId: string; email: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  // Paying in the app is dark-launched (lib/server/payment-sheet-flag.ts): on for these tests.
  vi.stubEnv("APP_PAYMENT_SHEET", "1");
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  await enablePayouts(api, organiser.organiserId);
  fan = await api.signUp({ email: APP.buyerEmail });
  // A web checkout in the same test gets its own session per order.
  let sessions = 0;
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_${++sessions}`));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/**
 * POST …/checkout. `token`: the caller's bearer token; by default the fan's for an app checkout (`paymentUi:
 * "payment_sheet"`, which needs a verified member's own: requireAppBuyer) and none for anything else; null: none.
 */
function checkout(
  body: Record<string, unknown> = BASKET,
  options: { key?: string | null; on?: EventRecord; token?: string | null } = {},
) {
  const key = options.key === undefined ? KEY : options.key;
  const token = options.token === undefined ? (body.paymentUi === "payment_sheet" ? fan.token : undefined) : options.token;
  return api.call(createCheckout, {
    params: { eventId: (options.on ?? event).eventId },
    body,
    token: token ?? undefined,
    headers: { "x-forwarded-for": IP, ...(key !== null ? { "idempotency-key": key } : {}) },
  });
}

/** A buyer for an app checkout: a signed-in member with a verified email, buying for it. */
type AppMember = { token: string; email: string };

/**
 * A new app checkout (its own key); the pending order's id. By the fan unless `as` is another member: an account
 * has at most one open app checkout (a new one closes its others), so a test that needs several open at once makes
 * them as different members (newMember).
 */
async function appOrder(body: Record<string, unknown> = BASKET, on?: EventRecord, as?: AppMember): Promise<string> {
  const res = await checkout(as ? { ...body, buyerEmail: as.email } : body, { key: crypto.randomUUID(), on, token: as?.token });
  expect(res.status).toBe(201);
  return res.body.orderId as string;
}

/** Another signed-in member with a verified email, for an app checkout of their own (appOrder's `as`). */
async function newMember(): Promise<AppMember> {
  const member = await api.signUp({ email: `member-${crypto.randomUUID().slice(0, 8)}@example.com` });
  return { token: member.token, email: member.email };
}

const payment = (orderId: string) =>
  api.call(getOrderPayment, { params: { sessionId: orderId }, headers: { "x-forwarded-for": IP } });
const cancel = (orderId: string) => api.call(cancelPendingOrder, { params: { sessionId: orderId }, method: "POST" });
const intentCalls = () => api.stripe.paymentIntents.create.mock.calls;

async function orderRow(orderId: string) {
  const [row] = await api.db.query<{
    status: string;
    stripe_checkout_session_id: string | null;
    stripe_payment_intent_id: string | null;
    stripe_refund_id: string | null;
    buyer_email: string | null;
    buyer_name: string | null;
    tickets: number;
  }>(
    `select status::text as status, stripe_checkout_session_id, stripe_payment_intent_id, stripe_refund_id, buyer_email,
            buyer_name, (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets
       from public.orders o where o.id = $1`,
    [orderId],
  );
  return row;
}

async function allOrders(eventId = event.eventId) {
  return api.db.query<{ id: string; status: string }>(
    `select id, status::text as status from public.orders where event_id = $1 order by created_at`,
    [eventId],
  );
}

/** The payment intent recorded on the order (the fake's own copy, which a test moves on). */
async function intentOf(orderId: string): Promise<FakeIntent> {
  const id = (await orderRow(orderId)).stripe_checkout_session_id!;
  expect(id).toMatch(/^pi_/);
  const intent = api.stripe.payments.intents.get(id);
  if (!intent) throw new Error(`no fake payment intent ${id}`);
  return intent;
}

/** Moves an order (and its seat holds) `minutes` into the past. */
async function age(orderId: string, minutes: number) {
  await api.db.query(`update public.orders set created_at = created_at - make_interval(secs => $2::float8) where id = $1`, [
    orderId,
    minutes * 60,
  ]);
  await api.db.query(
    `update public.event_seats set hold_expires_at = hold_expires_at - make_interval(secs => $2::float8) where hold_order_id = $1`,
    [orderId, minutes * 60],
  );
  await api.db.query(
    `update private.ticket_holds set expires_at = expires_at - make_interval(secs => $2::float8) where order_id = $1`,
    [orderId, minutes * 60],
  );
}

/**
 * A payment intent event as Stripe sends it, from the fake's intent (`succeeded` marks it succeeded and received
 * in full first, as Stripe would have); `overrides` change what the event says.
 */
async function intentEvent(
  type: "payment_intent.succeeded" | "payment_intent.canceled" | "payment_intent.payment_failed",
  orderId: string,
  overrides: Record<string, unknown> = {},
  eventId = "evt_pi_1",
  created?: number,
) {
  const intent = await intentOf(orderId);
  if (type === "payment_intent.succeeded") {
    intent.status = "succeeded";
    intent.amount_received = intent.amount;
  } else if (type === "payment_intent.canceled") {
    intent.status = "canceled";
  }
  // As Stripe sends it: the latest charge by id, not expanded.
  const object = { ...intent, latest_charge: intent.latest_charge.id };
  return stripeWebhookRequest({ type, id: eventId, ...(created !== undefined ? { created } : {}), data: { object: { ...object, ...overrides } } });
}

const webhook = (req: Request | Promise<Request>) => api.send(stripeWebhook, req);

/** `count` declines of the order's payment intent (payment_intent.payment_failed, each its own event), each answered 200. */
async function decline(orderId: string, count: number, prefix = "evt_declined") {
  for (let i = 1; i <= count; i++) {
    const res = await webhook(intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }, `${prefix}_${i}`));
    expect(res.status).toBe(200);
  }
}

/** The decline counters (APP_DECLINE_LIMITS) as stored: bucket and hits, never an id or email. */
async function declineCounters() {
  return api.db.query<{ client_key: string; bucket: string; hits: number }>(
    `select client_key, bucket, hits from private.client_rate_limits where bucket like 'app_payment_declines:%' order by bucket, hits`,
  );
}

const stripeDown = () => new Stripe.errors.StripeConnectionError({ message: "connection refused" });

async function exceptions() {
  return api.db.query<{ kind: string; order_id: string | null }>(`select kind, order_id from private.payment_exceptions`);
}

/** Every rate-limit counter (the fixtures' sign-ups have taken some already). */
async function rateLimits() {
  const tables = ["rate_limits", "client_rate_limits", "platform_rate_limits", "event_rate_limits"];
  return Promise.all(tables.map((t) => api.db.query(`select to_jsonb(r)::text as row from private.${t} r order by 1`)));
}

// ---------------------------------------------------------------------------
// POST …/checkout
// ---------------------------------------------------------------------------

describe("POST …/checkout with paymentUi: payment_sheet", () => {
  it("makes a payment intent from the stored order (a destination charge), records it, and answers as a web checkout does", async () => {
    const res = await checkout();
    expect(res.status).toBe(201);
    const orderId = res.body.orderId as string;
    expect(orderId).toMatch(/^ord_[0-9a-f]{32}$/);
    expect(Object.keys(res.body).sort()).toEqual(["orderAccess", "orderId", "ticketsHeld", "url"]);
    expect(res.body.ticketsHeld).toBe(true);
    expect(res.body.url).toBe(`/checkout/pay?order=${orderId}`);
    expect(res.headers.get("cache-control")).toContain("no-store");

    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(intentCalls()).toHaveLength(1);
    const [params, options] = intentCalls()[0];
    expect(params).toStrictEqual({
      amount: BASKET_TOTAL,
      currency: "aud",
      payment_method_types: ["card"],
      metadata: { orderId, eventId: event.eventId },
      application_fee_amount: BASKET_FEE,
      transfer_data: { destination: "acct_test_1" },
    });
    expectIntentPaymentOptions(params);
    expect(options).toStrictEqual({ idempotencyKey: `payment-intent-${orderId}`, ...STRIPE_SESSION_REQUEST });

    expect(await orderRow(orderId)).toMatchObject({
      status: "pending",
      stripe_checkout_session_id: "pi_test_app_1",
      stripe_payment_intent_id: null,
      buyer_email: "fan@example.com",
      buyer_name: "Zoë Smith",
    });
  });

  it("an organiser-absorbed fee and Support Sheltüh: the amount is the stored total, the application fee the booking fee plus support", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPPORT_SHELTUH", "1");
    const orderId = await appOrder({ ...APP, lineItems: [{ ticketTypeId: "vip", quantity: 1 }], supportCents: 500 });
    const [params] = intentCalls()[0];
    expect(params.amount).toBe(8000 + 500);
    expect(params.application_fee_amount).toBe(calculateBookingFeeCents(8000) + 500);
    const [stored] = await api.db.query<{ total_cents: number }>(`select total_cents from public.orders where id = $1`, [orderId]);
    expect(stored.total_cents).toBe(params.amount);
  });

  it("a transfer order (DELAYED_PAYOUTS): a platform charge in the order's transfer group, no application fee or transfer_data", async () => {
    api.delayedPayouts = true;
    const orderId = await appOrder();
    const [params] = intentCalls()[0];
    expect(params).toStrictEqual({
      amount: BASKET_TOTAL,
      currency: "aud",
      payment_method_types: ["card"],
      metadata: { orderId, eventId: event.eventId },
      transfer_group: orderId,
    });
    expectIntentPaymentOptions(params);
  });

  it("seated: holds the seats and makes a payment intent priced from the seats' tiers", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const res = await checkout({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, { on: seated });
    expect(res.status).toBe(201);
    expect(res.body.holdExpiresAt).toEqual(expect.any(String));
    const orderId = res.body.orderId as string;
    expect((await seatStates(api, seated.eventId)).A1).toBe(`held:${orderId}`);
    const [params] = intentCalls()[0];
    expect(params).toMatchObject({
      amount: 5000 + calculateBookingFeeCents(5000),
      application_fee_amount: calculateBookingFeeCents(5000),
      metadata: { orderId, eventId: seated.eventId },
    });
    expect((await orderRow(orderId)).stripe_checkout_session_id).toBe("pi_test_app_1");
  });

  it("the same key and basket replays (200) with no second payment intent; in the other mode it's a 422", async () => {
    const first = await checkout();
    const again = await checkout();
    expect(again.status).toBe(200);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.body.orderId).toBe(first.body.orderId);
    expect(intentCalls()).toHaveLength(1);

    const web = WEB_BASKET;
    const crossed = await checkout(web);
    expect([crossed.status, crossed.body.code]).toEqual([422, "idempotency_key_reused"]);

    // And the other way round: a web checkout's key sent again by the app.
    const webFirst = await checkout(web, { key: OTHER_KEY });
    expect(webFirst.status).toBe(201);
    const appAfter = await checkout(BASKET, { key: OTHER_KEY });
    expect([appAfter.status, appAfter.body.code]).toEqual([422, "idempotency_key_reused"]);
    expect(intentCalls()).toHaveLength(1);
    expect(api.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    expect(await allOrders()).toHaveLength(2);
  });

  it.each([["embedded_page"], ["PAYMENT_SHEET"], [""], [1], [true], [{}], [["payment_sheet"]]])(
    "paymentUi %j: 400 fieldErrors.paymentUi, nothing written",
    async (paymentUi) => {
      const res = await checkout({ ...BASKET, paymentUi });
      expect(res.status).toBe(400);
      expect(Object.keys(res.body.fieldErrors)).toEqual(["paymentUi"]);
      expect(await allOrders()).toEqual([]);
      expect(await api.db.query(`select 1 from private.checkout_attempts`)).toEqual([]);
      expect(intentCalls()).toHaveLength(0);
    },
  );

  it("needs the buyer's email and name: 400 naming whichever is missing, nothing written", async () => {
    const bare = { lineItems: BASKET.lineItems, paymentUi: "payment_sheet" };
    const neither = await checkout(bare);
    expect(neither.status).toBe(400);
    expect(Object.keys(neither.body.fieldErrors).sort()).toEqual(["buyerEmail", "buyerName"]);
    const noName = await checkout({ ...bare, buyerEmail: "fan@example.com", buyerName: "" });
    expect(Object.keys(noName.body.fieldErrors)).toEqual(["buyerName"]);
    const noEmail = await checkout({ ...bare, buyerName: "Zoë Smith", buyerEmail: null });
    expect(Object.keys(noEmail.body.fieldErrors)).toEqual(["buyerEmail"]);
    // A web checkout still leaves both optional.
    const webBare = { lineItems: BASKET.lineItems };
    expect((await checkout(webBare, { key: OTHER_KEY })).status).toBe(201);
    expect(intentCalls()).toHaveLength(0);
  });

  it("seated: the same 400s for a missing name or a bad paymentUi", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const seats = { mapVersion: seated.seating!.version, seatIds: ["A1"] };
    const noName = await checkout({ seats, paymentUi: "payment_sheet", buyerEmail: "fan@example.com" }, { on: seated });
    expect([noName.status, Object.keys(noName.body.fieldErrors)]).toEqual([400, ["buyerName"]]);
    const bad = await checkout({ seats, ...APP, paymentUi: "sheet" }, { on: seated });
    expect([bad.status, Object.keys(bad.body.fieldErrors)]).toEqual([400, ["paymentUi"]]);
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
    expect(intentCalls()).toHaveLength(0);
  });

  it("a free order ignores it (no name or sign-in needed, never Stripe); a malformed one is still a 400", async () => {
    const free = await checkout(
      { lineItems: [{ ticketTypeId: "free", quantity: 1 }], paymentUi: "payment_sheet", buyerEmail: "fan@example.com" },
      { token: null },
    );
    expect(free.status).toBe(202);
    expect(free.body.status).toBe("confirmation_sent");
    const bad = await checkout({ lineItems: [{ ticketTypeId: "free", quantity: 1 }], paymentUi: "nope", buyerEmail: "fan@example.com" });
    expect([bad.status, Object.keys(bad.body.fieldErrors)]).toEqual([400, ["paymentUi"]]);
    expect(intentCalls()).toHaveLength(0);
  });

  it("card payments off on this deploy (no matching publishable key): 503 before anything is written", async () => {
    api.stripePublishableKey = undefined;
    const res = await checkout();
    expect(res.status).toBe(503);
    expect(await allOrders()).toEqual([]);
    expect(intentCalls()).toHaveLength(0);
  });

  it("Stripe didn't answer: 503 and the order kept; the retry with the same key gets the payment intent Stripe made", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const made = api.stripe.paymentIntents.create.getMockImplementation()!;
    // Made in Stripe, the answer lost.
    api.stripe.paymentIntents.create.mockImplementationOnce(async (params, options) => {
      await made(params, options);
      throw stripeDown();
    });
    const first = await checkout();
    expect([first.status, first.body.code]).toEqual([503, "payment_provider_unavailable"]);
    const [kept] = await allOrders();
    expect(kept.status).toBe("pending");
    expect((await orderRow(kept.id)).stripe_checkout_session_id).toBeNull();

    const retry = await checkout();
    expect(retry.status).toBe(201);
    expect(retry.body.orderId).toBe(kept.id);
    expect(intentCalls().map(([, options]) => options?.idempotencyKey)).toEqual([`payment-intent-${kept.id}`, `payment-intent-${kept.id}`]);
    expect(intentCalls()[0][0]).toStrictEqual(intentCalls()[1][0]);
    expect(api.stripe.payments.intents.size).toBe(1);
    expect((await orderRow(kept.id)).stripe_checkout_session_id).toBe("pi_test_app_1");
  });

  it("Stripe refused (or answered without a client secret): 500, the order failed; logged without Stripe's message or the order id", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.stripe.paymentIntents.create.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({ message: "Keys for idempotent requests: payment-intent-ord_x", type: "invalid_request_error", code: "parameter_invalid_integer", statusCode: 400 }),
    );
    expect((await checkout()).status).toBe(500);
    api.stripe.paymentIntents.create.mockResolvedValueOnce({ id: "pi_test_nosecret", client_secret: null } as FakeIntent);
    expect((await checkout(BASKET, { key: OTHER_KEY })).status).toBe(500);
    expect((await allOrders()).map((o) => o.status)).toEqual(["failed", "failed"]);
    const logged = error.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("Stripe refused the payment intent (StripeInvalidRequestError/parameter_invalid_integer/400)");
    expect(logged).toContain("Stripe did not return the payment intent's client secret");
    expect(logged).not.toMatch(/ord_[0-9a-f]{32}/);
    expect(logged).not.toContain("Keys for idempotent requests");
    // The one made without a secret was never handed out: cancelled, best effort (the fake doesn't know it, so the
    // cancel fails, and that's only logged).
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_test_nosecret", { cancellation_reason: "abandoned" }, UNUSED_INTENT_CANCEL_REQUEST);
    const warned = warn.mock.calls.flat().map(String).join("\n");
    expect(warned).toContain("couldn't cancel its unused payment intent (StripeInvalidRequestError/resource_missing/404)");
    expect(warned).not.toMatch(/ord_[0-9a-f]{32}/);
  });

  it("the order closed while its payment intent was being made: 409 checkout_expired, and the payment intent is cancelled", async () => {
    const made = api.stripe.paymentIntents.create.getMockImplementation()!;
    // Back (or the deadline) closed the order while Stripe was making the payment intent.
    api.stripe.paymentIntents.create.mockImplementationOnce(async (params, options) => {
      await api.db.query(`update public.orders set status = 'failed' where event_id = $1 and status = 'pending'`, [event.eventId]);
      return made(params, options);
    });
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "checkout_expired"]);
    const [order] = await allOrders();
    expect((await orderRow(order.id)).stripe_checkout_session_id).toBeNull();
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_test_app_1", { cancellation_reason: "abandoned" }, UNUSED_INTENT_CANCEL_REQUEST);
    expect(api.stripe.payments.intents.get("pi_test_app_1")!.status).toBe("canceled");
  });

  it("the order closed meanwhile and the cancel fails: still 409 checkout_expired, the failure only logged by reference", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const made = api.stripe.paymentIntents.create.getMockImplementation()!;
    api.stripe.paymentIntents.create.mockImplementationOnce(async (params, options) => {
      await api.db.query(`update public.orders set status = 'failed' where event_id = $1 and status = 'pending'`, [event.eventId]);
      return made(params, options);
    });
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(stripeDown());
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "checkout_expired"]);
    const warned = warn.mock.calls.flat().map(String).join("\n");
    expect(warned).toContain("couldn't cancel its unused payment intent (StripeConnectionError)");
    expect(warned).not.toMatch(/ord_[0-9a-f]{32}/);
    expect(warned).not.toContain("pi_test_app_1");
  });

  it("a kept order retried with different parameters (the organiser's account changed): Stripe's idempotency_error, 500 and released", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const made = api.stripe.paymentIntents.create.getMockImplementation()!;
    api.stripe.paymentIntents.create.mockImplementationOnce(async (params, options) => {
      await made(params, options);
      throw stripeDown();
    });
    expect((await checkout()).status).toBe(503);
    await api.db.query(`update public.organisers set stripe_account_id = 'acct_test_2' where id = $1`, [organiser.organiserId]);
    const retry = await checkout();
    expect(retry.status).toBe(500);
    await expect(api.stripe.paymentIntents.create.mock.results[1].value).rejects.toMatchObject({ type: "StripeIdempotencyError", statusCode: 400 });
    expect((await allOrders()).map((o) => o.status)).toEqual(["failed"]);
    expect(api.stripe.payments.intents.size).toBe(1);
    expect(error.mock.calls.flat().map(String).join("\n")).toContain("Stripe refused the payment intent (StripeIdempotencyError/400)");
  });

  it("a kept order priced at an older booking fee: the retry ends it (409 checkout_expired) without asking Stripe again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    api.stripe.paymentIntents.create.mockRejectedValueOnce(stripeDown());
    expect((await checkout()).status).toBe(503);
    const [kept] = await allOrders();
    await api.db.query(
      `update public.orders set buyer_fee_cents = 340, total_cents = 6340, application_fee_cents = 340 where id = $1`,
      [kept.id],
    );
    const retry = await checkout();
    expect([retry.status, retry.body.code]).toEqual([409, "checkout_expired"]);
    expect(intentCalls()).toHaveLength(1);
    expect((await orderRow(kept.id)).status).toBe("failed");
  });
});

// ---------------------------------------------------------------------------
// GET …/payment
// ---------------------------------------------------------------------------
// The dark launch (APP_PAYMENT_SHEET, lib/server/payment-sheet-flag.ts)
// ---------------------------------------------------------------------------

describe("paying in the app switched off (APP_PAYMENT_SHEET unset)", () => {
  let limitsBefore: Awaited<ReturnType<typeof rateLimits>>;
  beforeEach(async () => {
    limitsBefore = await rateLimits();
  });

  /** Everything a refused checkout must not have written or asked Stripe for. */
  async function expectNothingDone() {
    expect(await allOrders()).toEqual([]);
    expect(await api.db.query(`select 1 from private.checkout_attempts`)).toEqual([]);
    expect(await rateLimits()).toEqual(limitsBefore);
    expect(intentCalls()).toHaveLength(0);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  }

  it.each([[undefined], [""], ["0"], ["true"]])(
    "APP_PAYMENT_SHEET=%j: a payment_sheet checkout is a 503, with no order, attempt, rate-limit hit or Stripe call",
    async (flag) => {
      vi.stubEnv("APP_PAYMENT_SHEET", flag);
      const res = await checkout();
      expect(res.status).toBe(503);
      expect(res.body.error).toBe("Paying in the app isn't available yet.");
      expect(res.body.fieldErrors).toEqual({ paymentUi: "Paying in the app isn't available yet." });
      await expectNothingDone();
    },
  );

  it("seated: the same 503, and the seats stay free", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    limitsBefore = await rateLimits(); // making the event took some
    vi.stubEnv("APP_PAYMENT_SHEET", undefined);
    const res = await checkout({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, { on: seated });
    expect(res.status).toBe(503);
    expect(Object.keys(res.body.fieldErrors)).toEqual(["paymentUi"]);
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
    expect(await allOrders(seated.eventId)).toEqual([]);
    await expectNothingDone();
  });

  it("a free order asking for it is refused too (nothing sent or written)", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", undefined);
    const res = await checkout({ lineItems: [{ ticketTypeId: "free", quantity: 1 }], paymentUi: "payment_sheet", buyerEmail: "fan@example.com" });
    expect(res.status).toBe(503);
    expect(await api.db.query(`select 1 from private.email_outbox`)).toEqual([]);
    await expectNothingDone();
  });

  it("an invalid paymentUi is still the 400", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", undefined);
    const res = await checkout({ ...BASKET, paymentUi: "embedded_page" });
    expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, ["paymentUi"]]);
    await expectNothingDone();
  });

  it.each([["left out", {}], ["null", { paymentUi: null }]])(
    "paymentUi %s: the web's checkout works as before (a Checkout Session, no payment intent)",
    async (_label, paymentUi) => {
      vi.stubEnv("APP_PAYMENT_SHEET", undefined);
      const res = await checkout({ ...WEB_BASKET, ...paymentUi });
      expect(res.status).toBe(201);
      const orderId = res.body.orderId as string;
      expect(res.body.url).toBe(`/checkout/pay?order=${orderId}`);
      expect(api.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
      expect(intentCalls()).toHaveLength(0);
      expect(await orderRow(orderId)).toMatchObject({ status: "pending", stripe_checkout_session_id: "cs_test_1" });
    },
  );

  it("on (APP_PAYMENT_SHEET=1): a payment_sheet checkout makes its payment intent as before", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    const res = await checkout();
    expect(res.status).toBe(201);
    expect(intentCalls()).toHaveLength(1);
    expect((await orderRow(res.body.orderId as string)).stripe_checkout_session_id).toBe("pi_test_app_1");
  });

  it("switched off after an app order was made: that order's payment page, Back and webhook still work (new checkouts only)", async () => {
    const orderId = await appOrder();
    const other = await appOrder(BASKET, undefined, await newMember());
    vi.stubEnv("APP_PAYMENT_SHEET", undefined);
    expect((await checkout(BASKET, { key: crypto.randomUUID() })).status).toBe(503);

    const res = await payment(orderId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "open", clientSecret: "pi_test_app_1_secret_test", paymentSheet: { publishableKey: PUBLISHABLE_KEY } });

    expect((await webhook(intentEvent("payment_intent.succeeded", orderId))).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });

    expect((await cancel(other)).status).toBe(200);
    expect((await orderRow(other)).status).toBe("failed");
    expect(intentCalls()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------

describe("GET …/payment for an app checkout", () => {
  it("awaiting payment: open with the payment intent's client secret, the server's publishable key and the pay deadline", async () => {
    const orderId = await appOrder();
    const res = await payment(orderId);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const [{ deadline }] = await api.db.query<{ deadline: Date }>(
      `select created_at + make_interval(mins => $2::integer) as deadline from public.orders where id = $1`,
      [orderId, CHECKOUT_PAY_MINUTES],
    );
    expect(res.body).toMatchObject({
      status: "open",
      clientSecret: "pi_test_app_1_secret_test",
      paymentSheet: { publishableKey: PUBLISHABLE_KEY },
      expiresAt: new Date(deadline).toISOString(),
      totalCents: BASKET_TOTAL,
      buyerFeeCents: BASKET_FEE,
      seated: false,
    });
    expect(api.stripe.paymentIntents.retrieve).toHaveBeenCalledWith("pi_test_app_1", {}, BUYER_STRIPE_REQUEST);
    expect(api.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it("a web checkout's answer never carries paymentSheet", async () => {
    const web = WEB_BASKET;
    const orderId = (await checkout(web)).body.orderId as string;
    const res = await payment(orderId);
    expect(res.body.status).toBe("open");
    expect(res.body).not.toHaveProperty("paymentSheet");
    expect(api.stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  });

  it.each([
    ["requires_payment_method", { status: "open" }],
    ["requires_confirmation", { status: "open" }],
    ["requires_action", { status: "open" }],
    ["processing", { status: "processing", delayed: true }],
    ["succeeded", { status: "processing", delayed: false }],
    ["canceled", { status: "closed", reason: "ended", eventTitle: "Neon Static", seated: false }],
  ] as const)("Stripe says %s: %j", async (status, expected) => {
    const orderId = await appOrder();
    (await intentOf(orderId)).status = status;
    const res = await payment(orderId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject(expected);
    if (expected.status !== "open") expect(res.body).not.toHaveProperty("clientSecret");
    // Reading changes nothing before the deadline: the webhook settles.
    expect((await orderRow(orderId)).status).toBe("pending");
  });

  it("no usable publishable key: 503 for an open checkout (nothing changes); a settled one is still answered", async () => {
    const orderId = await appOrder();
    api.stripePublishableKey = undefined;
    expect((await payment(orderId)).status).toBe(503);
    (await intentOf(orderId)).status = "succeeded";
    expect((await payment(orderId)).body).toStrictEqual({ status: "processing", delayed: false });
  });

  it("the event can't be booked any more: closed (unavailable); its tickets gone: sold_out", async () => {
    const orderId = await appOrder();
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "unavailable" });
    await api.db.query(`update public.events set status = 'published' where id = $1`, [event.eventId]);
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available - 1 where event_id = $1 and id = 'ga'`, [event.eventId]);
    expect((await payment(orderId)).body).toMatchObject({ status: "sold_out" });
  });
});

// ---------------------------------------------------------------------------
// Closing: the deadline, Back, the sweeper
// ---------------------------------------------------------------------------

describe("the pay deadline (read past it)", () => {
  it("cancels the payment intent, then fails the order: closed, time_up", async () => {
    const orderId = await appOrder();
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    const res = await payment(orderId);
    expect(res.body).toMatchObject({ status: "closed", reason: "time_up" });
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_test_app_1", { cancellation_reason: "abandoned" }, BUYER_STRIPE_REQUEST);
    expect((await intentOf(orderId)).status).toBe("canceled");
    expect((await orderRow(orderId)).status).toBe("failed");
  });

  it.each([
    ["succeeded", { status: "processing", delayed: false }],
    ["processing", { status: "processing", delayed: true }],
  ] as const)("Stripe already has the payment (%s): processing, nothing released", async (status, expected) => {
    const orderId = await appOrder();
    (await intentOf(orderId)).status = status;
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    expect((await payment(orderId)).body).toStrictEqual(expected);
    expect((await orderRow(orderId)).status).toBe("pending");
  });

  it("already cancelled in Stripe: released all the same", async () => {
    const orderId = await appOrder();
    (await intentOf(orderId)).status = "canceled";
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "time_up" });
    expect((await orderRow(orderId)).status).toBe("failed");
  });

  it("Stripe can't be asked: unconfirmed, nothing released (the sweeper retries)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(stripeDown());
    api.stripe.paymentIntents.retrieve.mockRejectedValueOnce(stripeDown());
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "unconfirmed" });
    expect((await orderRow(orderId)).status).toBe("pending");
  });

  it("a payment under way (3D Secure open) when the cancel is refused: unconfirmed, nothing released", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    (await intentOf(orderId)).status = "requires_action";
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(new Stripe.errors.StripeInvalidRequestError({ message: "busy", type: "invalid_request_error" }));
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "unconfirmed" });
    expect((await orderRow(orderId)).status).toBe("pending");
  });

  it("seated: the seats are released at the deadline", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const orderId = await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1", "A2"] }, ...APP }, seated);
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "time_up", seated: true });
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
    expect((await orderRow(orderId)).status).toBe("failed");
  });
});

describe("Back (POST …/cancel)", () => {
  it("cancels the payment intent first, then releases the order and its seats", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const orderId = await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, seated);
    const res = await cancel(orderId);
    expect(res.body).toMatchObject({ status: "released", eventTitle: "Rush Hall" });
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_test_app_1", { cancellation_reason: "abandoned" }, BUYER_STRIPE_REQUEST);
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
    expect((await orderRow(orderId)).status).toBe("failed");
    // Again: already released.
    expect((await cancel(orderId)).body.status).toBe("released");
  });

  it("Stripe already has the payment: processing, nothing released", async () => {
    const orderId = await appOrder();
    (await intentOf(orderId)).status = "succeeded";
    expect((await cancel(orderId)).body.status).toBe("processing");
    expect((await orderRow(orderId)).status).toBe("pending");
  });

  it("Stripe can't be asked: 503 with Retry-After (ask again in a moment), nothing released", async () => {
    const orderId = await appOrder();
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(stripeDown());
    api.stripe.paymentIntents.retrieve.mockRejectedValueOnce(stripeDown());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await cancel(orderId);
    expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "payment_provider_unavailable", "2"]);
    expect((await orderRow(orderId)).status).toBe("pending");
    expect(warn.mock.calls.flat().map(String).join("\n")).not.toContain(orderId);
  });
});

describe("the sweeper (GET /api/cron/checkout-expiry)", () => {
  it("cancels each overdue app checkout's payment intent; Stripe's answer decides, as for sessions", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    // Each its own member's: an account has one open app checkout at a time.
    const released = await appOrder(BASKET, undefined, await newMember());
    const paid = await appOrder(BASKET, undefined, await newMember());
    const processing = await appOrder(BASKET, undefined, await newMember());
    const cancelled = await appOrder({ ...BASKET, lineItems: [{ ticketTypeId: "vip", quantity: 1 }] }, undefined, await newMember());
    const unreachable = await appOrder({ ...BASKET, lineItems: [{ ticketTypeId: "vip", quantity: 2 }] }, undefined, await newMember());
    const missing = await appOrder({ ...BASKET, lineItems: [{ ticketTypeId: "vip", quantity: 3 }] }, undefined, await newMember());
    const fresh = await appOrder({ ...BASKET, lineItems: [{ ticketTypeId: "ga", quantity: 1 }] }, undefined, await newMember());
    for (const id of [released, paid, processing, cancelled, unreachable, missing]) await age(id, CHECKOUT_PAY_MINUTES + 1);
    (await intentOf(paid)).status = "succeeded";
    (await intentOf(processing)).status = "processing";
    (await intentOf(cancelled)).status = "canceled";
    const unreachableId = (await intentOf(unreachable)).id;
    api.stripe.payments.intents.delete((await intentOf(missing)).id);
    const cancelImpl = api.stripe.paymentIntents.cancel.getMockImplementation()!;
    api.stripe.paymentIntents.cancel.mockImplementation(async (...args) => {
      if (args[0] === unreachableId) throw stripeDown();
      return cancelImpl(...args);
    });
    const retrieveImpl = api.stripe.paymentIntents.retrieve.getMockImplementation()!;
    api.stripe.paymentIntents.retrieve.mockImplementation(async (...args) => {
      if (args[0] === unreachableId) throw stripeDown();
      return retrieveImpl(...args);
    });

    const summary = await runCheckoutExpiry(api.deps);
    // A processing payment intent isn't settled either way: rechecked later, as a failure is.
    expect(summary).toMatchObject({ claimed: 6, released: 2, complete: 1, failed: 3, settled: 0, leaseLost: 0 });
    for (const call of api.stripe.paymentIntents.cancel.mock.calls) {
      expect(call.slice(1)).toEqual([{ cancellation_reason: "abandoned" }, CHECKOUT_EXPIRY_STRIPE_REQUEST]);
    }
    const statuses = Object.fromEntries(
      await Promise.all(
        Object.entries({ released, paid, processing, cancelled, unreachable, missing, fresh }).map(async ([name, id]) => [
          name,
          (await orderRow(id)).status,
        ]),
      ),
    );
    expect(statuses).toEqual({
      released: "failed",
      paid: "pending",
      processing: "pending",
      cancelled: "failed",
      unreachable: "pending",
      missing: "pending",
      fresh: "pending",
    });
    expect(api.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    const checks = await api.db.query<{ order_id: string; last_outcome: string; rechecked: boolean }>(
      `select order_id, last_outcome, next_check_at is not null as rechecked from private.checkout_expiry_checks`,
    );
    expect(checks.find((c) => c.order_id === paid)).toMatchObject({ last_outcome: "complete", rechecked: false });
    expect(checks.find((c) => c.order_id === processing)).toMatchObject({ last_outcome: "error", rechecked: true });
  });

  it("a payment intent processing at the sweep that then fails is cancelled and released by a later run", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const orderId = await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, seated);
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    const intent = await intentOf(orderId);
    intent.status = "processing";

    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ claimed: 1, failed: 1, complete: 0, released: 0 });
    expect((await orderRow(orderId)).status).toBe("pending");
    // Not due again until its back-off passes: the next run straight away claims nothing.
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ claimed: 0 });

    // The payment failed: Stripe makes the payment intent payable again (payment_intent.payment_failed: one
    // decline, below the limits, so nothing changes).
    intent.status = "requires_payment_method";
    expect((await webhook(intentEvent("payment_intent.payment_failed", orderId))).status).toBe(200);
    await api.db.query(`update private.checkout_expiry_checks set next_check_at = now() - interval '1 second' where order_id = $1`, [orderId]);
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ claimed: 1, released: 1 });
    expect(intent.status).toBe("canceled");
    expect((await orderRow(orderId)).status).toBe("failed");
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
  });

  it("a payment intent processing at the sweep that then succeeds is left to the webhook (complete, never released)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const orderId = await appOrder();
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    const intent = await intentOf(orderId);
    intent.status = "processing";
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ claimed: 1, failed: 1 });
    intent.status = "succeeded";
    await api.db.query(`update private.checkout_expiry_checks set next_check_at = now() - interval '1 second' where order_id = $1`, [orderId]);
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ claimed: 1, complete: 1, released: 0 });
    expect((await webhook(intentEvent("payment_intent.succeeded", orderId))).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
  });
});

// ---------------------------------------------------------------------------
// The webhook
// ---------------------------------------------------------------------------

describe("payment_intent.succeeded / payment_intent.canceled", () => {
  it("succeeded: fulfilled (paid, tickets, the payment intent recorded, the ticket email queued); a redelivery changes nothing", async () => {
    const orderId = await appOrder();
    expect((await webhook(intentEvent("payment_intent.succeeded", orderId))).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({
      status: "paid",
      tickets: 2,
      stripe_payment_intent_id: "pi_test_app_1",
      buyer_email: "fan@example.com",
    });
    const jobs = await api.db.query(`select kind from private.email_outbox where order_id = $1`, [orderId]);
    expect(jobs).toEqual([{ kind: "ticket_email" }]);
    const [{ sold }] = await api.db.query<{ sold: number }>(`select quantity_sold as sold from public.ticket_types where event_id = $1 and id = 'ga'`, [event.eventId]);
    expect(sold).toBe(2);

    expect((await webhook(intentEvent("payment_intent.succeeded", orderId, {}, "evt_pi_again"))).status).toBe(200);
    expect((await orderRow(orderId)).tickets).toBe(2);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect((await payment(orderId)).body).toStrictEqual({ status: "done" });
  });

  it("canceled: a pending general admission order fails", async () => {
    const orderId = await appOrder();
    await webhook(intentEvent("payment_intent.canceled", orderId));
    expect((await orderRow(orderId)).status).toBe("failed");
  });

  it("seated: succeeded sells the held seats; canceled releases them", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const seats = (seatIds: string[]) => ({ seats: { mapVersion: seated.seating!.version, seatIds }, ...APP });
    const sold = await appOrder(seats(["A1"]), seated);
    const dropped = await appOrder(seats(["A2"]), seated, await newMember());
    await webhook(intentEvent("payment_intent.succeeded", sold));
    await webhook(intentEvent("payment_intent.canceled", dropped, {}, "evt_pi_2"));
    const states = await seatStates(api, seated.eventId);
    expect([states.A1, states.A2]).toEqual([`sold:${sold}`, "free"]);
    expect((await orderRow(dropped)).status).toBe("failed");
  });

  it.each([
    ["a different amount", { amount_received: BASKET_TOTAL - 1 }, "amountChargedCents", BASKET_TOTAL - 1],
    ["a different currency", { currency: "usd" }, "currency", "usd"],
  ] as const)("paid with %s: nothing issued, failed, an amount_mismatch exception, refunded in full once", async (_name, overrides, field, value) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    await webhook(intentEvent("payment_intent.succeeded", orderId, overrides));
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", tickets: 0, stripe_payment_intent_id: "pi_test_app_1", stripe_refund_id: "re_test_1" });
    expect(await exceptions()).toEqual([{ kind: "amount_mismatch", order_id: orderId }]);
    const [details] = await api.db.query<{ details: Record<string, unknown> }>(`select details from private.payment_exceptions`);
    expect(details.details[field]).toBe(value);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: "pi_test_app_1", reverse_transfer: true, refund_application_fee: true, metadata: { orderId, reason: "amount_mismatch" } },
      { idempotencyKey: `failed-order-refund-${orderId}` },
    );
    // Redelivered: the failed-order path, which sees the refund on record.
    await webhook(intentEvent("payment_intent.succeeded", orderId, overrides, "evt_pi_again"));
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
  });

  it("paid for an order that already failed (closed at its deadline): refunded in full, no tickets", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    await payment(orderId);
    expect((await orderRow(orderId)).status).toBe("failed");
    await webhook(intentEvent("payment_intent.succeeded", orderId));
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", tickets: 0, stripe_payment_intent_id: "pi_test_app_1", stripe_refund_id: "re_test_1" });
    expect(api.stripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: "pi_test_app_1", metadata: { orderId, reason: "paid_after_order_failed" } }),
      { idempotencyKey: `failed-order-refund-${orderId}` },
    );
  });

  it("oversold (the last tickets went first): refunded in full, and a redelivery retries a failed refund", async () => {
    const orderId = await appOrder();
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available - 1 where event_id = $1 and id = 'ga'`, [event.eventId]);
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await webhook(intentEvent("payment_intent.succeeded", orderId))).status).toBe(500);
    expect((await orderRow(orderId)).status).toBe("oversold_refund_required");
    expect((await webhook(intentEvent("payment_intent.succeeded", orderId, {}, "evt_pi_again"))).status).toBe(200);
    expect(api.stripe.refunds.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ payment_intent: "pi_test_app_1", metadata: { orderId, reason: "could_not_fulfil_after_payment" } }),
      { idempotencyKey: `oversold-refund-${orderId}` },
    );
    expect((await orderRow(orderId)).status).toBe("refunded");
  });

  it("ignored unless it's the payment intent recorded on the order its metadata names (a web checkout's, an unknown order, none)", async () => {
    // (A payment intent naming an app order that records another one, or none: its own test below.)
    // A web transfer order's payment intent carries the same metadata as an app one.
    api.delayedPayouts = true;
    const web = WEB_BASKET;
    const webOrder = (await checkout(web, { key: OTHER_KEY })).body.orderId as string;
    const appOrderId = await appOrder();
    const intent = await intentOf(appOrderId);
    const send = (object: Record<string, unknown>, type = "payment_intent.succeeded") =>
      webhook(stripeWebhookRequest({ type, id: `evt_${crypto.randomUUID()}`, data: { object } }));
    const paid = { object: "payment_intent", status: "succeeded", amount: BASKET_TOTAL, amount_received: BASKET_TOTAL, currency: "aud" };
    for (const object of [
      { ...paid, id: "pi_web_1", metadata: { orderId: webOrder, eventId: event.eventId } },
      { ...paid, id: intent.id, metadata: { orderId: `ord_${"0".repeat(32)}` } },
      { ...paid, id: intent.id, metadata: { orderId: "not-an-order" } },
      { ...paid, id: intent.id, metadata: {} },
      { ...paid, id: intent.id },
    ]) {
      expect((await send(object)).status).toBe(200);
      expect((await send(object, "payment_intent.canceled")).status).toBe(200);
    }
    expect((await orderRow(webOrder)).status).toBe("pending");
    expect((await orderRow(appOrderId)).status).toBe("pending");
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("naming our order but not the payment intent recorded on it (another one, or none): logged by reference, manual_refund_required when it succeeded", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = await appOrder();
    // A kept order whose payment intent Stripe made but whose answer was lost: none recorded.
    const made = api.stripe.paymentIntents.create.getMockImplementation()!;
    api.stripe.paymentIntents.create.mockImplementationOnce(async (params, options) => {
      await made(params, options);
      throw stripeDown();
    });
    expect((await checkout(BASKET, { key: OTHER_KEY })).status).toBe(503);
    const unrecorded = (await allOrders()).find((o) => o.id !== other)!.id;
    expect((await orderRow(unrecorded)).stripe_checkout_session_id).toBeNull();
    const send = (object: Record<string, unknown>, type: string, id: string) =>
      webhook(stripeWebhookRequest({ type, id, data: { object } }));
    const paid = { object: "payment_intent", status: "succeeded", amount: BASKET_TOTAL, amount_received: BASKET_TOTAL, currency: "aud" };

    // Cancelled: logged and ignored.
    expect((await send({ ...paid, status: "canceled", id: "pi_other", metadata: { orderId: other } }, "payment_intent.canceled", "evt_c1")).status).toBe(200);
    expect(await exceptions()).toEqual([]);
    // Succeeded: nothing issued or refunded, one manual_refund_required exception per order (a redelivery adds none).
    for (const eventId of ["evt_s1", "evt_s1_again"]) {
      expect((await send({ ...paid, id: "pi_other", metadata: { orderId: other } }, "payment_intent.succeeded", eventId)).status).toBe(200);
    }
    expect((await send({ ...paid, id: "pi_test_app_2", metadata: { orderId: unrecorded } }, "payment_intent.succeeded", "evt_s2")).status).toBe(200);

    expect(await orderRow(other)).toMatchObject({ status: "pending", tickets: 0, stripe_checkout_session_id: "pi_test_app_1" });
    expect(await orderRow(unrecorded)).toMatchObject({ status: "pending", tickets: 0, stripe_checkout_session_id: null });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    const raised = await api.db.query<{ kind: string; order_id: string; payment_intent_id: string; details: Record<string, unknown> }>(
      `select kind, order_id, payment_intent_id, details from private.payment_exceptions order by payment_intent_id`,
    );
    expect(raised).toEqual([
      { kind: "manual_refund_required", order_id: other, payment_intent_id: "pi_other", details: expect.objectContaining({ reason: "unrecorded_payment_intent", totalCents: BASKET_TOTAL }) },
      { kind: "manual_refund_required", order_id: unrecorded, payment_intent_id: "pi_test_app_2", details: expect.objectContaining({ reason: "unrecorded_payment_intent" }) },
    ]);
    const [{ alerts }] = await api.db.query<{ alerts: number }>(`select count(*)::int as alerts from private.email_outbox where kind = 'ops_alert'`);
    expect(alerts).toBe(2);

    const logged = [...error.mock.calls, ...warn.mock.calls].flat().map(String).join("\n");
    expect(logged).toContain("but another payment intent is recorded on it");
    expect(logged).toContain("but none is recorded on it");
    expect(logged).toContain("was cancelled, but another payment intent is recorded on it: ignored");
    expect(logged).not.toMatch(/ord_[0-9a-f]{32}/);
    expect(logged).not.toContain("pi_other");
    expect(logged).not.toContain("_secret_");
  });

  it("paid after its outer bound (later than a web session could have been): failed and refunded in full, never fulfilled", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(APP_PAYMENT_LATEST_MINUTES).toEqual({ generalAdmission: 33, seated: 31 });
    const orderId = await appOrder();
    // Nobody closed it (Stripe unreachable at the deadline, no sweeper): still pending, its payment intent payable.
    await age(orderId, APP_PAYMENT_LATEST_MINUTES.generalAdmission + 1);
    expect((await webhook(intentEvent("payment_intent.succeeded", orderId))).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", tickets: 0, stripe_payment_intent_id: "pi_test_app_1", stripe_refund_id: "re_test_1" });
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: "pi_test_app_1", reverse_transfer: true, refund_application_fee: true, metadata: { orderId, reason: "paid_after_order_failed" } },
      { idempotencyKey: `failed-order-refund-${orderId}` },
    );
    const [{ sold }] = await api.db.query<{ sold: number }>(`select quantity_sold as sold from public.ticket_types where event_id = $1 and id = 'ga'`, [event.eventId]);
    expect(sold).toBe(0);
    // A redelivery takes the failed-order path, which sees the refund on record.
    await webhook(intentEvent("payment_intent.succeeded", orderId, {}, "evt_pi_again"));
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("was paid in the app after its checkout closed");
    expect(logged).not.toContain(orderId);
  });

  it("seated, paid after its outer bound: the seats are released and the payment refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const orderId = await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, seated);
    await age(orderId, APP_PAYMENT_LATEST_MINUTES.seated + 1);
    await webhook(intentEvent("payment_intent.succeeded", orderId));
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", tickets: 0, stripe_refund_id: "re_test_1" });
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
  });

  it("paid past the pay deadline but within the outer bound, or in time and delivered late: fulfilled, as a session's would be", async () => {
    const withinGrace = await appOrder();
    await age(withinGrace, CHECKOUT_PAY_MINUTES + 5);
    await webhook(intentEvent("payment_intent.succeeded", withinGrace));
    expect(await orderRow(withinGrace)).toMatchObject({ status: "paid", tickets: 2 });

    // Judged by the event's own time (when Stripe took the payment), not by when the webhook arrives.
    const late = await appOrder({ ...BASKET, lineItems: [{ ticketTypeId: "vip", quantity: 1 }] });
    await age(late, 120);
    const [{ created }] = await api.db.query<{ created: number }>(
      `select extract(epoch from created_at)::bigint::int as created from public.orders where id = $1`,
      [late],
    );
    await webhook(intentEvent("payment_intent.succeeded", late, {}, "evt_pi_late", created + 10 * 60));
    expect(await orderRow(late)).toMatchObject({ status: "paid", tickets: 1 });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("payment_failed is counted: below the limits the buyer can try again in the same sheet; at the order's limit it closes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    expect((await webhook(intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }))).status).toBe(200);
    expect((await orderRow(orderId)).status).toBe("pending");
    expect((await payment(orderId)).body.status).toBe("open");
    // (Every limit and path: "declined payments" below.)
    await decline(orderId, APP_DECLINE_LIMITS.perOrder.declines - 1, "evt_more");
    expect((await orderRow(orderId)).status).toBe("failed");
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "ended" });
  });

  it("charge.refunded on a paid app order: voided, inventory released", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const orderId = await appOrder();
    await webhook(intentEvent("payment_intent.succeeded", orderId));
    await webhook(
      stripeWebhookRequest({
        type: "charge.refunded",
        id: "evt_refund_1",
        data: {
          object: {
            id: "ch_pi_test_app_1",
            object: "charge",
            payment_intent: "pi_test_app_1",
            amount_refunded: BASKET_TOTAL,
            refunded: true,
            transfer_data: { destination: "acct_test_1" },
          },
        },
      }),
    );
    expect((await orderRow(orderId)).status).toBe("refunded");
    const [{ sold }] = await api.db.query<{ sold: number }>(`select quantity_sold as sold from public.ticket_types where event_id = $1 and id = 'ga'`, [event.eventId]);
    expect(sold).toBe(0);
  });

  it("never logs the order id, the payment intent's client secret or the buyer", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const orderId = await appOrder();
    await payment(orderId);
    await webhook(intentEvent("payment_intent.succeeded", orderId, { amount_received: 1 }));
    const logged = spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join("\n");
    expect(logged).not.toContain(orderId);
    expect(logged).not.toContain("_secret_");
    expect(logged).not.toContain("fan@example.com");
    expect(logged).not.toContain("Zoë");
  });
});


// ---------------------------------------------------------------------------
// Card-testing protection: a verified member's own checkout (requireAppBuyer)
// ---------------------------------------------------------------------------

describe("an app checkout needs a verified member buying for their own email", () => {
  let limitsBefore: Awaited<ReturnType<typeof rateLimits>>;

  /** Everything a refused checkout must not have written or asked for (seated: the seats still free). */
  async function expectNothingDone(on: EventRecord = event) {
    expect(await allOrders(on.eventId)).toEqual([]);
    expect(await api.db.query(`select 1 from private.checkout_attempts`)).toEqual([]);
    expect(await rateLimits()).toEqual(limitsBefore);
    expect(api.mailDomainLookups).toEqual([]);
    expect(intentCalls()).toHaveLength(0);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    if (on.seating) expect(Object.values(await seatStates(api, on.eventId)).every((state) => state === "free")).toBe(true);
  }

  /** The general admission or seated app basket, and the event it's for. */
  async function basketFor(kind: "general admission" | "seated"): Promise<{ body: Record<string, unknown>; on: EventRecord }> {
    if (kind === "general admission") return { body: BASKET, on: event };
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    return { body: { seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, on: seated };
  }

  const refusals = [
    ["no token", 401, async () => null],
    ["a token Supabase Auth doesn't know", 401, async () => "token-unknown"],
    ["an unverified email", 403, async () => (await api.signUp({ email: APP.buyerEmail, emailVerified: false })).token],
    ["another member's (verified) email", 400, async () => (await api.signUp({ email: "someone@example.com" })).token],
  ] as const;

  describe.each([["general admission"], ["seated"]] as const)("%s", (kind) => {
    it.each(refusals)("%s: %i, nothing written and Stripe never asked", async (_label, status, tokenFor) => {
      const { body, on } = await basketFor(kind);
      const token = await tokenFor();
      limitsBefore = await rateLimits();
      const res = await checkout(body, { on, token });
      expect(res.status).toBe(status);
      if (status === 400) expect(res.body.fieldErrors).toEqual({ buyerEmail: APP_BUYER_EMAIL_MISMATCH });
      if (status === 401) expect(res.body.error).toBe("Sign in required.");
      if (status === 403) expect(res.body.error).toBe("Verify your email address first.");
      await expectNothingDone(on);
    });

    it("the account's own email in any case: made as usual", async () => {
      const { body, on } = await basketFor(kind);
      const res = await checkout({ ...body, buyerEmail: "FAN@Example.COM" }, { on });
      expect(res.status).toBe(201);
      expect(intentCalls()).toHaveLength(1);
    });

    it("a replay needs the token too: 401 without it, 400 for another member, the same order for the buyer", async () => {
      const { body, on } = await basketFor(kind);
      const first = await checkout(body, { on });
      expect(first.status).toBe(201);
      expect((await checkout(body, { on, token: null })).status).toBe(401);
      const other = await api.signUp({ email: "someone@example.com" });
      const stranger = await checkout(body, { on, token: other.token });
      expect([stranger.status, stranger.body.fieldErrors]).toEqual([400, { buyerEmail: APP_BUYER_EMAIL_MISMATCH }]);
      const again = await checkout(body, { on });
      expect([again.status, again.body.orderId]).toEqual([200, first.body.orderId]);
      expect(intentCalls()).toHaveLength(1);
    });

    it("switched off, the 503 still comes first (with or without a token)", async () => {
      const { body, on } = await basketFor(kind);
      limitsBefore = await rateLimits();
      vi.stubEnv("APP_PAYMENT_SHEET", undefined);
      expect((await checkout(body, { on, token: null })).status).toBe(503);
      expect((await checkout(body, { on })).status).toBe(503);
      await expectNothingDone(on);
    });
  });

  it("the web's checkout (no paymentUi) stays a guest checkout: no token, or anyone's, and any email", async () => {
    expect((await checkout(WEB_BASKET, { token: null })).status).toBe(201);
    const unverified = await api.signUp({ email: "someone@example.com", emailVerified: false });
    expect((await checkout({ ...WEB_BASKET, buyerEmail: "else@example.com" }, { key: OTHER_KEY, token: unverified.token })).status).toBe(201);
    expect(api.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2);
  });

  it("a free order asking for the payment sheet needs no sign-in (it ignores paymentUi)", async () => {
    const free = { lineItems: [{ ticketTypeId: "free", quantity: 1 }], paymentUi: "payment_sheet", buyerEmail: "guest@example.com" };
    const res = await checkout(free, { token: null });
    expect([res.status, res.body.status]).toEqual([202, "confirmation_sent"]);
    // Signed in as someone else: the free path's own rule (an emailed link for an address that isn't theirs).
    const other = await checkout(free, { key: OTHER_KEY });
    expect([other.status, other.body.status]).toEqual([202, "confirmation_sent"]);
    expect(intentCalls()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Card-testing protection: declined payments (APP_DECLINE_LIMITS)
// ---------------------------------------------------------------------------

describe("declined payments (payment_intent.payment_failed)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("4 declines change nothing; the 5th cancels the payment intent and fails the order; …/payment then answers closed", async () => {
    expect(APP_DECLINE_LIMITS.perOrder).toEqual({ bucket: "app_payment_declines:order", declines: 5, window: "1 hour" });
    const orderId = await appOrder();
    await decline(orderId, 4);
    expect((await orderRow(orderId)).status).toBe("pending");
    expect(api.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect((await payment(orderId)).body.status).toBe("open");

    await decline(orderId, 1, "evt_fifth");
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_test_app_1", { cancellation_reason: "abandoned" }, BUYER_STRIPE_REQUEST);
    expect((await intentOf(orderId)).status).toBe("canceled");
    expect(await orderRow(orderId)).toMatchObject({ status: "failed", tickets: 0 });
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "ended" });

    // Closed: later declines (or redeliveries) count for nothing and ask Stripe nothing.
    const counters = await declineCounters();
    await decline(orderId, 2, "evt_after");
    expect(await declineCounters()).toEqual(counters);
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
    // Keyed hashes only: one counter per order and one per account, 64 hex characters each; and the platform's.
    expect(counters.map((c) => [c.bucket, c.client_key.length, c.hits])).toEqual([
      ["app_payment_declines:account", 64, 5],
      ["app_payment_declines:order", 64, 5],
      ["app_payment_declines:platform", 64, 5],
    ]);
    expect(counters[2].client_key).toBe(PLATFORM_KEY);
  });

  it("the same event delivered again is one decline; one whose counting failed counts on its redelivery", async () => {
    const orderId = await appOrder();
    for (let i = 0; i < 6; i++) await decline(orderId, 1, "evt_same");
    expect((await declineCounters()).map((c) => [c.bucket, c.hits])).toEqual([
      ["app_payment_declines:account", 1],
      ["app_payment_declines:order", 1],
      ["app_payment_declines:platform", 1],
    ]);
    expect((await orderRow(orderId)).status).toBe("pending");

    // The database fails as it's counted: a 500, so Stripe sends it again, and then it counts.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: Deps = {
      ...api.deps,
      db: {
        query: (text, params, options) =>
          params?.[1] === APP_DECLINE_LIMITS.platform.bucket ? Promise.reject(new Error("simulated")) : api.db.query(text, params, options),
      },
    };
    const event2 = () => intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }, "evt_retry");
    expect((await runHandler(stripeWebhook, await event2(), {}, failing)).status).toBe(500);
    expect((await webhook(event2())).status).toBe(200);
    expect((await declineCounters()).filter((c) => c.bucket.endsWith(":order"))).toEqual([expect.objectContaining({ hits: 2 })]);
  });

  it("seated: the 5th decline releases the seats", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const orderId = await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1", "A2"] }, ...APP }, seated);
    await decline(orderId, 4);
    expect((await seatStates(api, seated.eventId)).A1).toBe(`held:${orderId}`);
    await decline(orderId, 1, "evt_fifth");
    const states = await seatStates(api, seated.eventId);
    expect([states.A1, states.A2]).toEqual(["free", "free"]);
    expect((await orderRow(orderId)).status).toBe("failed");
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "ended", seated: true });
  });

  it("per account, across orders: the 10th decline in a day closes its order; then no new app checkout until the window ends", async () => {
    expect(APP_DECLINE_LIMITS.perAccount).toEqual({ bucket: "app_payment_declines:account", declines: 10, window: "1 day" });
    const first = await appOrder();
    await decline(first, 4, "evt_a");
    const second = await appOrder(); // closes the first: one open app checkout per account
    expect((await orderRow(first)).status).toBe("failed");
    await decline(second, 4, "evt_b");
    const third = await appOrder();
    await decline(third, 1, "evt_c"); // 9 for the account
    expect((await orderRow(third)).status).toBe("pending");
    await decline(third, 1, "evt_c2"); // the 10th
    expect((await orderRow(third)).status).toBe("failed");

    // Over the account's limit: a new app checkout is a 429 until the window ends, nothing written (a read: no hit).
    const counters = await declineCounters();
    const orders = await allOrders();
    const refused = await checkout(BASKET, { key: crypto.randomUUID() });
    expect([refused.status, refused.body.error, refused.body.code]).toEqual([429, APP_DECLINES_LIMITED, "account_declines_limited"]);
    const retryAfter = Number(refused.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(86_400 - 120);
    expect(retryAfter).toBeLessThanOrEqual(86_400);
    expect(await declineCounters()).toEqual(counters);
    expect(await allOrders()).toEqual(orders);
    expect(intentCalls()).toHaveLength(3);
    // The web's checkout is unaffected (a guest checkout on Stripe's form).
    expect((await checkout(WEB_BASKET, { key: crypto.randomUUID() })).status).toBe(201);

    // Another account's checkout is its own.
    const other = await api.signUp({ email: "other@example.com" });
    const res = await checkout({ ...BASKET, buyerEmail: "Other@example.com" }, { key: crypto.randomUUID(), token: other.token });
    expect(res.status).toBe(201);
    await decline(res.body.orderId as string, 4, "evt_other");
    expect((await orderRow(res.body.orderId as string)).status).toBe("pending");

    // A day after the account's first decline: allowed again.
    await api.db.query(
      `update private.client_rate_limits set window_started_at = now() - interval '1 day' where bucket = 'app_payment_declines:account'`,
    );
    expect((await checkout(BASKET, { key: crypto.randomUUID() })).status).toBe(201);
  });

  it.each(["processing", "succeeded"] as const)(
    "the payment is %s when the limit is reached: Stripe refuses the cancel, nothing released, left to the webhook",
    async (status) => {
      const orderId = await appOrder();
      await decline(orderId, 4);
      // A decline delivered late: Stripe has a payment by now.
      const late = await intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }, "evt_late");
      (await intentOf(orderId)).status = status;
      expect((await webhook(late)).status).toBe(200);
      expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
      expect((await orderRow(orderId)).status).toBe("pending");
      if (status === "succeeded") {
        expect((await webhook(intentEvent("payment_intent.succeeded", orderId, {}, "evt_paid"))).status).toBe(200);
        expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
        expect(api.stripe.refunds.create).not.toHaveBeenCalled();
      } else {
        expect((await payment(orderId)).body).toStrictEqual({ status: "processing", delayed: true });
      }
    },
  );

  it("Stripe can't be asked (or refuses with a payment under way): 200, nothing released, the pay deadline closes it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    await decline(orderId, 4);
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(stripeDown());
    api.stripe.paymentIntents.retrieve.mockRejectedValueOnce(stripeDown());
    await decline(orderId, 1, "evt_down");
    expect((await orderRow(orderId)).status).toBe("pending");
    // A payment under way (3D Secure open): the cancel is refused and the read says it's still payable.
    (await intentOf(orderId)).status = "requires_action";
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(new Stripe.errors.StripeInvalidRequestError({ message: "busy", type: "invalid_request_error" }));
    await decline(orderId, 1, "evt_busy");
    expect((await orderRow(orderId)).status).toBe("pending");
    const warned = warn.mock.calls.flat().map(String).join("\n");
    expect(warned).toContain("its checkout couldn't be closed (StripeConnectionError)");
    // At the deadline it's closed as ever.
    (await intentOf(orderId)).status = "requires_payment_method";
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    expect((await payment(orderId)).body).toMatchObject({ status: "closed", reason: "time_up" });
  });

  it("ignored, uncounted: a web Checkout Session's payment intent, an unknown order, another payment intent, a settled order", async () => {
    api.delayedPayouts = true;
    const webOrder = (await checkout(WEB_BASKET, { key: OTHER_KEY })).body.orderId as string;
    const appOrderId = await appOrder();
    const paidOrder = await appOrder(BASKET, undefined, await newMember());
    expect((await webhook(intentEvent("payment_intent.succeeded", paidOrder, {}, "evt_paid"))).status).toBe(200);
    const failed = { object: "payment_intent", status: "requires_payment_method", amount: BASKET_TOTAL, currency: "aud" };
    const objects = [
      // A web transfer order's payment intent carries the same metadata as an app one.
      { ...failed, id: "pi_web_1", metadata: { orderId: webOrder, eventId: event.eventId } },
      { ...failed, id: "pi_test_app_1", metadata: { orderId: `ord_${"0".repeat(32)}` } },
      { ...failed, id: "pi_test_app_1", metadata: { orderId: "not-an-order" } },
      { ...failed, id: "pi_test_app_1", metadata: {} },
      { ...failed, id: "pi_other", metadata: { orderId: appOrderId } },
    ];
    for (const object of objects) {
      for (let i = 0; i < APP_DECLINE_LIMITS.perOrder.declines + 1; i++) {
        const res = await webhook(stripeWebhookRequest({ type: "payment_intent.payment_failed", id: `evt_${crypto.randomUUID()}`, data: { object } }));
        expect(res.status).toBe(200);
      }
    }
    await decline(paidOrder, APP_DECLINE_LIMITS.perOrder.declines + 1, "evt_paid_declined");
    expect(await declineCounters()).toEqual([]);
    expect(api.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    expect(api.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    expect((await orderRow(webOrder)).status).toBe("pending");
    expect((await orderRow(appOrderId)).status).toBe("pending");
    expect((await orderRow(paidOrder)).status).toBe("paid");
  });

  it("logs the close by short reference only: never the order id, the payment intent or the buyer's email", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const orderId = await appOrder();
    await decline(orderId, 5);
    expect((await orderRow(orderId)).status).toBe("failed");
    const logged = spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join("\n");
    expect(logged).toContain("too many declined payments in the app (on the order): checkout closed");
    expect(logged).not.toContain(orderId);
    expect(logged).not.toContain("pi_test_app_1");
    expect(logged).not.toContain(APP.buyerEmail);
  });
});

// ---------------------------------------------------------------------------
// Card-testing protection: one open app checkout per account, and how many it starts (APP_CHECKOUT_LIMITS)
// ---------------------------------------------------------------------------

describe("one open app checkout per account", () => {
  it("a new app checkout closes the account's other open ones (payment intent cancelled, order failed); nobody else's", async () => {
    const stranger = await newMember();
    const theirs = await appOrder(BASKET, undefined, stranger);
    // The fan's web checkout (a Checkout Session, guest) is never touched: only payment intents are closed.
    const web = (await checkout(WEB_BASKET, { key: crypto.randomUUID() })).body.orderId as string;
    const first = await appOrder();
    expect(api.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    // Any case of the same email is the same account.
    const second = await appOrder({ ...BASKET, buyerEmail: "FAN@example.com" });
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_test_app_2", { cancellation_reason: "abandoned" }, BUYER_STRIPE_REQUEST);
    expect((await intentOf(first)).status).toBe("canceled");
    expect((await orderRow(first)).status).toBe("failed");
    expect((await payment(first)).body).toMatchObject({ status: "closed" });
    expect((await payment(second)).body).toMatchObject({ status: "open" });
    expect((await orderRow(theirs)).status).toBe("pending");
    expect((await orderRow(web)).status).toBe("pending");
    expect(api.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    // A replay of the open one closes nothing more.
    expect(api.stripe.paymentIntents.cancel).toHaveBeenCalledTimes(1);
  });

  it("seated: the older checkout's seats are released", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const seats = (seatIds: string[]) => ({ seats: { mapVersion: seated.seating!.version, seatIds }, ...APP });
    const first = await appOrder(seats(["A1"]), seated);
    const second = await appOrder(seats(["A2"]), seated);
    const states = await seatStates(api, seated.eventId);
    expect([states.A1, states.A2]).toEqual(["free", `held:${second}`]);
    expect((await orderRow(first)).status).toBe("failed");
  });

  it("an older one Stripe already has a payment for is left to the webhook", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const first = await appOrder();
    (await intentOf(first)).status = "processing";
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(new Stripe.errors.StripeInvalidRequestError({ message: "processing", type: "invalid_request_error" }));
    await appOrder();
    expect((await orderRow(first)).status).toBe("pending");
    expect((await webhook(intentEvent("payment_intent.succeeded", first))).status).toBe(200);
    expect(await orderRow(first)).toMatchObject({ status: "paid", tickets: 2 });
  });

  it("Stripe can't be asked: the new checkout is still made, the older one left to its pay deadline, logged by reference only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = await appOrder();
    api.stripe.paymentIntents.cancel.mockRejectedValueOnce(stripeDown());
    api.stripe.paymentIntents.retrieve.mockRejectedValueOnce(stripeDown());
    const second = await appOrder();
    expect((await orderRow(first)).status).toBe("pending");
    expect((await orderRow(second)).status).toBe("pending");
    const warned = warn.mock.calls.flat().map(String).join("\n");
    expect(warned).toContain("1 of the account's other open app checkouts couldn't be closed");
    expect(warned).not.toContain(first);
    expect(warned).not.toContain(APP.buyerEmail);
  });

  it(`${APP_CHECKOUT_LIMITS.perAccount.hits} new app checkouts an hour per account: then 429 account_rate_limited, nothing written`, async () => {
    expect(APP_CHECKOUT_LIMITS.perAccount).toEqual({ bucket: "app_checkouts:account", hits: 5, window: "1 hour" });
    for (let i = 0; i < 4; i++) await appOrder();
    const fifth = await checkout(BASKET, { key: KEY });
    expect(fifth.status).toBe(201);
    const accountCheckouts = () => api.db.query(`select hits from private.client_rate_limits where bucket = 'app_checkouts:account'`);
    expect(await accountCheckouts()).toEqual([{ hits: 5 }]);
    // A replay of the open one isn't a new checkout: not counted, and still answered.
    expect((await checkout(BASKET, { key: KEY })).status).toBe(200);
    expect(await accountCheckouts()).toEqual([{ hits: 5 }]);

    const orders = await allOrders();
    const refused = await checkout(BASKET, { key: crypto.randomUUID() });
    expect([refused.status, refused.body.error, refused.body.code]).toEqual([429, APP_CHECKOUTS_LIMITED, "account_rate_limited"]);
    expect(refused.headers.get("retry-after")).toBe("3600");
    expect(await allOrders()).toEqual(orders);
    expect(intentCalls()).toHaveLength(5);
    // The open one (the fifth) is untouched by the refusal; the four before it were closed as each next one opened.
    expect((await orderRow(fifth.body.orderId as string)).status).toBe("pending");
    expect((await allOrders()).filter((o) => o.status === "pending")).toHaveLength(1);

    // Seated, too; and another account has its own.
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const seatBody = { seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP };
    const seatRefused = await checkout(seatBody, { key: crypto.randomUUID(), on: seated });
    expect([seatRefused.status, seatRefused.body.code]).toEqual([429, "account_rate_limited"]);
    expect((await seatStates(api, seated.eventId)).A1).toBe("free");
    expect((await appOrder(BASKET, undefined, await newMember())).length).toBeGreaterThan(0);
  });
});

describe("a refused app checkout doesn't use up the account's hourly limit", () => {
  const counted = () => api.db.query(`select hits from private.client_rate_limits where bucket = 'app_checkouts:account'`);
  /** Refuses the order as it's made (after the early checks), as when the last tickets or seats go meanwhile. */
  const refusing = (fn: string): Deps => ({
    ...api.deps,
    db: {
      query: (text, params, options) =>
        text.includes(fn) ? Promise.reject(new Error("simulated")) : api.db.query(text, params, options),
    },
  });
  const post = (body: Record<string, unknown>, on: EventRecord, deps: Deps) =>
    runHandler(
      createCheckout,
      new Request("https://sheltuh.test/api", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${fan.token}`, "x-forwarded-for": IP, "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify(body),
      }),
      { eventId: on.eventId },
      deps,
    );

  it("general admission and seated: only an order that was made counts, the first of the hour included", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const seatBody = { seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP };
    for (let i = 0; i < 6; i++) expect((await post(BASKET, event, refusing("create_ga_order"))).status).toBe(500);
    expect(await counted()).toEqual([]);
    await appOrder();
    expect(await counted()).toEqual([{ hits: 1 }]);
    expect((await post(seatBody, seated, refusing("hold_seats"))).status).toBe(500);
    await appOrder();
    expect(await counted()).toEqual([{ hits: 2 }]);
    expect((await post(seatBody, seated, api.deps)).status).toBe(201);
    expect(await counted()).toEqual([{ hits: 3 }]);
  });
});

describe("the platform's decline breaker (APP_DECLINE_LIMITS.platform)", () => {
  /** The platform's decline counter, as if `hits` counted declines had happened just now. */
  async function platformDeclines(hits: number) {
    await api.db.query(
      `insert into private.client_rate_limits (client_key, bucket, window_started_at, hits) values ($1, $2, now(), $3)
       on conflict (client_key, bucket) do update set hits = excluded.hits, window_started_at = excluded.window_started_at`,
      [PLATFORM_KEY, APP_DECLINE_LIMITS.platform.bucket, hits],
    );
  }

  it("the 50th decline in 10 minutes, on any accounts: new app checkouts get the 503 of paying in the app being off; ops warned once", async () => {
    expect(APP_DECLINE_LIMITS.platform).toEqual({ bucket: "app_payment_declines:platform", declines: 50, window: "10 minutes" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    const other = await appOrder(BASKET, undefined, await newMember());
    await platformDeclines(48);
    await decline(orderId, 1, "evt_49th");
    expect((await checkout(BASKET, { key: crypto.randomUUID() })).status).toBe(201);
    const open = (await allOrders()).filter((o) => o.status === "pending").map((o) => o.id);

    await decline(other, 1, "evt_50th");
    const warned = () => warn.mock.calls.flat().map(String).filter((line) => line.includes("app payment breaker tripped"));
    expect(warned()).toHaveLength(1);
    expect(warned()[0]).toContain("OPS: app payment breaker tripped: 50 declined app payments within 10 minutes");

    // Every account's new checkout, general admission and seated: the switched-off 503 (the app goes to the web).
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const stranger = await newMember();
    const limitsBefore = await rateLimits();
    for (const as of [fan, stranger]) {
      const res = await checkout({ ...BASKET, buyerEmail: as.email }, { key: crypto.randomUUID(), token: as.token });
      expect([res.status, res.body.error, res.body.fieldErrors]).toEqual([503, PAYMENT_SHEET_OFF, { paymentUi: PAYMENT_SHEET_OFF }]);
    }
    const seatRes = await checkout({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, { key: crypto.randomUUID(), on: seated });
    expect(seatRes.status).toBe(503);
    // Who's buying comes first: signed out, or someone else's email, is told that instead.
    expect((await checkout(BASKET, { key: crypto.randomUUID(), token: null })).status).toBe(401);
    expect((await checkout(BASKET, { key: crypto.randomUUID(), token: stranger.token })).status).toBe(400);
    expect(await rateLimits()).toEqual(limitsBefore);
    // Open checkouts carry on (their own limits apply); the web's checkout is unaffected.
    expect((await allOrders()).filter((o) => o.status === "pending").map((o) => o.id)).toEqual(open);
    expect((await checkout(WEB_BASKET, { key: crypto.randomUUID(), token: null })).status).toBe(201);

    // More declines in the same window: still tripped, no second warning.
    await decline(other, 1, "evt_51st");
    expect(warned()).toHaveLength(1);

    // The window over: app checkouts again.
    await api.db.query(
      `update private.client_rate_limits set window_started_at = now() - interval '10 minutes' where client_key = $1`,
      [PLATFORM_KEY],
    );
    expect((await checkout(BASKET, { key: crypto.randomUUID() })).status).toBe(201);
  });

  it("a repeat of an answered request gets the same answer, tripped or over the account's limit; a new one doesn't", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const seatBody = { seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP };
    for (const [body, on] of [[BASKET, event], [seatBody, seated]] as const) {
      const key = crypto.randomUUID();
      const first = await checkout(body, { key, on });
      expect(first.status).toBe(201);
      await platformDeclines(50);
      const again = await checkout(body, { key, on });
      expect([again.status, again.body.orderId]).toEqual([200, first.body.orderId]);
      expect((await checkout(body, { key, on, token: null })).status).toBe(401);
      expect((await checkout(body, { key: crypto.randomUUID(), on })).status).toBe(on === seated ? 409 : 503);
      await api.db.query(`delete from private.client_rate_limits where client_key = $1`, [PLATFORM_KEY]);
    }
  });

  it("counts even without the rate-limit secret (the per-order and per-account limits then fail open)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const orderId = await appOrder();
    const deps = api.deps;
    // The signature is checked with the real secret; every later read of it (rateLimitSecret) finds it missing.
    let reads = 0;
    const noSecret: Deps = {
      ...deps,
      stripeWebhookSecret: () => {
        reads += 1;
        if (reads === 1) return deps.stripeWebhookSecret();
        throw new Error("unset");
      },
    };
    const req = await intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }, "evt_nosecret");
    const res = await runHandler(stripeWebhook, req, {}, noSecret);
    expect(res.status).toBe(200);
    expect((await declineCounters()).map((c) => [c.bucket, c.hits])).toEqual([["app_payment_declines:platform", 1]]);
  });
});

// ---------------------------------------------------------------------------
// The webhook's mode check
// ---------------------------------------------------------------------------

describe("an event of the other mode (livemode isn't the secret key's)", () => {
  it.each([
    ["a live-mode event on a test key: 500, so Stripe sends it again", "test", true, 500],
    ["a test-mode event on a live key: 200, ignored", "live", false, 200],
  ] as const)("%s (nothing fulfilled, counted or closed), and no order in the log", async (_label, mode, livemode, status) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const orderId = await appOrder();
    api.stripeKeyMode = mode;
    const request = async (type: "payment_intent.succeeded" | "payment_intent.payment_failed", id: string) => {
      const signed = await intentEvent(type, orderId, {}, id);
      const event = JSON.parse(await signed.text()) as { type: string; data: { object: unknown }; id: string };
      return stripeWebhookRequest({ ...event, livemode });
    };
    for (let i = 0; i < APP_DECLINE_LIMITS.perOrder.declines; i++) {
      expect((await webhook(request("payment_intent.payment_failed", `evt_mode_declined_${i}`))).status).toBe(status);
    }
    expect((await webhook(request("payment_intent.succeeded", "evt_mode_paid"))).status).toBe(status);
    expect(await orderRow(orderId)).toMatchObject({ status: "pending", tickets: 0 });
    expect(await declineCounters()).toEqual([]);
    expect(api.stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    const warned = warn.mock.calls.flat().map(String).join("\n");
    if (status === 200) expect(warned).toContain("Stripe evt_mode_paid: a test-mode payment_intent.succeeded event was ignored: only live payments count here.");
    expect(warned).not.toContain(orderId);
  });

  it("the same mode as the key (live and live, test and test) is handled; a key whose mode can't be told checks nothing", async () => {
    for (const [mode, livemode] of [["live", true], ["test", false], [undefined, true]] as const) {
      await reset();
      api = new TestApi(api.db);
      admin = await signUpAdmin(api);
      organiser = await approvedOrganiser(api, admin);
      event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
      await enablePayouts(api, organiser.organiserId);
      fan = await api.signUp({ email: APP.buyerEmail });
      api.stripeKeyMode = mode;
      const orderId = await appOrder();
      const signed = await intentEvent("payment_intent.succeeded", orderId);
      const body = JSON.parse(await signed.text()) as { type: string; data: { object: unknown }; id: string };
      expect((await webhook(stripeWebhookRequest({ ...body, livemode }))).status).toBe(200);
      expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
    }
  });
});

// ---------------------------------------------------------------------------
// Races (real Postgres only)
// ---------------------------------------------------------------------------

describe.skipIf(!process.env.TEST_DATABASE_URL)("app checkout races (real Postgres only)", () => {
  it("the webhook racing the sweeper and the payment page at the deadline: paid once, nothing released or refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const orderId = await appOrder();
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    // Stripe has the payment (the intent succeeded) before its webhook is sent: the race is over who acts on it first.
    const paid = await intentEvent("payment_intent.succeeded", orderId);
    const results = await Promise.all([webhook(paid), runCheckoutExpiry(api.deps), payment(orderId)]);
    expect(results[0].status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("the webhook racing Back: paid once; Back answers paid or processing, never released", async () => {
    const orderId = await appOrder();
    const paid = await intentEvent("payment_intent.succeeded", orderId);
    const [, back] = await Promise.all([webhook(paid), cancel(orderId)]);
    expect(["paid", "processing"]).toContain(back.body.status);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
  });

  it("a double press (6 identical app checkouts at once): one order, one payment intent", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => checkout()));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    expect(await allOrders()).toHaveLength(1);
    expect(intentCalls()).toHaveLength(1);
  });

  it("one account's app checkouts started at once (different keys): at most one is left open", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const results = await Promise.all(Array.from({ length: 4 }, () => checkout(BASKET, { key: crypto.randomUUID() })));
    expect(results.every((r) => [201, 429].includes(r.status))).toBe(true);
    const made = results.filter((r) => r.status === 201).map((r) => r.body.orderId as string);
    expect(made.length).toBeGreaterThan(0);
    const statuses = await Promise.all(made.map(async (id) => (await orderRow(id)).status));
    expect(statuses.filter((status) => status === "pending").length).toBeLessThanOrEqual(1);
    // Every closed one's payment intent was cancelled before its order failed.
    for (const [i, id] of made.entries()) {
      if (statuses[i] === "failed") expect((await intentOf(id)).status).toBe("canceled");
    }
  });

  it("one account's app checkouts past its hourly limit at once: no more than the limit are made", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const results = await Promise.all(Array.from({ length: 8 }, () => checkout(BASKET, { key: crypto.randomUUID() })));
    expect(results.filter((r) => r.status === 201).length).toBeLessThanOrEqual(APP_CHECKOUT_LIMITS.perAccount.hits);
    expect(results.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(8 - APP_CHECKOUT_LIMITS.perAccount.hits);
    expect(intentCalls().length).toBeLessThanOrEqual(APP_CHECKOUT_LIMITS.perAccount.hits);
  });

  it("seated: Back racing payment_intent.canceled and the sweeper releases the seats once, without a deadlock", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const orderId = await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1", "A2"] }, ...APP }, seated);
    await age(orderId, CHECKOUT_PAY_MINUTES + 1);
    const canceled = await intentEvent("payment_intent.canceled", orderId);
    const [back, hook] = await Promise.all([cancel(orderId), webhook(canceled), runCheckoutExpiry(api.deps)]);
    expect([back.status, hook.status]).toEqual([200, 200]);
    expect((await orderRow(orderId)).status).toBe("failed");
    const states = await seatStates(api, seated.eventId);
    expect([states.A1, states.A2]).toEqual(["free", "free"]);
    // Someone else can hold them straight away.
    expect((await appOrder({ seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] }, ...APP }, seated)).length).toBeGreaterThan(0);
  });

  it("two deliveries of payment_intent.succeeded at once: tickets issued once", async () => {
    const orderId = await appOrder();
    const [first, second] = [
      await intentEvent("payment_intent.succeeded", orderId, {}, "evt_a"),
      await intentEvent("payment_intent.succeeded", orderId, {}, "evt_b"),
    ];
    const results = await Promise.all([webhook(first), webhook(second)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await orderRow(orderId)).toMatchObject({ status: "paid", tickets: 2 });
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });
  it.each([["general admission"], ["seated"]] as const)(
    "%s: the decline limit's close racing payment_intent.succeeded: paid exactly once, nothing released or refunded",
    async (kind) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "info").mockImplementation(() => {});
      let orderId: string;
      let seatedOn: EventRecord | undefined;
      if (kind === "seated") {
        ({ event: seatedOn } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } }));
        orderId = await appOrder({ seats: { mapVersion: seatedOn.seating!.version, seatIds: ["A1"] }, ...APP }, seatedOn);
      } else {
        orderId = await appOrder();
      }
      await decline(orderId, 4);
      // The 5th decline was sent before the buyer's next card went through; both are delivered at once.
      const fifth = await intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }, "evt_fifth");
      const sixth = await intentEvent("payment_intent.payment_failed", orderId, { status: "requires_payment_method" }, "evt_sixth");
      const paid = await intentEvent("payment_intent.succeeded", orderId, {}, "evt_paid");
      const results = await Promise.all([webhook(fifth), webhook(paid), webhook(sixth)]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      const row = await orderRow(orderId);
      expect(row).toMatchObject({ status: "paid", tickets: kind === "seated" ? 1 : 2 });
      expect(api.stripe.refunds.create).not.toHaveBeenCalled();
      if (seatedOn) expect((await seatStates(api, seatedOn.eventId)).A1).toBe(`sold:${orderId}`);
    },
  );
});
