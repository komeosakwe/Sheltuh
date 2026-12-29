import { createHash } from "node:crypto";
import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clientKey } from "@/lib/server/client-key";
import { CHECKOUT_ATTEMPT, CHECKOUT_LIMITS, checkoutFingerprint, STRIPE_SESSION_REQUEST } from "@/lib/server/checkout-attempts";
import { EMAIL_DOMAIN_LOOKUP_LIMIT } from "@/lib/server/email-domain";
import { drainEmailOutbox } from "@/lib/server/email-outbox";
import { orderAccessToken } from "@/lib/server/order-access";
import {
  CHECKOUT_RATE_LIMITS,
  cancelPendingOrder,
  createCheckout,
  GA_CHECKOUT_SESSION_MINUTES,
  SEAT_HOLD_LIMITS,
  stripeWebhook,
} from "@/lib/server/handlers/orders";
import type { EventRecord } from "@/lib/server/types";
import {
  embeddedSession,
  expectSessionPaymentOptions,
  NO_CLIENT_IP,
  OPS_ALERT_EMAIL,
  sessionAmount,
  stripeWebhookRequest,
  TestApi,
  WEBHOOK_SECRET,
} from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// Paid checkout idempotency and abuse controls
// (supabase/migrations/20261109000400_checkout_attempts.sql, lib/server/checkout-attempts.ts;
// docs/architecture.md, "Checkout idempotency").

const KEY = "6f0d7a52-3b1c-4e8f-9a2d-1c5b7e9f0a11";
const OTHER_KEY = "0b9e4c3a-8d7f-4a6b-b5c4-d3e2f1a0b9c8";
const IP = "203.0.113.7";
const OTHER_IP = "198.51.100.20";

const TICKETS = [
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 50 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 5 },
];

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

/**
 * Stripe's idempotency, as far as these tests need it: one embedded session
 * (an id and a client secret, no URL) per idempotency key (a key's later
 * calls get the first one's session).
 * `failNext`: the next call throws, before Stripe made anything (`refused`:
 * an API error; `unreachable`: no connection) or after (`lost`: the session
 * was made, the answer never arrived).
 */
function fakeStripeSessions() {
  const sessions = new Map<string, ReturnType<typeof embeddedSession>>();
  let made = 0;
  let next: "refused" | "unreachable" | "lost" | "idempotency" | undefined;
  let gate: Promise<void> | undefined;
  api.stripe.checkout.sessions.create.mockImplementation(async (_params: unknown, options?: { idempotencyKey?: string }) => {
    const mode = next;
    next = undefined;
    if (gate) await gate;
    if (mode === "refused") throw new Stripe.errors.StripeAPIError({ message: "Something went wrong.", statusCode: 500 });
    if (mode === "idempotency") {
      // Stripe's real wording quotes the key, and with it the order id.
      throw new Stripe.errors.StripeIdempotencyError({
        message: `Keys for idempotent requests can only be used with the same parameters they were first used with. Try using a key other than '${options?.idempotencyKey}' if you meant to execute a different request.`,
        type: "idempotency_error",
        statusCode: 400,
      });
    }
    if (mode === "unreachable") throw new Stripe.errors.StripeConnectionError({ message: "connect ECONNREFUSED" });
    const key = options?.idempotencyKey;
    let session = key ? sessions.get(key) : undefined;
    if (!session) {
      made += 1;
      session = embeddedSession(`cs_test_${made}`);
      if (key) sessions.set(key, session);
    }
    if (mode === "lost") {
      throw new Stripe.errors.StripeConnectionError({ message: "Request aborted due to timeout being reached (15000ms)" });
    }
    return session;
  });
  return {
    made: () => made,
    failNext(mode: "refused" | "unreachable" | "lost" | "idempotency") {
      next = mode;
    },
    /** Holds every Stripe call until the returned function is called. */
    hold() {
      let open!: () => void;
      gate = new Promise<void>((resolve) => (open = resolve));
      return () => {
        gate = undefined;
        open();
      };
    },
  };
}

let stripe: ReturnType<typeof fakeStripeSessions>;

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
  stripe = fakeStripeSessions();
  // Requests without a client IP log that they were refused.
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const BASKET = { lineItems: [{ ticketTypeId: "ga", quantity: 2 }], buyerEmail: "Fan@Example.com" };

function checkout(
  body: Record<string, unknown> = BASKET,
  /** `ip`: the client IP header (call()'s default when left out; null for none). */
  options: { key?: string | null; ip?: string | null; on?: EventRecord } = {},
) {
  const key = options.key === undefined ? KEY : options.key;
  return api.call(createCheckout, {
    params: { eventId: (options.on ?? event).eventId },
    body,
    headers: {
      ...(key !== null ? { "idempotency-key": key } : {}),
      ...(options.ip === null ? NO_CLIENT_IP : options.ip ? { "x-forwarded-for": options.ip } : {}),
    },
  });
}

/** Binds every checkout attempt to no client, as one made by a request without a client key was. */
async function unbindAttempts() {
  await api.db.query(`update private.checkout_attempts set client_key = null`);
}

async function orders(eventId = event.eventId) {
  return api.db.query<{ id: string; status: string; stripe_checkout_session_id: string | null }>(
    `select id, status::text as status, stripe_checkout_session_id from public.orders where event_id = $1 order by created_at, id`,
    [eventId],
  );
}

async function attempts() {
  return api.db.query<{ idempotency_key: string; status: string; order_id: string | null; lease_token: string | null }>(
    `select idempotency_key::text, status, order_id, lease_token::text from private.checkout_attempts order by created_at`,
  );
}

const createCalls = () => api.stripe.checkout.sessions.create.mock.calls;

/** What a paid checkout answers: our payment page (the client secret is read there, never sent here). */
const payPage = (orderId: string) => `/checkout/pay?order=${orderId}`;

/**
 * The per-minute paid GA checkout limit (CHECKOUT_RATE_LIMITS.paidCheckout, 10 a minute) as if a minute had
 * passed, so a test can go past it to reach the per-10-minute limits.
 */
async function nextMinute() {
  await api.db.query(
    `update private.client_rate_limits set window_started_at = now() - interval '61 seconds' where bucket = $1`,
    [CHECKOUT_RATE_LIMITS.paidCheckout.bucket],
  );
}

