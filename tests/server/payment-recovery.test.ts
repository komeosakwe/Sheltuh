import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { drainEmailOutbox } from "@/lib/server/email-outbox";
import { runCheckoutExpiryCron } from "@/lib/server/handlers/checkout-expiry";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { adminResolvePaymentException } from "@/lib/server/handlers/payment-exceptions";
import { RECOVERY_STRIPE_REQUEST } from "@/lib/server/handlers/payment-recovery";
import { orderReference } from "@/lib/server/order-reference";
import type { EventRecord } from "@/lib/server/types";
import { CRON_SECRET, embeddedSession, fakePaymentIntent, OPS_ALERT_EMAIL, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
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

/** A checkout Stripe has the payment for, whose event never arrived: the sweeper has found it complete. */
async function unreported(age_: string, session: Record<string, unknown> = {}) {
  const orderId = await checkout();
  await api.db.query(`update public.orders set stripe_checkout_session_id = $2 where id = $1`, [orderId, `cs_test_${orderId.slice(4, 16)}`]);
  const object = { ...(await paidSession(orderId, "pi_unreported")), ...session };
  api.stripe.checkout.sessions.expire.mockRejectedValue(refused());
  api.stripe.checkout.sessions.retrieve.mockResolvedValue(object as never);
  await age(orderId, age_);
  return orderId;
}

const ticketsOf = async (orderId: string) =>
  (await api.db.query<{ n: number }>(`select count(*)::int as n from public.tickets where order_id = $1`, [orderId]))[0].n;

/** Moves the hour's one alert, and the per-order wait, into the past. */
async function laterOn() {
  await api.db.query(`delete from private.platform_rate_limits`);
  await api.db.query(`delete from private.client_rate_limits`);
}

describe("a paid order whose webhook never arrived", () => {
  it("is alerted about, then settled once by the cron: tickets issued and emailed; the late event changes nothing", async () => {
    const orderId = await unreported("40 minutes");
    await cron();
    expect(await statusOf(orderId)).toBe("paid");
    expect(await ticketsOf(orderId)).toBe(1);
    const [alert] = alertEmails();
    expect(alertEmails()).toHaveLength(1);
    expect(alert.text).toContain(orderReference(orderId));
    for (const secret of [orderId, "buyer@example.com", "pi_unreported"]) expect(alert.text).not.toContain(secret);
    expect(api.sendEmail.mock.calls.filter(([message]) => message.to === "buyer@example.com")).toHaveLength(1);
    expect(logged()).not.toContain(orderId);

    await laterOn();
    await cron();
    expect((await deliver(orderId, "pi_unreported")).status).toBe(200);
    await api.runDeferred();
    expect(await ticketsOf(orderId)).toBe(1);
    expect(alertEmails()).toHaveLength(1);
    expect(api.sendEmail.mock.calls.filter(([message]) => message.to === "buyer@example.com")).toHaveLength(1);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("is left to the webhook for its first half hour", async () => {
    const orderId = await unreported("20 minutes");
    await cron();
    expect(await statusOf(orderId)).toBe("pending");
    expect(alertEmails()).toEqual([]);
  });

  it("isn't touched when Stripe says it isn't paid yet, and is asked about at most every 30 minutes", async () => {
    const orderId = await unreported("40 minutes", { payment_status: "unpaid" });
    await cron();
    const asked = api.stripe.checkout.sessions.retrieve.mock.calls.length;
    await cron();
    expect(api.stripe.checkout.sessions.retrieve.mock.calls).toHaveLength(asked);
    expect(await statusOf(orderId)).toBe("pending");
    expect(alertEmails()).toEqual([]);
  });

  it("takes the webhook's own checks: a different amount issues nothing and is refunded", async () => {
    const orderId = await unreported("40 minutes", { amount_total: 100 });
    await cron();
    expect(await statusOf(orderId)).toBe("failed");
    expect(await ticketsOf(orderId)).toBe(0);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(api.stripe.refunds.create.mock.calls[0][1]).toMatchObject({ idempotencyKey: `failed-order-refund-${orderId}` });
  });

  it("one that sold out meanwhile is refunded, not issued", async () => {
    const orderId = await unreported("40 minutes");
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1`, [event.eventId]);
    await cron();
    expect(await statusOf(orderId)).toBe("refunded");
    expect(await ticketsOf(orderId)).toBe(0);
  });

  it("a test-mode payment never settles where only live ones count", async () => {
    const orderId = await unreported("40 minutes", { livemode: false });
    api.testPaymentsAllowed = false;
    await cron();
    expect(await statusOf(orderId)).toBe("pending");
  });

  it("the app's payment is judged by when it was paid: in time is fulfilled, after its checkout closed is refunded", async () => {
    const paidAfter = async (minutes: number) => {
      const orderId = await checkout();
      const intentId = `pi_app${minutes}`;
      await age(orderId, "3 hours");
      const [{ made }] = await api.db.query<{ made: number }>(
        `update public.orders set stripe_checkout_session_id = $2, buyer_email = 'buyer@example.com' where id = $1
         returning extract(epoch from created_at)::int as made`,
        [orderId, intentId],
      );
      const { amount_total: amount } = await sessionAmount(api.db, orderId);
      api.stripe.payments.intents.set(intentId, {
        ...fakePaymentIntent(intentId, { orderId, amount: amount as number, charge: { created: made + minutes * 60 } }),
        amount_received: amount,
        currency: "aud",
      } as never);
      return orderId;
    };
    api.stripe.paymentIntents.cancel.mockRejectedValue(refused());
    const late = await paidAfter(90);
    await cron();
    expect(await statusOf(late)).toBe("failed");
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    await laterOn();
    const inTime = await paidAfter(10);
    await cron();
    expect(await statusOf(inTime)).toBe("paid");
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
  });
});

describe("telling a buyer whose tickets couldn't be issued", () => {
  const buyerEmails = () => api.sendEmail.mock.calls.map(([message]) => message).filter((message) => message.to === "buyer@example.com");

  it("sold out: one email saying so and that it's refunded in full, however often the event is redelivered", async () => {
    const second = await lastTicketTwice();
    await api.runDeferred();
    expect(buyerEmails()).toHaveLength(1); // the first order's tickets
    api.sendEmail.mockClear();

    // Even while the refund itself can't be asked for yet.
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    expect((await deliver(second, "pi_second")).status).toBe(500);
    await api.runDeferred();
    expect((await deliver(second, "pi_second")).status).toBe(200);
    await deliver(second, "pi_second");
    await api.runDeferred();

    const [message] = buyerEmails();
    expect(buyerEmails()).toHaveLength(1);
    expect(message.subject).toContain("weren’t reserved");
    expect(message.text).toContain("no tickets were issued");
    expect(message.text).toContain("Refund: A$80.00");
    expect(message.text).toContain(orderReference(second));
    expect(message.text).not.toContain(second);
    expect(message.html).not.toContain(second);
  });

  it("the send fails: tried again by the outbox, still once", async () => {
    const second = await lastTicketTwice();
    await api.runDeferred();
    api.sendEmail.mockClear();
    api.sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await deliver(second, "pi_second");
    await api.runDeferred();
    expect(await statusOf(second)).toBe("refunded");
    await api.db.query(`update private.email_outbox set next_attempt_at = now() where order_id = $1`, [second]);
    await drainEmailOutbox(api.deps);
    await drainEmailOutbox(api.deps);
    expect(buyerEmails()).toHaveLength(2); // the failed try, then the one that went
  });

  it("isn't sent for a paid order refunded in Stripe's dashboard before its tickets email went out", async () => {
    const orderId = await checkout();
    await deliver(orderId, "pi_dash");
    api.deferred.length = 0;
    await api.db.query(`update public.orders set status = 'refunded', amount_refunded_cents = total_cents where id = $1`, [orderId]);
    await drainEmailOutbox(api.deps);
    expect(buyerEmails()).toEqual([]);
  });
});
