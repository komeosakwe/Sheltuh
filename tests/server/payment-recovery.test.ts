import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { runCheckoutExpiryCron } from "@/lib/server/handlers/checkout-expiry";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { adminResolvePaymentException } from "@/lib/server/handlers/payment-exceptions";
import { RECOVERY_STRIPE_REQUEST } from "@/lib/server/handlers/payment-recovery";
import { orderReference } from "@/lib/server/order-reference";
import type { EventRecord } from "@/lib/server/types";
import { CRON_SECRET, embeddedSession, OPS_ALERT_EMAIL, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Payments nobody comes back to by themselves (docs/architecture.md, "Payment
// checks and alerts"; lib/server/handlers/payment-recovery.ts).

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;
let spies: MockInstance[];

const TICKETS = [{ id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 1 }];

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  await enablePayouts(api, organiser.organiserId);
  let sessions = 0;
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_${++sessions}`));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function checkout() {
  const res = await api.call(createCheckout, {
    params: { eventId: event.eventId },
    body: { lineItems: [{ ticketTypeId: "vip", quantity: 1 }] },
  });
  expect(res.status).toBe(201);
  return res.body.orderId as string;
}

const paidSession = async (orderId: string, paymentIntent: string) => ({
  id: `cs_${orderId}`,
  object: "checkout.session",
  client_reference_id: orderId,
  ...(await sessionAmount(api.db, orderId)),
  status: "complete",
  payment_status: "paid",
  payment_intent: paymentIntent,
  customer_details: { email: "buyer@example.com" },
});

async function deliver(orderId: string, paymentIntent: string) {
  const object = await paidSession(orderId, paymentIntent);
  return api.send(stripeWebhook, stripeWebhookRequest({ id: `evt_${paymentIntent}`, type: "checkout.session.completed", data: { object } }));
}

/** Two orders for the last ticket: the second is charged but can't be fulfilled once its payment arrives. */
async function lastTicketTwice() {
  const [first, second] = [await checkout(), await checkout()];
  expect((await deliver(first, "pi_first")).status).toBe(200);
  return second;
}

const statusOf = async (orderId: string) =>
  (await api.db.query<{ status: string }>(`select status::text as status from public.orders where id = $1`, [orderId]))[0].status;

const exceptions = () =>
  api.db.query<{ kind: string; status: string; order_id: string; reason: string }>(
    `select kind, status, order_id, details ->> 'reason' as reason from private.payment_exceptions order by created_at, id`,
  );

const alertEmails = () => api.sendEmail.mock.calls.map(([message]) => message).filter((message) => message.to === OPS_ALERT_EMAIL);

const age = (orderId: string, interval: string) =>
  api.db.query(`update public.orders set created_at = created_at - $2::interval where id = $1`, [orderId, interval]);

/** One cron run, as if the hourly checks were due again. */
async function cron() {
  await api.db.query(`delete from private.platform_rate_limits where bucket = 'stuck_refunds'`);
  const res = await api.call(runCheckoutExpiryCron, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  expect(res.status).toBe(200);
  await api.runDeferred();
}

const logged = () => spies.flatMap((spy) => spy.mock.calls.flat().map(String)).join("\n");

const refused = () =>
  new Stripe.errors.StripeInvalidRequestError({
    message: "This charge can't be refunded.",
    type: "invalid_request_error",
    code: "charge_disputed",
    statusCode: 400,
  });
const stripeDown = () => new Stripe.errors.StripeConnectionError({ message: "connection refused" });

describe("an automatic refund Stripe refuses", () => {
  it("is flagged for a manual refund and alerted once, however often Stripe redelivers, and never again once resolved", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValue(refused());
    expect((await deliver(second, "pi_second")).status).toBe(500);
    await api.runDeferred();
    expect((await deliver(second, "pi_second")).status).toBe(500);
    await api.runDeferred();

    expect(await exceptions()).toEqual([
      { kind: "manual_refund_required", status: "open", order_id: second, reason: "refund_refused" },
    ]);
    expect(alertEmails()).toHaveLength(1);
    expect(alertEmails()[0].text).toContain(orderReference(second));
    expect(alertEmails()[0].text).not.toContain(second);
    expect(await statusOf(second)).toBe("oversold_refund_required");
    expect(logged()).not.toContain(second);
    expect(logged()).not.toContain("pi_second");

    const [{ id }] = await api.db.query<{ id: string }>(`select id from private.payment_exceptions`);
    const resolved = await api.call(adminResolvePaymentException, {
      token: admin.token,
      params: { exceptionId: id },
      body: { note: "Refunded by bank transfer." },
    });
    expect(resolved.status).toBe(200);
    expect((await deliver(second, "pi_second")).status).toBe(500);
    await api.runDeferred();
    expect(await exceptions()).toHaveLength(1);
    expect(alertEmails()).toHaveLength(1);
  });

  it("the same for a payment on an order that had already failed", async () => {
    const orderId = await checkout();
    await api.db.query(`update public.orders set status = 'failed' where id = $1`, [orderId]);
    api.stripe.refunds.create.mockRejectedValue(refused());
    expect((await deliver(orderId, "pi_late")).status).toBe(500);
    expect((await deliver(orderId, "pi_late")).status).toBe(500);
    expect(await exceptions()).toEqual([
      { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "refund_refused" },
    ]);
  });

  it("isn't flagged when Stripe couldn't be reached: the next delivery refunds it", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    expect((await deliver(second, "pi_second")).status).toBe(500);
    expect(await exceptions()).toEqual([]);
    expect((await deliver(second, "pi_second")).status).toBe(200);
    expect(await statusOf(second)).toBe("refunded");
    expect(await exceptions()).toEqual([]);
  });
});

describe("an automatic refund that never got through", () => {
  it("is tried again hourly by the cron with the same idempotency key, and settles the order", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    await deliver(second, "pi_second");
    api.stripe.refunds.create.mockClear();

    // Within its first hour the webhook's own retries have it.
    await cron();
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();

    await age(second, "2 hours");
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.refunds.create.mock.calls[0][1]).toEqual({
      ...RECOVERY_STRIPE_REQUEST,
      idempotencyKey: `oversold-refund-${second}`,
    });
    expect(await statusOf(second)).toBe("refunded");

    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(await exceptions()).toEqual([]);
  });

  it("is flagged for a person, once, when it still hasn't after a day", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValue(stripeDown());
    await deliver(second, "pi_second");
    await age(second, "2 hours");
    await cron();
    expect(await exceptions()).toEqual([]);

    await age(second, "23 hours");
    await cron();
    await cron();
    expect(await exceptions()).toEqual([
      { kind: "manual_refund_required", status: "open", order_id: second, reason: "refund_unconfirmed" },
    ]);
    expect(alertEmails()).toHaveLength(1);
  });

  it("leaves paid orders, and failed orders nobody paid for, alone", async () => {
    const first = await checkout();
    const failed = await checkout();
    await deliver(first, "pi_first");
    await api.db.query(`update public.orders set status = 'failed' where id = $1`, [failed]);
    for (const id of [first, failed]) await age(id, "3 hours");
    await cron();
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await statusOf(first)).toBe("paid");
  });
});