describe("the same Idempotency-Key and basket", () => {
  it("a lost response's retry gets the same order and session (200), with no second order or Stripe call", async () => {
    const first = await checkout(BASKET, { ip: IP });
    expect(first.status).toBe(201);
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    expect(first.body).toEqual({
      url: payPage(first.body.orderId as string),
      orderId: first.body.orderId,
      // The order access token, for this client only (lib/server/order-access.ts).
      orderAccess: orderAccessToken(first.body.orderId as string, WEBHOOK_SECRET),
      ticketsHeld: true,
    });

    const again = await checkout({ ...BASKET, buyerEmail: " fan@example.com " }, { ip: IP }); // the same email, normalised
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.headers.get("cache-control")).toBe("private, no-store");

    expect(createCalls()).toHaveLength(1);
    expect(await orders()).toEqual([{ id: first.body.orderId, status: "pending", stripe_checkout_session_id: "cs_test_1" }]);
    expect(await attempts()).toEqual([{ idempotency_key: KEY, status: "open", order_id: first.body.orderId, lease_token: null }]);
  });

  it("Stripe is asked with a per-order idempotency key, a 15-second timeout and one network retry", async () => {
    const res = await checkout();
    expect(STRIPE_SESSION_REQUEST).toEqual({ timeout: 15_000, maxNetworkRetries: 1 });
    expect(createCalls()[0][1]).toEqual({ idempotencyKey: `checkout-session-${res.body.orderId}`, timeout: 15_000, maxNetworkRetries: 1 });
    // An embedded session, as without a key (tests/server/order-payment.test.ts).
    const params = createCalls()[0][0];
    expect(params).toMatchObject({ ui_mode: "embedded_page", client_reference_id: res.body.orderId });
    expect(params).not.toHaveProperty("success_url");
    expect(params).not.toHaveProperty("cancel_url");
    expectSessionPaymentOptions(params);
  });

  it("a double click (two identical requests at once): one order and one session; the other is told to wait, then replays", async () => {
    const open = stripe.hold();
    const results = [checkout(BASKET, { ip: IP }), checkout(BASKET, { ip: IP })];
    const early = await Promise.race(results);
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: "checkout_in_progress", retryAfterSeconds: 2 });
    expect(early.body.error).toMatch(/still being set up/);
    expect(early.headers.get("retry-after")).toBe("2");
    open();
    const [a, b] = await Promise.all(results);
    const done = [a, b].find((r) => r.status === 201)!;
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(createCalls()).toHaveLength(1);
    expect(await orders()).toHaveLength(1);

    const retried = await checkout(BASKET, { ip: IP });
    expect(retried.status).toBe(200);
    expect(retried.body).toEqual(done.body);
  });

  it("a replay from another client: 409 checkout_other_client with no URL or order id; the attempt is untouched", async () => {
    const first = await checkout(BASKET, { ip: IP });
    expect(first.status).toBe(201);
    const [before] = await api.db.query(`select * from private.checkout_attempts`);
    for (const ip of [OTHER_IP, "2001:db8:aa:bb::1", undefined]) {
      const res = await checkout(BASKET, { ip });
      expect([res.status, res.body.code]).toEqual([409, "checkout_other_client"]);
      expect(res.body.error).toBe("This checkout was started from another connection. Start a new checkout.");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(first.body.orderId as string);
      expect(text).not.toContain("/checkout/pay");
      expect(text).not.toContain("_secret_");
      expect(res.body).not.toHaveProperty("url");
      expect(res.body).not.toHaveProperty("orderId");
      // Nor the order access token: it goes only to the client that started the checkout.
      expect(text).not.toContain(first.body.orderAccess as string);
      expect(res.body).not.toHaveProperty("orderAccess");
    }
    expect(createCalls()).toHaveLength(1);
    expect(await api.db.query(`select * from private.checkout_attempts`)).toEqual([before]);
    // Its own client still gets the replay.
    const mine = await checkout(BASKET, { ip: IP });
    expect([mine.status, mine.body]).toEqual([200, first.body]);
  });

  it("an attempt bound to no client (made without a client key) is replayed without a client IP, without the order access token; one with an IP is another client", async () => {
    const first = await checkout();
    expect(first.status).toBe(201);
    // The new attempt's answer carries it, as always.
    expect(first.body.orderAccess).toBe(orderAccessToken(first.body.orderId as string, WEBHOOK_SECRET));
    await unbindAttempts();
    const replay = await checkout(BASKET, { ip: null });
    expect(replay.status).toBe(200);
    // Bound to no client, the replay could reach anyone else without one who has the key: the order, never its token.
    const { orderAccess, ...rest } = first.body;
    expect(replay.body).toEqual(rest);
    expect(JSON.stringify(replay.body)).not.toContain(orderAccess as string);
    expect((await checkout(BASKET, { ip: IP })).body.code).toBe("checkout_other_client");
  });

  it("a request without a client IP that misses the first look is refused before the row lock: no second order or session", async () => {
    const first = await checkout();
    await unbindAttempts();
    const query = api.db.query.bind(api.db);
    vi.spyOn(api.db, "query").mockImplementation(((sql: string, params?: unknown[]) =>
      sql.includes("checkout_attempt_state(a, $2, $3)") ? Promise.resolve([]) : query(sql, params)) as typeof api.db.query);
    const late = await checkout(BASKET, { ip: null });
    expect([late.status, late.body.code]).toEqual([503, "client_limits_unavailable"]);
    expect(JSON.stringify(late.body)).not.toContain(first.body.orderId as string);
    expect((await orders()).map((o) => o.id)).toEqual([first.body.orderId]);
    expect(createCalls()).toHaveLength(1);
  });

  it("under the row lock too (begin_checkout_attempt, when the first look missed): other_client, and completed worded from the order", async () => {
    const first = await checkout(BASKET, { ip: IP });
    // The first look (peekCheckoutAttempt) sees nothing, as for a request that read just before the first one committed.
    const query = api.db.query.bind(api.db);
    vi.spyOn(api.db, "query").mockImplementation(((sql: string, params?: unknown[]) =>
      sql.includes("checkout_attempt_state(a, $2, $3)") ? Promise.resolve([]) : query(sql, params)) as typeof api.db.query);

    const other = await checkout(BASKET, { ip: OTHER_IP });
    expect([other.status, other.body.code]).toEqual([409, "checkout_other_client"]);
    expect(JSON.stringify(other.body)).not.toContain(first.body.orderId as string);

    await query(`update public.orders set status = 'refunded' where id = $1`, [first.body.orderId]);
    const refunded = await checkout(BASKET, { ip: IP });
    expect([refunded.status, refunded.body.code]).toEqual([409, "checkout_completed"]);
    expect(refunded.body.error).toMatch(/refunded, so it has no tickets/);

    // And an in-progress answer from there carries the lease's time left (1 second: not the default of 2).
    await query(
      `update private.checkout_attempts set status = 'in_progress', lease_token = gen_random_uuid(), lease_expires_at = now() + interval '500 milliseconds'`,
    );
    const busy = await checkout(BASKET, { ip: IP });
    expect([busy.status, busy.body.code]).toEqual([409, "checkout_in_progress"]);
    expect(busy.body.retryAfterSeconds).toBe(1);
    expect(createCalls()).toHaveLength(1);
  });

  it("no key: every request makes its own order and session, as before; a malformed key is a 400 that writes nothing", async () => {
    expect((await checkout(BASKET, { key: null })).status).toBe(201);
    expect((await checkout(BASKET, { key: null })).status).toBe(201);
    expect(createCalls()).toHaveLength(2);
    expect(await orders()).toHaveLength(2);

    // Only random (v4) UUIDs: not the nil UUID, another version, or another variant.
    const nil = "00000000-0000-0000-0000-000000000000";
    const v1 = "6f0d7a52-3b1c-1e8f-9a2d-1c5b7e9f0a11";
    const otherVariant = "6f0d7a52-3b1c-4e8f-7a2d-1c5b7e9f0a11";
    for (const bad of ["", "not-a-uuid", `${KEY}x`, nil, v1, otherVariant]) {
      const res = await checkout(BASKET, { key: bad });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_idempotency_key");
    }
    expect(await orders()).toHaveLength(2);
    // Any case is the same key.
    expect((await checkout(BASKET, { key: KEY.toUpperCase() })).status).toBe(201);
    expect((await checkout(BASKET, { key: KEY })).status).toBe(200);
  });
});

