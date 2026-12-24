import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { drainEmailOutbox } from "@/lib/server/email-outbox";
import { runCheckoutExpiryCron } from "@/lib/server/handlers/checkout-expiry";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { adminResolvePaymentException } from "@/lib/server/handlers/payment-exceptions";
import { RECOVERY_STRIPE_REQUEST, retryStuckRefunds, settleUnreportedPayments } from "@/lib/server/handlers/payment-recovery";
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

const resolutions = async () =>
  (await api.db.query<{ resolution: string }>(`select resolution from private.payment_exceptions where status = 'resolved'`)).map((row) => row.resolution);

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
      body: { note: "Refunded in the Stripe dashboard (re_by_hand)." },
    });
    expect(resolved.status).toBe(200);
    // A person has dealt with it: Stripe isn't asked for another refund, and the event is done with.
    api.stripe.refunds.create.mockClear();
    api.stripe.refunds.create.mockResolvedValue({ id: "re_again", object: "refund", status: "succeeded" } as never);
    expect((await deliver(second, "pi_second")).status).toBe(200);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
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
    // Settled by a person: never asked for again.
    await api.db.query(
      `update private.payment_exceptions set status = 'resolved', resolution = 'admin', resolved_at = now(), resolution_note = 'Refunded in Stripe.'`,
    );
    api.stripe.refunds.create.mockClear();
    expect((await deliver(orderId, "pi_late")).status).toBe(200);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await exceptions()).toHaveLength(1);
  });

  it.each(["still open", "resolved already"])("refunded by a person in Stripe: the order ends refunded, whether the exception is %s", async (state) => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValue(refused());
    await deliver(second, "pi_second");
    if (state === "resolved already") {
      const [{ id }] = await api.db.query<{ id: string }>(`select id from private.payment_exceptions`);
      const res = await api.call(adminResolvePaymentException, { params: { exceptionId: id }, token: admin.token, body: { note: "Refunding in Stripe." } });
      expect(res.status).toBe(200);
    }
    const refund = (id: string, amount: number) =>
      api.send(
        stripeWebhook,
        stripeWebhookRequest({
          id,
          type: "charge.refunded",
          data: { object: { id: "ch_second", object: "charge", payment_intent: "pi_second", amount_refunded: amount, refunded: amount === 8000 } },
        }),
      );
    expect((await refund("evt_part", 1000)).status).toBe(200);
    expect(await statusOf(second)).toBe("oversold_refund_required");
    expect((await refund("evt_full", 8000)).status).toBe(200);
    expect(await statusOf(second)).toBe("refunded");
    const [{ refunded }] = await api.db.query<{ refunded: number }>(`select amount_refunded_cents as refunded from public.orders where id = $1`, [second]);
    expect(refunded).toBe(8000);
    // Its tickets were never issued, so nothing goes back on sale.
    const [{ sold }] = await api.db.query<{ sold: number }>(`select quantity_sold as sold from public.ticket_types where event_id = $1`, [event.eventId]);
    expect(sold).toBe(1);
  });

  it("another payment's resolved exception doesn't stop this order's own refund", async () => {
    const second = await lastTicketTwice();
    await api.db.query(
      `select private.raise_payment_exception('manual_refund_required', $1, 'pi_other', null, null, null, '{"reason":"unrecorded_payment_intent"}'::jsonb)`,
      [second],
    );
    await api.db.query(
      `update private.payment_exceptions set status = 'resolved', resolution = 'admin', resolved_at = now(), resolution_note = 'Refunded in Stripe.'`,
    );
    expect((await deliver(second, "pi_second")).status).toBe(200);
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(await statusOf(second)).toBe("refunded");
  });

  it("tells the admins to refund only in Stripe", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValue(refused());
    await deliver(second, "pi_second");
    await api.runDeferred();
    expect(alertEmails()[0].text).toContain("Refund it only in the Stripe dashboard");
    expect(alertEmails()[0].text).toContain("Resolving it ends automatic refunds of this payment");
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

  it.each([
    ["10 days", 1],
    ["17 days", 0],
  ])("an order %s old, its unchecked flag closed by itself: tried again %i times", async (interval, times) => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    await deliver(second, "pi_second");
    await api.db.query(
      `select private.raise_payment_exception('manual_refund_required', $1, null, null, null, null, '{"reason":"payment_unchecked"}'::jsonb)`,
      [second],
    );
    await api.db.query(
      `update private.payment_exceptions set status = 'resolved', resolution = 'auto', resolved_at = now(), resolution_note = 'The order was settled.'`,
    );
    await age(second, interval);
    api.stripe.refunds.create.mockClear();
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(times);
    expect(await statusOf(second)).toBe(times ? "refunded" : "oversold_refund_required");
  });

  it("an exception about something else doesn't stop the hourly retry; one a person has resolved for this payment does", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    expect((await deliver(second, "pi_second")).status).toBe(500);
    await age(second, "2 hours");
    const raise = (paymentIntentId: string | null, reason: string) =>
      api.db.query(
        `select private.raise_payment_exception('manual_refund_required', $1, $2, null, null, null, jsonb_build_object('reason', $3::text))`,
        [second, paymentIntentId, reason],
      );
    const resolve = () =>
      api.db.query(
        `update private.payment_exceptions set status = 'resolved', resolution = 'admin', resolved_at = now(), resolution_note = 'Checked.' where status = 'open'`,
      );
    api.stripe.refunds.create.mockClear();
    api.stripe.refunds.create.mockRejectedValue(stripeDown());

    await raise("pi_other", "unrecorded_payment_intent");
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    await resolve();
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(2);
    await raise(null, "event_ended");
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(3);
    await resolve();
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(3);
  });

  it("a failed order Stripe says was already refunded in full is settled: never asked about again", async () => {
    const orderId = await checkout();
    await api.db.query(`update public.orders set status = 'failed', stripe_payment_intent_id = 'pi_done' where id = $1`, [orderId]);
    await age(orderId, "3 hours");
    api.stripe.refunds.create.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({
        message: "Charge has already been refunded.",
        type: "invalid_request_error",
        code: "charge_already_refunded",
        statusCode: 400,
      }),
    );
    await cron();
    await cron();
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(await statusOf(orderId)).toBe("failed");
    expect(await exceptions()).toEqual([]);
  });

  it("a run with no time left keeps the hour's turn for the next one", async () => {
    expect(await retryStuckRefunds(api.deps, Date.now() - 1)).toBe(0);
    expect(await api.db.query(`select 1 from private.platform_rate_limits where bucket = 'stuck_refunds'`)).toEqual([]);
  });

  it("every Stripe call of a run is capped, the refund's own status check included", async () => {
    const second = await lastTicketTwice();
    api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
    await deliver(second, "pi_second");
    await age(second, "2 hours");
    api.stripe.refunds.create.mockResolvedValue({ id: "re_slow", object: "refund", status: "requires_action", payment_intent: "pi_second" } as never);
    await cron();
    expect(api.stripe.refunds.retrieve).toHaveBeenCalledWith("re_slow", {}, RECOVERY_STRIPE_REQUEST);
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

/** A session's payment as Stripe sends it when it's asked to expand it: a destination charge to the organiser. */
const paymentWith = (charge: Record<string, unknown> = {}) =>
  fakePaymentIntent("pi_unreported", { amount: 8000, charge: { payment_intent: "pi_unreported", transfer_data: { destination: "acct_test_1" }, ...charge } });

/** A checkout Stripe has the payment for, whose event never arrived: the sweeper has found it complete. */
async function unreported(age_: string, session: Record<string, unknown> = {}) {
  const orderId = await checkout();
  await api.db.query(`update public.orders set stripe_checkout_session_id = $2 where id = $1`, [orderId, `cs_test_${orderId.slice(4, 16)}`]);
  const object = { ...(await paidSession(orderId, "pi_unreported")), payment_intent: paymentWith(), ...session };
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

  describe("whose payment has changed since", () => {
    /** The web's Checkout Session, and the app's payment intent: the same payment, found two ways. */
    const found: [string, (charge: Record<string, unknown>) => Promise<string>][] = [
      ["web", (charge) => unreported("40 minutes", { payment_intent: paymentWith(charge) })],
      [
        "app",
        async (charge) => {
          const orderId = await checkout();
          await age(orderId, "40 minutes");
          const [{ made }] = await api.db.query<{ made: number }>(
            `update public.orders set stripe_checkout_session_id = 'pi_unreported', buyer_email = 'buyer@example.com' where id = $1
             returning extract(epoch from created_at)::int as made`,
            [orderId],
          );
          api.stripe.paymentIntents.cancel.mockRejectedValue(refused());
          api.stripe.payments.intents.set("pi_unreported", {
            ...paymentWith({ created: made + 60, ...charge }),
            metadata: { orderId },
            amount_received: 8000,
            currency: "aud",
          } as never);
          return orderId;
        },
      ],
    ];
    const buyerEmails = () => api.sendEmail.mock.calls.filter(([message]) => message.to === "buyer@example.com");

    it.each(found)("%s, refunded in full: marked refunded, nothing issued, emailed or refunded again", async (_, make) => {
      const orderId = await make({ refunded: true, amount_refunded: 8000 });
      await cron();
      expect(await statusOf(orderId)).toBe("refunded");
      expect(await ticketsOf(orderId)).toBe(0);
      expect(buyerEmails()).toEqual([]);
      expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    });

    it.each(found)("%s, refunded in part: issued, and flagged for a person as any partial refund is", async (_, make) => {
      const orderId = await make({ amount_refunded: 1000 });
      await cron();
      expect(await statusOf(orderId)).toBe("paid");
      expect(await ticketsOf(orderId)).toBe(1);
      expect(await exceptions()).toEqual([expect.objectContaining({ kind: "partial_refund", status: "open", order_id: orderId })]);
      expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    });

    it.each(found)("%s, disputed: a person is told once; nothing issued, emailed or refunded", async (_, make) => {
      const orderId = await make({ disputed: true });
      await cron();
      await laterOn();
      await cron();
      expect(await statusOf(orderId)).toBe("pending");
      expect(await ticketsOf(orderId)).toBe(0);
      expect(await exceptions()).toEqual([
        { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "payment_disputed" },
      ]);
      expect(alertEmails()).toHaveLength(1);
      expect(alertEmails()[0].text).toContain("Don't refund it");
      expect(buyerEmails()).toEqual([]);
      expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    });

    it.each(found)("%s, for an event that has ended: a person is told once, and it's marked refunded once they refund it", async (_, make) => {
      const orderId = await make({});
      await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' where id = $1`, [event.eventId]);
      await cron();
      await laterOn();
      await cron();
      expect(await statusOf(orderId)).toBe("pending");
      expect(await ticketsOf(orderId)).toBe(0);
      expect(await exceptions()).toEqual([
        { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "event_ended" },
      ]);
      expect(alertEmails()).toHaveLength(1);
      expect(buyerEmails()).toEqual([]);
      expect(api.stripe.refunds.create).not.toHaveBeenCalled();

      // Refunded in Stripe by a person since.
      const refunded = paymentWith({ refunded: true, amount_refunded: 8000 });
      api.stripe.checkout.sessions.retrieve.mockResolvedValue({ ...(await paidSession(orderId, "pi_unreported")), payment_intent: refunded } as never);
      const intent = api.stripe.payments.intents.get("pi_unreported");
      if (intent) api.stripe.payments.intents.set("pi_unreported", { ...intent, latest_charge: { ...intent.latest_charge, refunded: true, amount_refunded: 8000 } } as never);
      await laterOn();
      await cron();
      expect(await statusOf(orderId)).toBe("refunded");
      expect(await ticketsOf(orderId)).toBe(0);
      expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    });

    it("its charge can't be read: a person is told, nothing issued", async () => {
      const orderId = await unreported("40 minutes", { payment_intent: "pi_unreported" });
      await cron();
      expect(await statusOf(orderId)).toBe("pending");
      expect(await exceptions()).toEqual([expect.objectContaining({ order_id: orderId, reason: "payment_unchecked" })]);
    });
  });

  /** Two orders for different tickets, both found paid by the sweep and waiting for the recovery. */
  async function twoWaiting() {
    await api.db.query(`update public.ticket_types set quantity_available = 5 where event_id = $1`, [event.eventId]);
    const ids = [await checkout(), await checkout()];
    for (const [i, id] of ids.entries()) {
      await age(id, `${41 - i} minutes`);
      await api.db.query(`insert into private.checkout_expiry_checks (order_id, last_outcome, next_check_at) values ($1, 'complete', null)`, [id]);
    }
    const sessions = new Map<string, unknown>();
    for (const [i, id] of ids.entries()) {
      const [{ session }] = await api.db.query<{ session: string }>(`select stripe_checkout_session_id as session from public.orders where id = $1`, [id]);
      sessions.set(session, { ...(await paidSession(id, "")), payment_intent: fakePaymentIntent(`pi_waiting${i}`, { amount: 8000, charge: { payment_intent: `pi_waiting${i}` } }) });
    }
    api.stripe.checkout.sessions.retrieve.mockImplementation(async (id: string) => sessions.get(id) as never);
    return ids;
  }

  it("a run cut short: the alert has already gone, one order is settled, and the next run has the other", async () => {
    const [first, second] = await twoWaiting();
    // The email takes the rest of the run's time.
    const start = Date.now();
    const now = vi.spyOn(Date, "now");
    api.sendEmail.mockImplementationOnce(async () => {
      now.mockReturnValue(start + 3_600_000);
    });
    expect(await settleUnreportedPayments(api.deps, start + 15_000)).toBe(1);
    now.mockRestore();
    expect(alertEmails()).toHaveLength(1); // sent before anything was settled, not left for after the response
    expect([await statusOf(first), await statusOf(second)]).toEqual(["paid", "pending"]);
    expect(await settleUnreportedPayments(api.deps, Date.now() + 15_000)).toBe(1);
    expect(await statusOf(second)).toBe("paid");
  });

  // Really waits those seconds: longer than Vitest's own limit.
  it("an alert email that hangs is waited for a few seconds only, and the orders are settled", { timeout: 30_000 }, async () => {
    const [first, second] = await twoWaiting();
    api.sendEmail.mockImplementationOnce(() => new Promise<void>(() => {}));
    const started = Date.now();
    expect(await settleUnreportedPayments(api.deps, started + 15_000)).toBe(2);
    expect(Date.now() - started).toBeLessThan(12_000);
    expect([await statusOf(first), await statusOf(second)]).toEqual(["paid", "paid"]);
    expect(logged()).toContain("wasn't emailed");
  });

  it("a payment the check settles is a sale the host is emailed about, after the buyer's tickets", async () => {
    await api.db.query(`delete from private.host_sale_email_opt_outs`);
    await api.runDeferred();
    await api.db.query(`delete from private.email_outbox`);
    api.sendEmail.mockClear();
    const orderId = await unreported("40 minutes");
    await cron();
    expect(await statusOf(orderId)).toBe("paid");
    const [{ email }] = await api.db.query<{ email: string }>(`select email from auth.users where id = $1`, [organiser.userId]);
    const sent = api.sendEmail.mock.calls.map(([m]) => m).filter((m) => m.to !== OPS_ALERT_EMAIL);
    expect(sent.map((m) => m.to)).toEqual(["buyer@example.com", email]);
    expect(sent[1].subject).toBe(`1 ticket sold: ${event.title}`);
  });

  it("a payment refunded or disputed between the check and the settling isn't issued", async () => {
    const orderId = await unreported("40 minutes");
    await api.db.query(`insert into private.checkout_expiry_checks (order_id, last_outcome, next_check_at) values ($1, 'complete', null)`, [orderId]);
    const { retrieve } = api.stripe.checkout.sessions;
    const session = { ...(await paidSession(orderId, "")), payment_intent: paymentWith() };
    retrieve.mockReset();
    retrieve.mockResolvedValueOnce(session as never).mockResolvedValue({ ...session, payment_intent: paymentWith({ disputed: true }) } as never);
    await cron();
    expect(await statusOf(orderId)).toBe("pending");
    expect(await ticketsOf(orderId)).toBe(0);
    expect(await exceptions()).toEqual([expect.objectContaining({ order_id: orderId, reason: "payment_disputed" })]);

    await laterOn();
    retrieve.mockReset();
    retrieve
      .mockResolvedValueOnce(session as never)
      .mockResolvedValue({ ...session, payment_intent: paymentWith({ refunded: true, amount_refunded: 8000 }) } as never);
    await cron();
    expect(await statusOf(orderId)).toBe("refunded");
    expect(await ticketsOf(orderId)).toBe(0);
  });

  it("a payment Stripe can't be asked about for a day is flagged, once, and still settles when it can be", async () => {
    const orderId = await unreported("23 hours");
    await api.db.query(`insert into private.checkout_expiry_checks (order_id, last_outcome, next_check_at) values ($1, 'complete', null)`, [orderId]);
    const { retrieve } = api.stripe.checkout.sessions;
    const session = { ...(await paidSession(orderId, "")), payment_intent: paymentWith() };
    retrieve.mockReset();
    retrieve.mockRejectedValue(stripeDown());
    await cron();
    expect(await exceptions()).toEqual([]);
    await age(orderId, "2 hours");
    for (let i = 0; i < 2; i += 1) {
      await laterOn();
      await cron();
    }
    expect(await exceptions()).toEqual([
      { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "payment_unchecked" },
    ]);
    expect(alertEmails()).toHaveLength(1);
    retrieve.mockResolvedValue(session as never);
    await laterOn();
    await cron();
    expect(await statusOf(orderId)).toBe("paid");
    // Its tickets are issued: nothing left to advise a refund for.
    expect(await exceptions()).toEqual([expect.objectContaining({ status: "resolved", reason: "payment_unchecked" })]);
    expect(await resolutions()).toEqual(["auto"]);
  });

  describe("a day after its order", () => {
    /** Found paid by the sweep, `age_` old, its session read as `session` says from now on. */
    async function swept(age_: string, session: Record<string, unknown> = {}) {
      const orderId = await unreported(age_, session);
      await api.db.query(`insert into private.checkout_expiry_checks (order_id, last_outcome, next_check_at) values ($1, 'complete', null)`, [orderId]);
      return orderId;
    }
    const paidNow = async (orderId: string) => ({ ...(await paidSession(orderId, "")), payment_intent: paymentWith() }) as never;
    const soldOut = () => api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1`, [event.eventId]);
    const later = async () => {
      await laterOn();
      await cron();
    };
    const summaries = () => alertEmails().filter(({ subject }) => subject.includes("weren't confirmed"));
    const flags = () => alertEmails().filter(({ subject }) => !subject.includes("weren't confirmed"));

    it.each([
      ["23 hours", 0, 3],
      ["25 hours", 1, 1],
    ])("one that can be read but not settled, %s old: flagged %i times, and %i emails about it being settled next", async (age_, flagged, emails) => {
      const orderId = await swept(age_);
      const session = await paidNow(orderId);
      const { retrieve } = api.stripe.checkout.sessions;
      for (let i = 0; i < 3; i += 1) {
        retrieve.mockReset();
        retrieve.mockResolvedValueOnce(session).mockRejectedValue(stripeDown()); // read, then not again just before settling
        await later();
      }
      expect(await statusOf(orderId)).toBe("pending");
      expect(await exceptions()).toEqual(
        Array(flagged).fill({ kind: "manual_refund_required", status: "open", order_id: orderId, reason: "payment_unchecked" }),
      );
      expect(flags()).toHaveLength(flagged);
      expect(summaries()).toHaveLength(emails);
    });

    it("sold out and its refund refused: the admin is told that, not that it couldn't be checked", async () => {
      const orderId = await swept("25 hours");
      await soldOut();
      api.stripe.refunds.create.mockRejectedValue(refused());
      // Not cron(): its hourly refund retry would put a wrong reason right.
      await settleUnreportedPayments(api.deps, Date.now() + 15_000);
      await api.runDeferred();
      expect(await statusOf(orderId)).toBe("oversold_refund_required");
      expect(await exceptions()).toEqual([
        { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "refund_refused" },
      ]);
      expect(flags()).toHaveLength(1);
      expect(flags()[0].text).toContain("The automatic refund couldn't be made");
      expect(flags()[0].text).not.toContain("couldn't be checked");
      await later();
      expect(flags()).toHaveLength(1);
    });

    it("flagged unchecked, then its refund refused: a new alert, once", async () => {
      const orderId = await swept("25 hours");
      const session = await paidNow(orderId);
      const { retrieve } = api.stripe.checkout.sessions;
      retrieve.mockReset();
      retrieve.mockRejectedValue(stripeDown());
      await cron();
      expect(flags()).toHaveLength(1);
      expect(flags()[0].text).toContain("never by bank transfer or cash");

      retrieve.mockResolvedValue(session);
      await soldOut();
      api.stripe.refunds.create.mockRejectedValue(refused());
      await later();
      await later();
      expect(flags()).toHaveLength(2);
      expect(flags()[1].text).toContain("The automatic refund couldn't be made");
      expect((await exceptions()).filter(({ status }) => status === "open")).toEqual([
        { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "refund_refused" },
      ]);
    });

    it("flagged unchecked, then settled while Stripe is down for its refund: open until the refund is made, which it doesn't stop", async () => {
      const orderId = await swept("25 hours");
      const session = await paidNow(orderId);
      const { retrieve } = api.stripe.checkout.sessions;
      retrieve.mockReset();
      retrieve.mockRejectedValue(stripeDown());
      await cron();
      retrieve.mockResolvedValue(session);
      await soldOut();
      await laterOn();
      await api.db.query(`select private.take_platform_rate_limit('stuck_refunds', 1, interval '1 hour')`); // not in the same run
      api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
      await settleUnreportedPayments(api.deps, Date.now() + 15_000);
      expect(await statusOf(orderId)).toBe("oversold_refund_required");
      await settleUnreportedPayments(api.deps, Date.now() + 15_000);
      expect(await exceptions()).toEqual([expect.objectContaining({ status: "open", reason: "payment_unchecked" })]);
      await cron();
      expect(await statusOf(orderId)).toBe("refunded");
      expect(api.stripe.refunds.create).toHaveBeenCalledTimes(2);
      expect(flags()).toHaveLength(1);
      await cron();
      expect(await resolutions()).toEqual(["auto"]);
    });

    it("flagged unchecked, its event sent again too late for the hourly retry, and the refund fails: still open, until it's made", async () => {
      const orderId = await swept("25 hours");
      const { retrieve } = api.stripe.checkout.sessions;
      retrieve.mockReset();
      retrieve.mockRejectedValue(stripeDown());
      await cron();
      await age(orderId, "20 days");
      await soldOut();
      api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
      expect((await deliver(orderId, "pi_unreported")).status).toBe(500);
      await cron();
      expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
      expect(await exceptions()).toEqual([expect.objectContaining({ status: "open", order_id: orderId, reason: "payment_unchecked" })]);
      expect((await deliver(orderId, "pi_unreported")).status).toBe(200);
      await cron();
      expect(await statusOf(orderId)).toBe("refunded");
      expect(await resolutions()).toEqual(["auto"]);
    });

    it("flagged unchecked, then its payment comes in after it had failed: open until that's refunded", async () => {
      const orderId = await swept("25 hours");
      const { retrieve } = api.stripe.checkout.sessions;
      retrieve.mockReset();
      retrieve.mockRejectedValue(stripeDown());
      await cron();
      await api.db.query(`update public.orders set status = 'failed' where id = $1`, [orderId]);
      api.stripe.refunds.create.mockRejectedValueOnce(stripeDown());
      expect((await deliver(orderId, "pi_unreported")).status).toBe(500);
      await settleUnreportedPayments(api.deps, Date.now() + 15_000);
      expect(await resolutions()).toEqual([]);
      expect((await deliver(orderId, "pi_unreported")).status).toBe(200);
      await settleUnreportedPayments(api.deps, Date.now() + 15_000);
      expect(await statusOf(orderId)).toBe("failed");
      expect(await resolutions()).toEqual(["auto"]);
    });

    it("a second payment on the order stays flagged, whatever happens to its own", async () => {
      const orderId = await swept("25 hours");
      const session = await paidNow(orderId);
      await api.db.query(
        `select private.raise_payment_exception('manual_refund_required', $1, 'pi_second_payment', null, null, null, '{"reason":"unrecorded_payment_intent"}'::jsonb)`,
        [orderId],
      );
      const second = [{ kind: "manual_refund_required", status: "open", order_id: orderId, reason: "unrecorded_payment_intent" }];
      const { retrieve } = api.stripe.checkout.sessions;
      retrieve.mockReset();
      retrieve.mockRejectedValue(stripeDown());
      await cron();
      expect(await exceptions()).toEqual(second);
      retrieve.mockResolvedValue(session);
      await later();
      expect(await statusOf(orderId)).toBe("paid");
      expect(await exceptions()).toEqual(second);
      // One about another payment never closes with the order, whatever its reason has become.
      await api.db.query(`update private.payment_exceptions set details = '{"reason":"payment_unchecked"}'::jsonb`);
      await later();
      expect(await resolutions()).toEqual([]);
    });

    it("once the second payment's flag is resolved, its own that can't be checked is flagged", async () => {
      const orderId = await swept("25 hours");
      await api.db.query(
        `select private.raise_payment_exception('manual_refund_required', $1, 'pi_second_payment', null, null, null, '{"reason":"unrecorded_payment_intent"}'::jsonb)`,
        [orderId],
      );
      await api.db.query(
        `update private.payment_exceptions set status = 'resolved', resolution = 'admin', resolved_at = now(), resolution_note = 'Refunded in Stripe.'`,
      );
      const { retrieve } = api.stripe.checkout.sessions;
      retrieve.mockReset();
      retrieve.mockRejectedValue(stripeDown());
      await cron();
      expect((await exceptions()).filter(({ status }) => status === "open")).toEqual([
        { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "payment_unchecked" },
      ]);
    });

    it("already flagged as disputed: a day when Stripe can't be read doesn't replace that, or email again", async () => {
      const orderId = await swept("25 hours", { payment_intent: paymentWith({ disputed: true }) });
      await cron();
      const { retrieve } = api.stripe.checkout.sessions;
      const disputed = { ...(await paidSession(orderId, "")), payment_intent: paymentWith({ disputed: true }) } as never;
      retrieve.mockReset();
      retrieve.mockRejectedValueOnce(stripeDown()).mockResolvedValueOnce(disputed).mockRejectedValueOnce(stripeDown());
      for (let i = 0; i < 3; i += 1) await later();
      expect(await exceptions()).toEqual([expect.objectContaining({ status: "open", reason: "payment_disputed" })]);
      expect(flags()).toHaveLength(1);
    });
  });

  it("an open exception whose reason changes is alerted about again, once for each reason", async () => {
    const orderId = await unreported("40 minutes");
    await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' where id = $1`, [event.eventId]);
    await cron();
    expect(alertEmails()).toHaveLength(1);
    // The admin resends the event, but the tickets have gone, and Stripe refuses the refund.
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1`, [event.eventId]);
    api.stripe.refunds.create.mockRejectedValue(refused());
    for (let i = 0; i < 3; i += 1) {
      expect((await deliver(orderId, "pi_unreported")).status).toBe(500);
      await api.runDeferred();
    }
    expect(await exceptions()).toEqual([
      { kind: "manual_refund_required", status: "open", order_id: orderId, reason: "refund_refused" },
    ]);
    expect(alertEmails()).toHaveLength(2);
    expect(alertEmails()[1].text).toContain("The automatic refund couldn't be made");
  });

  it("a flag closes when the order's own event settles it, and the next run closes one left open", async () => {
    const orderId = await unreported("40 minutes", { payment_intent: "pi_unreported" }); // its charge isn't readable
    await cron();
    expect((await deliver(orderId, "pi_unreported")).status).toBe(200);
    expect(await statusOf(orderId)).toBe("paid");
    expect(await resolutions()).toEqual(["auto"]);
    await api.db.query(
      `update private.payment_exceptions set status = 'open', resolution = null, resolved_at = null, resolution_note = null`,
    );
    await cron();
    expect(await resolutions()).toEqual(["auto"]);
  });

  it("Stripe's session naming another order: a person is told, nothing issued", async () => {
    const orderId = await unreported("40 minutes", { client_reference_id: `ord_${"f".repeat(32)}` });
    await cron();
    await laterOn();
    await cron();
    expect(await statusOf(orderId)).toBe("pending");
    expect(await exceptions()).toEqual([expect.objectContaining({ status: "open", order_id: orderId, reason: "payment_unchecked" })]);
    expect(alertEmails()).toHaveLength(1);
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
    // Sent before Stripe has taken the refund, so it promises one rather than reporting one.
    expect(message.text).toContain("You’ll get everything you paid back.");
    for (const part of [message.text, message.html]) expect(part).not.toMatch(/being refunded|has been refunded/);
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