describe("a key reused for something else", () => {
  it("a different basket, buyer, tracking code or event: 422 idempotency_key_reused, nothing written", async () => {
    const first = await checkout();
    const other = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS, title: "Other Gig" });
    for (const [body, on] of [
      [{ ...BASKET, lineItems: [{ ticketTypeId: "ga", quantity: 3 }] }, event],
      [{ ...BASKET, lineItems: [{ ticketTypeId: "ga", quantity: 2 }, { ticketTypeId: "vip", quantity: 1 }] }, event],
      [{ ...BASKET, buyerEmail: "someone@example.com" }, event],
      [{ lineItems: BASKET.lineItems }, event],
      [{ ...BASKET, trackingCode: "abcd2345" }, event],
      [BASKET, other],
    ] as const) {
      const res = await checkout(body, { on });
      expect([res.status, res.body.code]).toEqual([422, "idempotency_key_reused"]);
    }
    expect(createCalls()).toHaveLength(1);
    expect(await orders(other.eventId)).toEqual([]);
    expect((await attempts()).map((a) => a.order_id)).toEqual([first.body.orderId]);
  });

  it("the fingerprint is a hash of the canonical basket: order-insensitive, never the email itself", () => {
    const base = { kind: "ga" as const, eventId: event.eventId, buyerEmail: "fan@example.com", trackingCode: null };
    const a = checkoutFingerprint({ ...base, lines: [{ ticketTypeId: "ga", quantity: 1 }, { ticketTypeId: "vip", quantity: 2 }] });
    const b = checkoutFingerprint({ ...base, lines: [{ ticketTypeId: "vip", quantity: 2 }, { ticketTypeId: "ga", quantity: 1 }] });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(checkoutFingerprint({ ...base, kind: "seated", lines: [], seats: { mapVersion: 1, seatIds: ["B2", "A1"] } })).toBe(
      checkoutFingerprint({ ...base, kind: "seated", lines: [], seats: { mapVersion: 1, seatIds: ["A1", "B2"] } }),
    );
    expect(checkoutFingerprint({ ...base, kind: "seated", lines: [], seats: { mapVersion: 2, seatIds: ["A1"] } })).not.toBe(
      checkoutFingerprint({ ...base, kind: "seated", lines: [], seats: { mapVersion: 1, seatIds: ["A1"] } }),
    );
  });
});

describe("the fingerprint and the buyer's name", () => {
  const base = { kind: "ga" as const, eventId: "11111111-1111-4111-8111-111111111111", buyerEmail: "Fan@Example.com ", trackingCode: null, lines: [{ ticketTypeId: "ga", quantity: 1 }] };
  const legacy = (extra: unknown[] = []) =>
    createHash("sha256")
      .update(JSON.stringify(["checkout/v1", "ga", base.eventId, [["ga", 1]], null, "fan@example.com", null, ...extra]), "utf8")
      .digest("hex");

  it("a basket without a name (or with 0 support) hashes exactly as before names existed, so an old attempt still replays", () => {
    expect(checkoutFingerprint(base)).toBe(legacy());
    expect(checkoutFingerprint({ ...base, buyerName: null, supportCents: 0 })).toBe(legacy());
    expect(checkoutFingerprint({ ...base, supportCents: 500 })).toBe(legacy([500]));
  });

  it("a name changes the hash, a different one changes it again, and it is never in the clear or readable as support", () => {
    const named = checkoutFingerprint({ ...base, buyerName: "Zoë Smith" });
    expect(named).not.toBe(checkoutFingerprint(base));
    expect(named).not.toBe(checkoutFingerprint({ ...base, buyerName: "Zoe Smith" }));
    expect(named).toBe(checkoutFingerprint({ ...base, buyerName: "Zoë Smith" }));
    expect(named).not.toContain("Zo");
    expect(checkoutFingerprint({ ...base, supportCents: 500, buyerName: "A" })).not.toBe(checkoutFingerprint({ ...base, supportCents: 500 }));
  });

  it("the app's payment sheet is hashed only when asked for (tagged, after the name), so a web basket hashes as before", () => {
    expect(checkoutFingerprint({ ...base, paymentUi: null })).toBe(legacy());
    expect(checkoutFingerprint({ ...base, paymentUi: "payment_sheet" })).toBe(legacy([{ paymentUi: "payment_sheet" }]));
    expect(checkoutFingerprint({ ...base, buyerName: "A", paymentUi: "payment_sheet" })).toBe(
      legacy([{ buyerName: "A" }, { paymentUi: "payment_sheet" }]),
    );
    expect(checkoutFingerprint({ ...base, buyerName: "A", paymentUi: "payment_sheet" })).not.toBe(checkoutFingerprint({ ...base, buyerName: "A" }));
  });

  it("the same key sent again in the other payment mode (web form, app sheet): 422, and Stripe is never asked for the other kind", async () => {
    const app = { ...BASKET, buyerName: "Zoë Smith", paymentUi: "payment_sheet" };
    const first = await checkout({ ...BASKET, buyerName: "Zoë Smith" });
    expect(first.status).toBe(201);
    const crossed = await checkout(app);
    expect([crossed.status, crossed.body.code]).toEqual([422, "idempotency_key_reused"]);
    expect(api.stripe.paymentIntents.create).not.toHaveBeenCalled();
    expect(createCalls()).toHaveLength(1);
    expect(await orders()).toHaveLength(1);
  });

  it("a replay with another name is a 422 idempotency_key_reused; the same name replays the same order", async () => {
    const send = (buyerName: string | undefined) => checkout({ ...BASKET, ...(buyerName ? { buyerName } : {}) });
    const first = await send("Zoë Smith");
    expect(first.status).toBe(201);
    const again = await send("  Zoë   Smith ");
    expect(again.status).toBe(200);
    expect(again.body.orderId).toBe(first.body.orderId);
    for (const other of ["Zoe Smith", undefined]) {
      const res = await send(other);
      expect([res.status, res.body.code]).toEqual([422, "idempotency_key_reused"]);
    }
    const rows = await api.db.query(`select buyer_name from public.orders`);
    expect(rows).toEqual([{ buyer_name: "Zoë Smith" }]);
  });
});

describe("after the checkout ended", () => {
  it("cancelled (Back from Stripe): 409 checkout_expired, so the client starts a new checkout", async () => {
    const first = await checkout();
    expect((await api.call(cancelPendingOrder, { params: { sessionId: first.body.orderId }, method: "POST" })).body.status).toBe(
      "released",
    );
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "checkout_expired"]);
    expect(res.body.error).toMatch(/Start a new checkout/);
    expect(createCalls()).toHaveLength(1);
    // A new key is a new checkout.
    expect((await checkout(BASKET, { key: OTHER_KEY })).status).toBe(201);
  });

  it("the session expired (or the webhook said so): 409 checkout_expired", async () => {
    const first = await checkout();
    await api.db.query(`update private.checkout_attempts set session_expires_at = now() - interval '1 second'`);
    expect((await checkout()).body.code).toBe("checkout_expired");
    await api.db.query(`update private.checkout_attempts set session_expires_at = now() + interval '1 day'`);
    expect((await checkout()).status).toBe(200);
    const expired = stripeWebhookRequest({
      type: "checkout.session.expired",
      data: { object: { id: "cs_test_1", object: "checkout.session", client_reference_id: first.body.orderId } },
    });
    expect((await api.send(stripeWebhook, expired)).status).toBe(200);
    expect((await checkout()).body.code).toBe("checkout_expired");
  });

  it("paid: 409 checkout_completed (derived from the order; begin_checkout_attempt records it when it gets there)", async () => {
    const first = await checkout();
    await api.db.query(`update public.orders set status = 'paid' where id = $1`, [first.body.orderId]);
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "checkout_completed"]);
    expect(createCalls()).toHaveLength(1);
    // Under the row lock (a request that passed the first look just before the payment landed).
    const [attempt] = await api.db.query<{ fingerprint: string; client_key: string }>(
      `select fingerprint, client_key from private.checkout_attempts`,
    );
    const [begun] = await api.db.query<{ result: string }>(
      `select result from private.begin_checkout_attempt($1, $2::uuid, 'ga', $3, $4, gen_random_uuid(), '90 seconds',
         '10 minutes', $5, 20, 60, 600, '10 minutes', 10, '1 minute')`,
      [event.eventId, KEY, attempt.fingerprint, `ord_${"0".repeat(32)}`, attempt.client_key],
    );
    expect(begun.result).toBe("completed");
    expect((await attempts())[0]).toMatchObject({ status: "completed", lease_token: null });
    expect((await checkout()).body.error).toBe("This checkout is already complete. Check your email for your tickets.");
  });

  it("checkout_completed is worded truthfully when the order has no tickets: refunded, or being refunded after selling out", async () => {
    const first = await checkout();
    const orderId = first.body.orderId as string;
    await api.db.query(`update public.orders set status = 'oversold_refund_required' where id = $1`, [orderId]);
    const beingRefunded = await checkout();
    expect([beingRefunded.status, beingRefunded.body.code]).toEqual([409, "checkout_completed"]);
    expect(beingRefunded.body.error).toMatch(/being refunded in full/);
    expect(beingRefunded.body.error).not.toMatch(/email|your tickets/);

    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [orderId]);
    const refunded = await checkout();
    expect([refunded.status, refunded.body.code]).toEqual([409, "checkout_completed"]);
    expect(refunded.body.error).toMatch(/refunded, so it has no tickets/);
    expect(refunded.body.error).not.toMatch(/email|your tickets\./);
    expect(refunded.body).not.toHaveProperty("orderId");
  });
});

describe("Stripe failures and retries", () => {
  it("no answer from Stripe (the session was made, the answer lost): 503, the order kept; the retry gets the same session through Stripe's idempotency", async () => {
    stripe.failNext("lost");
    const first = await checkout();
    expect(first.status).toBe(503);
    expect(first.body).toMatchObject({ code: "payment_provider_unavailable" });
    expect(first.headers.get("retry-after")).toBe("2");
    const [kept] = await orders();
    expect(kept).toMatchObject({ status: "pending", stripe_checkout_session_id: null });
    expect(await attempts()).toEqual([{ idempotency_key: KEY, status: "failed", order_id: kept.id, lease_token: null }]);

    const retry = await checkout();
    expect(retry.status).toBe(201);
    // A reused order is a replay, bound to this client: its retry gets the order access token.
    expect(retry.body).toEqual({
      url: payPage(kept.id),
      orderId: kept.id,
      ticketsHeld: true,
      orderAccess: orderAccessToken(kept.id, WEBHOOK_SECRET),
    });
    expect(stripe.made()).toBe(1); // Stripe made one session in all
    expect(await orders()).toEqual([{ id: kept.id, status: "pending", stripe_checkout_session_id: "cs_test_1" }]);
    // The same order, so the same idempotency key and the very same parameters.
    const [[params1, options1], [params2, options2]] = createCalls();
    expect(options1).toEqual({ idempotencyKey: `checkout-session-${kept.id}`, ...STRIPE_SESSION_REQUEST });
    expect(options2).toEqual(options1);
    expect(params2).toEqual(params1);
    // expires_at is fixed by the order (an hour after it was made), not the call, so the retry's parameters match.
    const before = Date.now();
    expect(params1.expires_at * 1000 - before).toBeGreaterThan((GA_CHECKOUT_SESSION_MINUTES - 1) * 60_000);
    expect(params1.expires_at * 1000 - before).toBeLessThanOrEqual(GA_CHECKOUT_SESSION_MINUTES * 60_000);
  });

  it("a reused order's 201 carries the order access token only for a client with a key, as a replay does", async () => {
    // With a client IP: the attempt is this client's, so its retry gets the token.
    stripe.failNext("lost");
    expect((await checkout(BASKET, { ip: IP })).status).toBe(503);
    const mine = await checkout(BASKET, { ip: IP });
    expect(mine.status).toBe(201);
    expect(mine.body.orderAccess).toBe(orderAccessToken(mine.body.orderId as string, WEBHOOK_SECRET));

    // Another client retrying it gets nothing about it.
    const OTHER_KEY = crypto.randomUUID();
    stripe.failNext("lost");
    expect((await checkout(BASKET, { key: OTHER_KEY, ip: IP })).status).toBe(503);
    const other = await checkout(BASKET, { key: OTHER_KEY, ip: OTHER_IP });
    expect([other.status, other.body.code]).toEqual([409, "checkout_other_client"]);
    expect(other.body).not.toHaveProperty("orderAccess");

    // So is a request without a client IP.
    const anyone = await checkout(BASKET, { key: OTHER_KEY, ip: null });
    expect([anyone.status, anyone.body.code]).toEqual([409, "checkout_other_client"]);

    // A kept order bound to no client (made before checkouts needed a client key): its retry without a client IP
    // is refused, as it would reuse the order with no per-client limit. The order stays for a retry with one.
    await unbindAttempts();
    const refused = await checkout(BASKET, { key: OTHER_KEY, ip: null });
    expect([refused.status, refused.body.code]).toEqual([503, "client_limits_unavailable"]);
    expect(createCalls()).toHaveLength(3);
    expect((await orders()).filter((o) => o.status === "pending")).toHaveLength(2);
  });

  it("Stripe unreachable (nothing made): the retry makes the session for the same order", async () => {
    stripe.failNext("unreachable");
    expect((await checkout()).status).toBe(503);
    const retry = await checkout();
    expect(retry.status).toBe(201);
    expect(stripe.made()).toBe(1);
    expect(await orders()).toHaveLength(1);
  });

  it("a Stripe API error: 500, the order released; a retry with the same key makes a new order (a new Stripe key)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stripe.failNext("refused");
    expect((await checkout()).status).toBe(500);
    const [failed] = await orders();
    expect(failed.status).toBe("failed");
    expect((await attempts())[0]).toMatchObject({ status: "failed", lease_token: null });

    const retry = await checkout();
    expect(retry.status).toBe(201);
    expect(retry.body.orderId).not.toBe(failed.id);
    expect((await orders()).map((o) => o.status)).toEqual(["failed", "pending"]);
    const keys = createCalls().map(([, options]) => options.idempotencyKey);
    expect(keys).toEqual([`checkout-session-${failed.id}`, `checkout-session-${retry.body.orderId}`]);
  });

  it("a Stripe error quoting our idempotency key is logged by type and code only: never the order id", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    stripe.failNext("idempotency");
    const res = await checkout();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Something went wrong." });
    const [order] = await orders();
    const logged = error.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("Stripe refused the Checkout Session (StripeIdempotencyError/400)");
    expect(logged).not.toContain(order.id);
    expect(logged).not.toMatch(/ord_[0-9a-f]{32}/);
    expect(logged).not.toContain("Keys for idempotent requests");
  });

  it("a retry after the reuse window makes a new order and fails the kept one", async () => {
    stripe.failNext("unreachable");
    await checkout();
    await api.db.query(`update public.orders set created_at = now() - interval '11 minutes'`);
    const retry = await checkout();
    expect(retry.status).toBe(201);
    const rows = await orders();
    expect(rows.map((o) => o.status).sort()).toEqual(["failed", "pending"]);
    expect(rows.find((o) => o.status === "pending")!.id).toBe(retry.body.orderId);
  });

  it("a kept order priced at an older booking fee: the retry ends it (409 checkout_expired) without calling Stripe; a new press pays today's fee", async () => {
    stripe.failNext("unreachable");
    expect((await checkout()).status).toBe(503);
    const [kept] = await orders();
    // Two A$30 buyer-pays tickets as priced before October 2026 (4% + A$0.50 = A$1.70 each); today's fee is
    // 6% + A$0.50 = A$2.30 each, so the fee lines lib/fees.ts now prices total A$64.60, not the stored A$63.40.
    await api.db.query(
      `update public.orders set buyer_fee_cents = 340, total_cents = 6340, application_fee_cents = 340 where id = $1`,
      [kept.id],
    );

    const retry = await checkout();
    expect(retry.status).toBe(409);
    expect(retry.body).toMatchObject({ code: "checkout_expired" });
    expect(createCalls()).toHaveLength(1); // only the first, unanswered call: nothing was sent for the old order
    expect(await orders()).toEqual([{ id: kept.id, status: "failed", stripe_checkout_session_id: null }]);
    expect(await attempts()).toEqual([{ idempotency_key: KEY, status: "failed", order_id: kept.id, lease_token: null }]);

    // The client's next press is a new attempt (a new key): a new order at today's fee, charged exactly its total.
    const fresh = await checkout(BASKET, { key: OTHER_KEY });
    expect(fresh.status).toBe(201);
    const [row] = await api.db.query<{ buyer_fee_cents: number; total_cents: number; application_fee_cents: number }>(
      `select buyer_fee_cents, total_cents, application_fee_cents from public.orders where id = $1`,
      [fresh.body.orderId],
    );
    expect(row).toEqual({ buyer_fee_cents: 460, total_cents: 6460, application_fee_cents: 460 });
    const [params] = createCalls()[1];
    const charged = params.line_items.reduce(
      (sum: number, item: { price_data: { unit_amount: number }; quantity: number }) =>
        sum + item.price_data.unit_amount * item.quantity,
      0,
    );
    expect(charged).toBe(6460);
  });

  it("a request that died mid-way (its lease lapsed): a retry takes over; until then it's in progress", async () => {
    // A lease nobody finished: as if the request was killed after making the order.
    stripe.failNext("unreachable");
    await checkout();
    await api.db.query(
      `update private.checkout_attempts set status = 'in_progress', lease_token = gen_random_uuid(), lease_expires_at = now() + interval '30 seconds'`,
    );
    expect((await checkout()).body.code).toBe("checkout_in_progress");
    await api.db.query(`update private.checkout_attempts set lease_expires_at = now() - interval '1 second'`);
    const retry = await checkout();
    expect(retry.status).toBe(201);
    expect(await orders()).toHaveLength(1);
  });
});

describe("general admission paid checkout limits", () => {
  it("20 per event and 60 in all per client, an alert (never a refusal) past 600 per event, per 10 minutes", () => {
    expect(CHECKOUT_LIMITS).toEqual({ perClient: { event: 20, allEvents: 60 }, perEventAlert: 600, window: "10 minutes" });
  });

  it("20 new checkouts per event from one client, then 429 client_rate_limited writing nothing; replays don't count", async () => {
    const keys = Array.from({ length: CHECKOUT_LIMITS.perClient.event }, () => crypto.randomUUID());
    for (const [i, key] of keys.entries()) {
      // Past the per-minute limit (10) only by waiting a minute: these limits are per 10 minutes.
      if (i > 0 && i % CHECKOUT_RATE_LIMITS.paidCheckout.hits === 0) await nextMinute();
      expect((await checkout(BASKET, { key, ip: IP })).status).toBe(201);
    }
    // Replays of an open checkout aren't new checkouts.
    expect((await checkout(BASKET, { key: keys[0], ip: IP })).status).toBe(200);

    await nextMinute();
    const over = await checkout(BASKET, { key: KEY, ip: IP });
    expect(over.status).toBe(429);
    expect(over.body.code).toBe("client_rate_limited");
    // The per-10-minute limit's wording, not the per-minute one's, and its window.
    expect(over.body.error).toBe("You've started a lot of checkouts in the last few minutes. Wait a few minutes, then try again.");
    expect(over.headers.get("retry-after")).toBe("600");
    expect(await orders()).toHaveLength(20);
    expect(await attempts()).toHaveLength(20); // the refused key wasn't recorded
    // The buyer email's domain was looked up for each new checkout and the refused one (it's checked before
    // the limits, on its own allowance: lib/server/email-domain.ts), never for the replay.
    expect(api.mailDomainLookups).toHaveLength(21);
    const hits = await api.db.query<{ bucket: string; hits: number }>(
      `select bucket, hits from private.client_rate_limits where client_key = $1 and bucket <> $2 order by bucket`,
      [clientKey(IP, WEBHOOK_SECRET), EMAIL_DOMAIN_LOOKUP_LIMIT.bucket],
    );
    expect(hits).toEqual([
      { bucket: "checkouts", hits: 20 },
      { bucket: `checkouts:${event.eventId}`, hits: 20 },
      // The per-minute counter as the 20th left it: the refused one's hit was rolled back with the rest, and
      // the replay never took one.
      { bucket: CHECKOUT_RATE_LIMITS.paidCheckout.bucket, hits: 10 },
    ]);
    // Another client still gets through.
    expect((await checkout(BASKET, { key: OTHER_KEY, ip: OTHER_IP })).status).toBe(201);
  });

  it("10 a minute per client, taken in the attempt: the 11th is a 429 with the per-minute wording that writes nothing at all", async () => {
    const keys = Array.from({ length: CHECKOUT_RATE_LIMITS.paidCheckout.hits }, () => crypto.randomUUID());
    for (const key of keys) expect((await checkout(BASKET, { key, ip: IP })).status).toBe(201);
    const over = await checkout(BASKET, { key: KEY, ip: IP });
    expect([over.status, over.body.code]).toEqual([429, "client_rate_limited"]);
    expect(over.body.error).toBe("You've started a lot of checkouts in the last minute. Wait a minute, then try again.");
    expect(over.headers.get("retry-after")).toBe("60");
    // No attempt row, no order, no Stripe call, and no hit in any checkout bucket for the refusal.
    expect(await attempts()).toHaveLength(10);
    expect(await orders()).toHaveLength(10);
    expect(createCalls()).toHaveLength(10);
    // Only the email's DNS lookup counted for the refused one, on its own allowance (lib/server/email-domain.ts).
    expect(api.mailDomainLookups).toHaveLength(11);
    const hits = await api.db.query<{ bucket: string; hits: number }>(
      `select bucket, hits from private.client_rate_limits where client_key = $1 and bucket <> $2 order by bucket`,
      [clientKey(IP, WEBHOOK_SECRET), EMAIL_DOMAIN_LOOKUP_LIMIT.bucket],
    );
    expect(hits).toEqual([
      { bucket: "checkouts", hits: 10 },
      { bucket: `checkouts:${event.eventId}`, hits: 10 },
      { bucket: CHECKOUT_RATE_LIMITS.paidCheckout.bucket, hits: 10 },
    ]);
  });

  it("only a new order spends the per-minute limit: replays, in-progress answers and a reused order don't", async () => {
    const minuteHits = async () =>
      (
        await api.db.query<{ hits: number }>(`select hits from private.client_rate_limits where client_key = $1 and bucket = $2`, [
          clientKey(IP, WEBHOOK_SECRET),
          CHECKOUT_RATE_LIMITS.paidCheckout.bucket,
        ])
      )[0]?.hits ?? 0;
    // A double click: one new order, the twin told to wait.
    const open = stripe.hold();
    const results = [checkout(BASKET, { ip: IP }), checkout(BASKET, { ip: IP })];
    await Promise.race(results);
    open();
    expect((await Promise.all(results)).map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await minuteHits()).toBe(1);
    // Replays.
    for (let i = 0; i < 3; i++) expect((await checkout(BASKET, { ip: IP })).status).toBe(200);
    expect(await minuteHits()).toBe(1);
    // Stripe didn't answer; the retry with the same key reuses the kept order.
    stripe.failNext("unreachable");
    expect((await checkout(BASKET, { key: OTHER_KEY, ip: IP })).status).toBe(503);
    expect(await minuteHits()).toBe(2);
    const retry = await checkout(BASKET, { key: OTHER_KEY, ip: IP });
    expect(retry.status).toBe(201);
    expect(await minuteHits()).toBe(2);
    expect(await orders()).toHaveLength(2);
  });

  it("60 across events per client: 429 client_rate_limited on any event", async () => {
    await api.db.query(
      `insert into private.client_rate_limits (client_key, bucket, window_started_at, hits) values ($1, 'checkouts', now(), 60)`,
      [clientKey(IP, WEBHOOK_SECRET)],
    );
    const res = await checkout(BASKET, { ip: IP });
    expect([res.status, res.body.code]).toEqual([429, "client_rate_limited"]);
    expect(await orders()).toEqual([]);
  });

  it("past 600 per event across clients: every buyer is still served, and one ops alert is queued per event per window", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await api.db.query(
      `insert into private.event_rate_limits (event_id, bucket, window_started_at, hits) values ($1, 'checkouts', now(), 600)`,
      [event.eventId],
    );
    const surgeJobs = () =>
      api.db.query<{ status: string }>(`select status from private.email_outbox where kind = 'ops_alert' and ops_event_id = $1`, [
        event.eventId,
      ]);
    // Over the threshold: served (201), and the first one queues the alert.
    const first = await checkout(BASKET, { ip: IP });
    expect(first.status).toBe(201);
    expect(await surgeJobs()).toEqual([{ status: "pending" }]);
    expect(warn).toHaveBeenCalledWith(`Checkout surge on event ${event.eventId}: over its alert threshold; an ops alert was queued.`);
    // More over the threshold, from other clients: served too, no second alert in the window.
    expect((await checkout(BASKET, { key: OTHER_KEY, ip: OTHER_IP })).status).toBe(201);
    expect((await checkout(BASKET, { key: crypto.randomUUID(), ip: "192.0.2.1" })).status).toBe(201);
    expect(await surgeJobs()).toEqual([{ status: "pending" }]);
    // The per-client limits still count as usual.
    const [hits] = await api.db.query<{ hits: number }>(
      `select hits from private.client_rate_limits where client_key = $1 and bucket = 'checkouts'`,
      [clientKey(IP, WEBHOOK_SECRET)],
    );
    expect(hits.hits).toBe(1);

    // Straight after the response: emailed to OPS_ALERT_EMAIL with the event's title and id, nothing about clients.
    await api.runDeferred();
    expect(await surgeJobs()).toEqual([{ status: "sent" }]);
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
    const [message] = api.sendEmail.mock.calls[0];
    expect(message.to).toBe(OPS_ALERT_EMAIL);
    expect(message.subject).toBe(`Sheltüh ops alert: Checkout surge for ${event.title}`);
    expect(message.text).toContain(`Event: ${event.title}\nEvent id: ${event.eventId}`);
    expect(message.text).toContain("More than 600 new paid checkouts");
    expect(message.text).toContain("Nobody was refused");
    for (const ip of [IP, OTHER_IP, clientKey(IP, WEBHOOK_SECRET)]) expect(message.text).not.toContain(ip);

    // The next window: another alert.
    await api.db.query(`update private.event_rate_limits set window_started_at = now() - interval '11 minutes' where event_id = $1`, [
      event.eventId,
    ]);
    await api.db.query(`update private.event_rate_limits set hits = 601, window_started_at = now() where event_id = $1 and bucket = 'checkouts'`, [
      event.eventId,
    ]);
    expect((await checkout(BASKET, { key: crypto.randomUUID(), ip: IP })).status).toBe(201);
    expect((await surgeJobs()).map((j) => j.status).sort()).toEqual(["pending", "sent"]);
  });

  it("surge alerts are capped at 10 a day platform-wide, apart from the payment exceptions' 20", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await api.db.query(
      `insert into private.platform_rate_limits (bucket, window_started_at, hits) values ('ops_alerts_checkout_surge', now(), 10)`,
    );
    await api.db.query(
      `insert into private.event_rate_limits (event_id, bucket, window_started_at, hits) values ($1, 'checkouts', now(), 600)`,
      [event.eventId],
    );
    expect((await checkout(BASKET, { ip: IP })).status).toBe(201);
    expect(await api.db.query(`select 1 from private.email_outbox where kind = 'ops_alert'`)).toEqual([]);
    // The payment exceptions' own allowance is untouched.
    expect(await api.db.query(`select bucket from private.platform_rate_limits where bucket = 'ops_alerts'`)).toEqual([]);
    expect(await drainEmailOutbox(api.deps, { kind: "ops_alert" })).toMatchObject({ claimed: 0 });
  });

  it("refuses without a client IP (503, logged without request details): nothing is written, Stripe isn't called", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await checkout(BASKET, { ip: null });
    expect(res.status).toBe(503);
    expect(res.body).toStrictEqual({
      code: "client_limits_unavailable",
      error: "This isn't available right now. Please try again in a few minutes.",
    });
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(warn).toHaveBeenCalledWith("A paid checkout without a client IP header: refused, as its per-client limit can't be applied.");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(KEY);
    expect(await api.db.query(`select * from private.client_rate_limits`)).toEqual([]);
    expect(await api.db.query(`select * from private.event_rate_limits`)).toEqual([]);
    expect(await attempts()).toEqual([]);
    expect(await orders()).toEqual([]);
    expect(createCalls()).toHaveLength(0);
  });

  it("refusals decided before the order (sold out, bad input) take nothing", async () => {
    expect((await checkout({ lineItems: [{ ticketTypeId: "vip", quantity: 6 }] }, { ip: IP })).status).toBe(409);
    expect((await checkout({ lineItems: [{ ticketTypeId: "nope", quantity: 1 }] }, { ip: IP })).status).toBe(400);
    expect(await api.db.query(`select * from private.client_rate_limits`)).toEqual([]);
    expect(await attempts()).toEqual([]);
  });
});

describe("seated checkout", () => {
  let seated: EventRecord;

  beforeEach(async () => {
    ({ event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Seat Hall" } }));
  });

  const seats = (seatIds: string[]) => ({ seats: { mapVersion: seated.seating!.version, seatIds } });
  const seatedCheckout = (body = seats(["A1", "A2"]), options: { key?: string; ip?: string | null } = {}) =>
    checkout(body, { on: seated, key: options.key, ip: options.ip });

  it("a replay of an attempt bound to no client has no order access token: from the first look, and from the look after the seat check", async () => {
    const first = await seatedCheckout();
    expect(first.status).toBe(201);
    expect(first.body.orderAccess).toBe(orderAccessToken(first.body.orderId as string, WEBHOOK_SECRET));
    const withoutToken = { ...first.body };
    delete withoutToken.orderAccess;
    await unbindAttempts();

    const replay = await seatedCheckout(seats(["A1", "A2"]), { ip: null });
    expect([replay.status, replay.body]).toEqual([200, withoutToken]);

    // The first look misses (as for a request that read just before the first one committed): its own seats look
    // taken, and the second look's replay answers.
    const query = api.db.query.bind(api.db);
    let missed = false;
    vi.spyOn(api.db, "query").mockImplementation(((sql: string, params?: unknown[]) => {
      if (!missed && sql.includes("checkout_attempt_state(a, $2, $3)")) {
        missed = true;
        return Promise.resolve([]);
      }
      return query(sql, params);
    }) as typeof api.db.query);
    const late = await seatedCheckout(seats(["A1", "A2"]), { ip: null });
    expect(missed).toBe(true);
    expect([late.status, late.body]).toEqual([200, withoutToken]);
    expect(createCalls()).toHaveLength(1);
  });

  it("a double click holds the seats once and makes one session; a retry gets the same order, hold and session", async () => {
    const open = stripe.hold();
    const results = [seatedCheckout(seats(["A1", "A2"]), { ip: IP }), seatedCheckout(seats(["A1", "A2"]), { ip: IP })];
    const early = await Promise.race(results);
    expect(early.body.code).toBe("checkout_in_progress");
    open();
    const done = (await Promise.all(results)).find((r) => r.status === 201)!;
    expect(Object.keys(done.body).sort()).toEqual(["holdExpiresAt", "orderAccess", "orderId", "url"]);
    expect(createCalls()).toHaveLength(1);
    expect((await orders(seated.eventId)).map((o) => o.id)).toEqual([done.body.orderId]);
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: `held:${done.body.orderId}`, A2: `held:${done.body.orderId}` });

    // The retry isn't refused for seats its own order holds.
    const retry = await seatedCheckout(seats(["A2", "A1"]), { ip: IP });
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(done.body);
    // One hold attempt counted for the client (the per-visitor hold limit), one hold for the event.
    const [client] = await api.db.query<{ hits: number }>(
      `select hits from private.client_rate_limits where client_key = $1 and bucket = $2`,
      [clientKey(IP, WEBHOOK_SECRET), `seat_holds:${seated.eventId}`],
    );
    expect(client.hits).toBe(1);
    const [eventWide] = await api.db.query<{ hits: number }>(
      `select hits from private.event_rate_limits where event_id = $1 and bucket = 'seat_holds'`,
      [seated.eventId],
    );
    expect(eventWide.hits).toBe(1);
    // General admission's checkout buckets aren't touched by seats.
    expect(await api.db.query(`select * from private.client_rate_limits where bucket like 'checkouts%'`)).toEqual([]);
  });

  it("no answer from Stripe: the order fails and its holds are released at once (the client never got its id); a retry with the same key holds the seats again", async () => {
    stripe.failNext("lost"); // Stripe made the session, but the answer never arrived
    const first = await seatedCheckout();
    expect(first.status).toBe(503);
    expect(first.body).toMatchObject({ code: "payment_provider_unavailable" });
    expect(first.body).not.toHaveProperty("orderId");
    const [released] = await orders(seated.eventId);
    expect(released).toMatchObject({ status: "failed", stripe_checkout_session_id: null });
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: "free", A2: "free" });
    expect((await attempts())[0]).toMatchObject({ status: "failed", lease_token: null });

    const retry = await seatedCheckout();
    expect(retry.status).toBe(201);
    expect(retry.body.orderId).not.toBe(released.id);
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: `held:${retry.body.orderId}`, A2: `held:${retry.body.orderId}` });
    // A new order, so a new Stripe idempotency key: the orphan session of the released order is never used.
    expect(createCalls().map(([, options]) => options.idempotencyKey)).toEqual([
      `checkout-session-${released.id}`,
      `checkout-session-${retry.body.orderId}`,
    ]);
    const [, [params2]] = createCalls();
    const before = Date.now();
    expect(params2.expires_at * 1000 - before).toBeGreaterThan(30 * 60_000);
    expect(params2.expires_at * 1000 - before).toBeLessThanOrEqual(SEAT_HOLD_LIMITS.stripeSessionMinutes * 60_000);
  });

  it("a payment that still arrives for the released order is refunded in full; its seats stay with whoever holds them", async () => {
    stripe.failNext("lost");
    expect((await seatedCheckout()).status).toBe(503);
    const [released] = await orders(seated.eventId);
    // Someone else holds the seats now.
    const other = await seatedCheckout(seats(["A1", "A2"]), { key: OTHER_KEY, ip: OTHER_IP });
    expect(other.status).toBe(201);

    const paid = stripeWebhookRequest({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_1",
          object: "checkout.session",
          client_reference_id: released.id,
          ...(await sessionAmount(api.db, released.id)),
          payment_status: "paid",
          payment_intent: "pi_late_seats",
          customer_details: { email: "fan@example.com" },
        },
      },
    });
    expect((await api.send(stripeWebhook, paid)).status).toBe(200);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: "pi_late_seats", reverse_transfer: true, refund_application_fee: true }),
      { idempotencyKey: `failed-order-refund-${released.id}` },
    );
    expect((await orders(seated.eventId)).find((o) => o.id === released.id)?.status).toBe("failed");
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: `held:${other.body.orderId}`, A2: `held:${other.body.orderId}` });
    expect(await api.db.query(`select 1 from public.tickets where order_id = $1`, [released.id])).toEqual([]);
  });

  it("an order kept by a request that died (its lease lapsed) is reused only within 15 seconds of its creation", async () => {
    expect(CHECKOUT_ATTEMPT.seatedReuseWithin).toBe("15 seconds");
    // As if the request was killed after holding the seats, before Stripe answered.
    const dieAfterHold = async (key: string, ageSeconds: number) => {
      stripe.failNext("unreachable");
      expect((await seatedCheckout(seats(["A1", "A2"]), { key })).status).toBe(503);
      const [order] = (await orders(seated.eventId)).slice(-1);
      // Undo the release, as a dead request never got that far, and lapse its lease.
      await api.db.query(`update public.orders set status = 'pending', created_at = now() - $2::interval where id = $1`, [
        order.id,
        `${ageSeconds} seconds`,
      ]);
      await api.db.query(
        `update public.event_seats set hold_order_id = $1, hold_expires_at = now() + interval '30 minutes'
          where event_id = $2 and id in ('A1', 'A2')`,
        [order.id, seated.eventId],
      );
      await api.db.query(
        `update private.checkout_attempts set status = 'in_progress', lease_token = gen_random_uuid(),
           lease_expires_at = now() - interval '1 second' where idempotency_key = $1::uuid`,
        [key],
      );
      return order.id;
    };

    const young = await dieAfterHold(KEY, 10);
    const reused = await seatedCheckout(seats(["A1", "A2"]), { key: KEY });
    expect(reused.status).toBe(201);
    expect(reused.body.orderId).toBe(young);

    await api.call(cancelPendingOrder, { params: { sessionId: young }, method: "POST" });
    const older = await dieAfterHold(OTHER_KEY, 20);
    const fresh = await seatedCheckout(seats(["A1", "A2"]), { key: OTHER_KEY });
    expect(fresh.status).toBe(201);
    expect(fresh.body.orderId).not.toBe(older);
    expect((await orders(seated.eventId)).find((o) => o.id === older)?.status).toBe("failed");
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: `held:${fresh.body.orderId}`, A2: `held:${fresh.body.orderId}` });
  });

  it("a retry after the minute: the old order's seats are released and held again by a new order", async () => {
    stripe.failNext("unreachable");
    expect((await seatedCheckout()).status).toBe(503);
    const [old] = await orders(seated.eventId);
    await api.db.query(`update public.orders set created_at = now() - interval '2 minutes' where id = $1`, [old.id]);
    const retry = await seatedCheckout();
    expect(retry.status).toBe(201);
    expect(retry.body.orderId).not.toBe(old.id);
    expect((await orders(seated.eventId)).map((o) => [o.id, o.status])).toEqual([
      [old.id, "failed"],
      [retry.body.orderId, "pending"],
    ]);
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: `held:${retry.body.orderId}`, A2: `held:${retry.body.orderId}` });
  });

  it("a Stripe API error releases the holds at once; the same key then holds them again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stripe.failNext("refused");
    expect((await seatedCheckout()).status).toBe(500);
    expect(await seatStates(api, seated.eventId)).toMatchObject({ A1: "free", A2: "free" });
    expect((await seatedCheckout()).status).toBe(201);
  });

  it("a different seat with the same key: 422", async () => {
    await seatedCheckout();
    const res = await seatedCheckout(seats(["A1", "A3"]));
    expect([res.status, res.body.code]).toEqual([422, "idempotency_key_reused"]);
  });
});

describe("retention (purge_operational_data)", () => {
  it("deletes attempts 2 days old, first failing an order one kept pending with no session; keeps recent ones", async () => {
    const RECENT_KEY = crypto.randomUUID();
    stripe.failNext("unreachable");
    await checkout(); // kept pending, no session
    const open = await checkout(BASKET, { key: OTHER_KEY });
    const recent = await checkout(BASKET, { key: RECENT_KEY });
    await api.db.query(
      `update private.checkout_attempts set created_at = now() - interval '2 days 1 minute' where idempotency_key <> $1`,
      [RECENT_KEY],
    );
    const [kept] = await orders();
    const [counts] = await api.db.query<{ checkout_attempts_deleted: number }>(
      `select checkout_attempts_deleted from private.purge_operational_data()`,
    );
    expect(counts.checkout_attempts_deleted).toBe(2);
    expect((await attempts()).map((a) => a.idempotency_key)).toEqual([RECENT_KEY]);
    // Only the order no session was ever recorded for is failed; the others are left to Stripe's webhooks.
    const statuses = Object.fromEntries((await orders()).map((o) => [o.id, o.status]));
    expect(statuses).toEqual({ [kept.id]: "failed", [open.body.orderId]: "pending", [recent.body.orderId]: "pending" });
    const [again] = await api.db.query<{ checkout_attempts_deleted: number }>(
      `select checkout_attempts_deleted from private.purge_operational_data()`,
    );
    expect(again.checkout_attempts_deleted).toBe(0);
  });
});

// Real concurrency: only a real server (PGlite is one connection). Run with
// TEST_DATABASE_URL (see CLAUDE.md, "Quality gates").
describe.skipIf(!process.env.TEST_DATABASE_URL)("under concurrency (real Postgres only)", () => {
  it("10 identical requests at once: one order, one Stripe call; the rest wait (409) or replay (200)", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => checkout(BASKET, { ip: IP })));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.every((s) => s === 201 || s === 200 || s === 409)).toBe(true);
    expect(createCalls()).toHaveLength(1);
    expect(await orders()).toHaveLength(1);
    // Only the one new checkout counted.
    const [hits] = await api.db.query<{ hits: number }>(
      `select hits from private.client_rate_limits where client_key = $1 and bucket = 'checkouts'`,
      [clientKey(IP, WEBHOOK_SECRET)],
    );
    expect(hits.hits).toBe(1);
  });

  it("with 15 of the event's 20 used, 10 different checkouts at once from one client: exactly 5 made, 5 refused, no deadlock", async () => {
    // 10 at once stay within the per-minute limit (10), so the per-10-minute one decides.
    await api.db.query(
      `insert into private.client_rate_limits (client_key, bucket, window_started_at, hits) values ($1, $2, now(), 15)`,
      [clientKey(IP, WEBHOOK_SECRET), `checkouts:${event.eventId}`],
    );
    const results = await Promise.all(
      Array.from({ length: 10 }, () => checkout(BASKET, { key: crypto.randomUUID(), ip: IP })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.body?.code === "client_rate_limited")).toHaveLength(5);
    expect(await orders()).toHaveLength(5);
    expect(await attempts()).toHaveLength(5);
    const [hits] = await api.db.query<{ hits: number }>(
      `select hits from private.client_rate_limits where client_key = $1 and bucket = $2`,
      [clientKey(IP, WEBHOOK_SECRET), `checkouts:${event.eventId}`],
    );
    expect(hits.hits).toBe(CHECKOUT_LIMITS.perClient.event); // each refusal's hit was rolled back
  });

  it("seated: 6 identical requests at once hold the seats once", async () => {
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } });
    const body = { seats: { mapVersion: seated.seating!.version, seatIds: ["A1"] } };
    const results = await Promise.all(Array.from({ length: 6 }, () => checkout(body, { on: seated })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    expect(results.filter((r) => r.body?.code === "seats_unavailable")).toEqual([]);
    expect(await orders(seated.eventId)).toHaveLength(1);
    expect(createCalls()).toHaveLength(1);
  });
});
