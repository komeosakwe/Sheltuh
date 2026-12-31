import type Stripe from "stripe";
import { type Db } from "../../db";
import type { Deps } from "../../deps";
import { sendOpsAlertsSoon, sendOrderEmailsSoon } from "../../email-outbox";
import { isPaymentIntentId } from "../../checkout-attempts";
import { ORDER_ID_PATTERN, orderReference } from "../../order-reference";
import { ORDER_SELECT, toOrder } from "../../records";
import { webhookModeAction } from "../../stripe-keys";
import type { OrderRecord, OrderStatus } from "../../types";
import { withTicketCodes } from "../free-orders";
import { countDeclineOnce, limitAppDeclines } from "./app-checkout";
import { appPaymentLatestMinutes } from "./checkout-limits";
import { closeUncheckedPayments, flagUnsettledPayment, raiseManualRefund, type UnsettledReason } from "./manual-refunds";
import { recordPaymentRefund, refundOversoldOrder, refundPaymentForFailedOrder } from "./refunds";
import { expandableId, MAX_INT4, stripeId } from "./stripe-ids";

export async function findOrder(db: Db, orderId: string): Promise<OrderRecord | undefined> {
  const [row] = await db.query(`${ORDER_SELECT} where o.id = $1`, [orderId]);
  return row ? toOrder(row) : undefined;
}

/**
 * private.fulfil_order_detailed: the order's status afterwards, and whether
 * fulfilling it queued an ops alert (an early partial refund applied).
 */
async function fulfilOrder(
  db: Db,
  order: OrderRecord,
  payment: { buyerEmail?: string | null; paymentIntentId?: string | null } = {},
): Promise<{ status: OrderStatus | null; alertQueued: boolean }> {
  return withTicketCodes(order.lineItems, async (tickets) => {
    const [row] = await db.query<{ status: OrderStatus | null; alert_queued: boolean }>(
      `select f.order_status::text as status, f.alert_queued
         from private.fulfil_order_detailed($1, $2, $3, $4::text::jsonb) f`,
      [order.orderId, payment.buyerEmail ?? null, payment.paymentIntentId ?? null, JSON.stringify(tickets)],
    );
    return { status: row.status, alertQueued: row.alert_queued === true };
  });
}

/** Why a payment's money isn't its order's, or null when it is (moneyMismatch). */
type MoneyMismatch = "amount_mismatch" | "currency_mismatch";

/**
 * What a payment charged, as Stripe reported it: a paid Checkout Session's
 * `amount_total` and `currency`, or a succeeded payment intent's
 * `amount_received` and `currency`. Unchecked: anything may be missing or odd.
 */
interface ChargedMoney {
  amount: unknown;
  currency: unknown;
}

/**
 * Defence in depth before fulfilling a paid order: the payment must have
 * charged exactly the order's stored total (support included), in AUD. The
 * session or payment intent is built from the stored order
 * (checkout-attempts.ts: per-ticket prices and fees, the support line,
 * Adaptive Pricing off; a payment intent's amount is the stored total), so a
 * difference means the payment or the order isn't what we made, and no
 * tickets go out.
 */
function moneyMismatch(charged: ChargedMoney, order: OrderRecord): MoneyMismatch | null {
  if (charged.currency !== "aud") return "currency_mismatch";
  if (charged.amount !== order.totalCents) return "amount_mismatch";
  return null;
}

/**
 * A payment whose amount or currency isn't the order's: nothing is
 * issued. private.fail_mismatched_order, in one transaction, marks the order
 * `failed` with the payment intent on it (so the refund's own webhooks find
 * it), releases a seated order's holds, and opens an `amount_mismatch`
 * payment exception (one open per order) with the amounts from the payment
 * and the stored order, queuing an ops alert. Returns the order's status
 * afterwards: `failed` (now, or by a concurrent delivery) means the caller
 * refunds the payment (refundPaymentForFailedOrder). Logged by short
 * reference only.
 */
async function failMismatchedOrder(
  deps: Deps,
  order: OrderRecord,
  money: ChargedMoney,
  paymentIntentId: string | undefined,
  eventId: string | undefined,
  reason: MoneyMismatch,
): Promise<OrderStatus | null> {
  const charged = money.amount;
  const amountCharged = typeof charged === "number" && Number.isSafeInteger(charged) && charged >= 0 && charged <= MAX_INT4 ? charged : null;
  const currency = typeof money.currency === "string" && /^[a-z]{3}$/.test(money.currency) ? money.currency : null;
  console.error(
    `Order ${orderReference(order.orderId)} was paid with ${reason === "currency_mismatch" ? "a different currency" : "a different amount"} ` +
      "from its total: no tickets issued; failing the order and refunding the payment. See GET /api/admin/payment-exceptions.",
  );
  const [row] = await deps.db.query<{ order_status: OrderStatus | null; alert_queued: boolean }>(
    `select f.order_status::text as order_status, f.alert_queued
       from private.fail_mismatched_order($1, $2, $3,
              jsonb_strip_nulls(jsonb_build_object('reason', $4::text, 'amountChargedCents', $5::integer, 'currency', $6::text))) f`,
    [order.orderId, paymentIntentId ?? null, eventId ?? null, reason, amountCharged, currency],
  );
  if (row?.alert_queued) sendOpsAlertsSoon(deps);
  return row?.order_status ?? null;
}

/** A Checkout Session Stripe reports complete, for its order as it is now (the webhook, and findUnreportedPayment). */
export async function handleCompleteSession(
  deps: Deps,
  order: OrderRecord,
  session: Stripe.Checkout.Session,
  eventId: string | undefined,
  request?: Stripe.RequestOptions,
) {
  // A redelivery after a refund attempt failed: try the refund again.
  if (order.status === "oversold_refund_required") {
    await refundOversoldOrder(deps, order.orderId, order.stripePaymentIntentId, eventId, request);
    return;
  }
  // A completed session can still be awaiting a delayed payment method.
  if (session.payment_status !== "paid") return;
  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  // Paid for an order that had already failed (cancelled, expired or a checkout error): refund it.
  if (order.status === "failed") {
    await refundPaymentForFailedOrder(deps, order.orderId, paymentIntentId, eventId, request);
    return;
  }
  // Already handled (Stripe redelivers) — nothing left to do.
  if (order.status !== "pending") return;
  await settlePayment(deps, order, eventId, paymentIntentId, { amount: session.amount_total, currency: session.currency }, {
    // Our address wins: the one the buyer typed on our page was checked (format, typo list, DNS) and is what
    // Stripe's form was prefilled with (customer_email). Stripe's is used only when the order has none (an
    // older client that left the email to Stripe).
    buyerEmail: order.buyerEmail ? null : session.customer_details?.email,
    request,
  });
}

/** A payment found with no event: settled by `settle`, or left for a person (`review`: flagUnsettledPayment). */
export type UnreportedPayment =
  | { review: UnsettledReason; paymentIntentId: string | undefined }
  | { review?: undefined; settle: () => Promise<boolean> };

/**
 * A pending order's payment as Stripe has it, for one whose webhook never
 * settled it (./payment-recovery.ts): undefined unless Stripe reports it paid.
 * `settle` does what the webhook would have (the same functions, amount check
 * and idempotency keys), for the order as it is by then, so a webhook
 * arriving meanwhile changes nothing twice. But this is long after the
 * payment, and a session stays `paid`, a payment intent `succeeded`, whatever
 * happened to the money since. So its charge is read too, now and again
 * inside `settle` (an email may have been waited for in between):
 * - refunded, in part or in full: recorded first, as its lost charge.refunded
 *   would have been (recordPaymentRefund), so in full nothing is issued and
 *   in part the tickets are issued and flagged;
 * - otherwise, disputed, or for an event that has ended: `review`, for a
 *   person (flagUnsettledPayment), as is a charge that can't be read, a
 *   refund that couldn't be recorded or a session that doesn't name the order
 *   it's recorded on. Nothing is issued or refunded.
 * `settle` flags those itself, and says whether it settled the order.
 * `request` bounds each Stripe call.
 */
export async function findUnreportedPayment(
  deps: Deps,
  orderId: string,
  request: Stripe.RequestOptions,
): Promise<UnreportedPayment | undefined> {
  const found = await readPayment(deps, orderId, request);
  if (!found) return undefined;
  const reason = await reviewReason(deps, found);
  if (reason) return { review: reason, paymentIntentId: found.paymentIntentId };
  return {
    settle: async () => {
      const now = await readPayment(deps, orderId, request);
      if (!now) return false;
      let review = await reviewReason(deps, now);
      if (!review && now.charge && (now.charge.refunded || now.charge.amount_refunded > 0)) {
        const recorded = await recordPaymentRefund(deps, undefined, now.charge, request);
        // Held for the settlement below, or already on the order (its event got here first): nothing else is safe to settle.
        if (recorded === undefined || recorded === "not_found") review = "payment_unchecked";
      }
      if (review) {
        await flagUnsettledPayment(deps, orderId, now.paymentIntentId, review);
        return false;
      }
      await now.settle();
      return true;
    },
  };
}

/** A pending order's paid payment, read from Stripe: its charge, and how its event would settle it. */
interface ReadPayment {
  order: OrderRecord;
  paymentIntentId: string | undefined;
  /** Null when it can't be read, or can't be taken as this order's. */
  charge: Stripe.Charge | null;
  settle: () => Promise<void>;
}

async function readPayment(deps: Deps, orderId: string, request: Stripe.RequestOptions): Promise<ReadPayment | undefined> {
  const order = await findOrder(deps.db, orderId);
  const recorded = order?.stripeCheckoutSessionId;
  if (!order || order.status !== "pending" || !recorded) return undefined;
  const counts = (object: { livemode?: boolean }) =>
    webhookModeAction({ data: { object } }, deps.stripeKeyMode(), deps.testPaymentsAllowed()) === "ok";

  if (isPaymentIntentId(recorded)) {
    const intent = await deps.stripe().paymentIntents.retrieve(recorded, { expand: ["latest_charge"] }, request);
    if (intent.status !== "succeeded" || !counts(intent)) return undefined;
    const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
    // When it was paid, as the event would have said: a payment after the checkout closed is refunded, not fulfilled.
    const paidAt = charge?.created ?? intent.created;
    const settle = () => handlePaymentIntentEvent(deps, { created: paidAt }, "payment_intent.succeeded", intent, request);
    return { order, paymentIntentId: intent.id, charge, settle };
  }
  const session = await deps.stripe().checkout.sessions.retrieve(recorded, { expand: ["payment_intent.latest_charge"] }, request);
  if (session.status !== "complete" || session.payment_status !== "paid" || !counts(session)) return undefined;
  // Its event would settle the order it names, not this one, so its charge isn't taken as this order's: a person looks.
  const named = session.client_reference_id === order.orderId;
  const intent = named && typeof session.payment_intent === "object" ? session.payment_intent : null;
  return {
    order,
    paymentIntentId: expandableId(session.payment_intent),
    charge: typeof intent?.latest_charge === "object" ? intent.latest_charge : null,
    settle: async () => {
      const now = await findOrder(deps.db, orderId);
      if (now) await handleCompleteSession(deps, now, session, undefined, request);
    },
  };
}

/** Why a found payment needs a person before anything is done, by what its charge and event say now; undefined when it doesn't. */
async function reviewReason(deps: Deps, { order, charge }: ReadPayment): Promise<UnsettledReason | undefined> {
  if (!charge || typeof charge.refunded !== "boolean" || !Number.isSafeInteger(charge.amount_refunded)) return "payment_unchecked";
  // Refunded in full: only to be recorded, whatever else is true of it.
  if (charge.refunded || charge.amount_refunded >= order.totalCents) return undefined;
  if (charge.disputed) return "payment_disputed";
  const [event] = await deps.db.query<{ ended: boolean }>(`select ends_at <= now() as ended from public.events where id = $1`, [order.eventId]);
  return event?.ended ? "event_ended" : undefined;
}

/**
 * A pending order whose payment can no longer happen (its session expired, its async payment failed, or the
 * app's payment intent was cancelled): failed, and a seated order's holds go straight back (they'd also lapse on
 * their own). Changes nothing unless the order is still pending.
 */
export async function failPendingOrder(deps: Deps, order: OrderRecord) {
  if (order.seatIds) {
    await deps.db.query(`select private.release_seat_holds($1)`, [order.orderId]);
  } else {
    await deps.db.query(`update public.orders set status = 'failed' where id = $1 and status = 'pending'`, [order.orderId]);
  }
}

/**
 * A pending order's payment that Stripe has (a paid session, or the app's succeeded payment intent): fulfilled
 * when it charged exactly the order's total in AUD, else failed and refunded in full (once, however often Stripe
 * redelivers: a redelivery takes the failed-order path). Free orders never reach here: they have no Stripe
 * payment, and their own paths fulfil them.
 */
async function settlePayment(
  deps: Deps,
  order: OrderRecord,
  eventId: string | undefined,
  paymentIntentId: string | undefined,
  charged: ChargedMoney,
  options: { buyerEmail: string | null | undefined; request?: Stripe.RequestOptions },
) {
  const mismatch = moneyMismatch(charged, order);
  if (mismatch) {
    const status = await failMismatchedOrder(deps, order, charged, paymentIntentId, eventId, mismatch);
    if (status === "failed") await refundPaymentForFailedOrder(deps, order.orderId, paymentIntentId, eventId, options.request);
    return;
  }
  const { status, alertQueued } = await fulfilOrder(deps.db, order, { buyerEmail: options.buyerEmail, paymentIntentId });
  // A partial refund recorded before the payment opened a payment exception and queued its alert.
  if (alertQueued) sendOpsAlertsSoon(deps);
  if (status === "paid") {
    // Queued (and the sale recorded for the host's email) in the same transaction; this is just the first try.
    sendOrderEmailsSoon(deps, order.orderId);
  } else if (status === "oversold_refund_required") {
    // Charged, but the last tickets went to someone else first.
    await refundOversoldOrder(deps, order.orderId, paymentIntentId, eventId, options.request);
  } else if (status === "refunded") {
    // Refunded in full in Stripe before this payment was recorded (or, for a redelivery, since): nothing to issue or refund.
    console.info(`Order ${orderReference(order.orderId)} is refunded in Stripe: nothing issued for this payment.`);
  }
  await closeUncheckedPayments(deps, order.orderId);
}

/**
 * `payment_intent.succeeded` / `payment_intent.canceled` /
 * `payment_intent.payment_failed`, for the native app's payment sheet
 * (`paymentUi: "payment_sheet"`, ../checkout-attempts.ts). Acted
 * on only when the payment intent is the very one recorded on the order its
 * `metadata.orderId` names (orders.stripe_checkout_session_id). The payment
 * intent behind each web Checkout Session (a transfer order's carries the same
 * metadata, and its order records the session's `cs_` id) is ignored: its
 * session's `checkout.session.*` events settle it. Then, as for a session:
 * - succeeded: a redelivery for an oversold order retries its refund; a
 *   payment for an order that already failed (cancelled, closed at its
 *   deadline, or failed on a money mismatch) is refunded in full; a pending
 *   order paid after its outer bound (appPaymentLatestMinutes: as late as a
 *   web Checkout Session could have been paid, by the event's own time) is
 *   failed (seats released) and refunded in full; any other pending order is
 *   fulfilled when `amount_received` and `currency` are its total in AUD
 *   (settlePayment), else failed and refunded. Anything else (paid,
 *   refunded) was handled already.
 * - canceled: a pending order is failed and its seats released (our own
 *   cancel has usually done that already).
 * - payment_failed (a decline): for a pending order only, counted against
 *   the order and the buyer's account (APP_DECLINE_LIMITS); over either, the
 *   checkout is closed (limitAppDeclines). Below them nothing changes:
 *   the buyer can try again in the same sheet, and a payment intent left
 *   payable is cancelled at the pay deadline (the payment page, Back, or the
 *   sweeper, which rechecks one it found `processing`: ./checkout-expiry.ts).
 * A payment intent naming one of our orders whose recorded id is none, or
 * another payment intent, isn't the order's: logged (by short reference),
 * and when it succeeded a `manual_refund_required` exception is raised
 * (raiseManualRefund, `unrecorded_payment_intent`): nothing is fulfilled or
 * refunded for it automatically; a decline on it counts for nothing.
 * Logged by short reference only.
 */
export async function handlePaymentIntentEvent(
  deps: Deps,
  event: { id?: string; created: number },
  type: "payment_intent.succeeded" | "payment_intent.canceled" | "payment_intent.payment_failed",
  intent: Stripe.PaymentIntent,
  request?: Stripe.RequestOptions,
) {
  const eventId = event.id;
  const intentId = stripeId(intent.id);
  const orderId = intent.metadata?.orderId;
  if (!intentId || typeof orderId !== "string" || !ORDER_ID_PATTERN.test(orderId)) return;
  const order = await findOrder(deps.db, orderId);
  if (!order) return;
  if (order.stripeCheckoutSessionId !== intentId) {
    const recorded = order.stripeCheckoutSessionId;
    // A web Checkout Session's own payment intent (the order records the session): its session's events settle it.
    if (recorded && !isPaymentIntentId(recorded)) return;
    // A decline on a payment intent that isn't the order's: nothing to count, nothing to close.
    if (type === "payment_intent.payment_failed") return;
    // Our order, but not its payment intent: none recorded (its checkout never finished) or another one.
    const which = recorded ? "another payment intent is recorded on it" : "none is recorded on it";
    if (type === "payment_intent.succeeded") {
      await raiseManualRefund(
        deps,
        order.orderId,
        eventId,
        `A payment intent naming order ${orderReference(order.orderId)} succeeded, but ${which}: nothing issued or ` +
          "refunded automatically; refund it manually. See GET /api/admin/payment-exceptions.",
        { reason: "unrecorded_payment_intent", paymentIntentId: intentId },
      );
    } else {
      console.warn(`A payment intent naming order ${orderReference(order.orderId)} was cancelled, but ${which}: ignored.`);
    }
    return;
  }

  if (type === "payment_intent.canceled") {
    if (order.status === "pending") await failPendingOrder(deps, order);
    return;
  }
  // A decline: counted only while the order can still be paid (a closed or settled order's declines mean nothing).
  if (type === "payment_intent.payment_failed") {
    if (order.status === "pending") await countDeclineOnce(deps, eventId, () => limitAppDeclines(deps, order, intentId));
    return;
  }
  // A redelivery after a refund attempt failed: try the refund again.
  if (order.status === "oversold_refund_required") {
    await refundOversoldOrder(deps, order.orderId, order.stripePaymentIntentId ?? intentId, eventId, request);
    return;
  }
  // Paid for an order that had already failed (cancelled, closed at its deadline, or a money mismatch): refund it.
  if (order.status === "failed") {
    await refundPaymentForFailedOrder(deps, order.orderId, intentId, eventId, request);
    return;
  }
  // Already handled (Stripe redelivers): nothing left to do.
  if (order.status !== "pending") return;
  // Paid (by the event's own time, so a late redelivery is judged by when the payment happened) later than a web
  // Checkout Session could have been: our cancel never landed (Stripe unreachable at the deadline, no sweeper).
  // The same as a payment for a failed order: the order fails (seats released) and the payment is refunded in full.
  const paidAtMs = typeof event.created === "number" ? event.created * 1000 : Date.now();
  if (paidAtMs > Date.parse(order.createdAt) + appPaymentLatestMinutes(order) * 60_000) {
    console.warn(`Order ${orderReference(order.orderId)} was paid in the app after its checkout closed: failing the order.`);
    await failPendingOrder(deps, order);
    await refundPaymentForFailedOrder(deps, order.orderId, intentId, eventId, request);
    return;
  }
  // The order always has the buyer's email (the app must send it): nothing of Stripe's is used.
  await settlePayment(deps, order, eventId, intentId, { amount: intent.amount_received, currency: intent.currency }, {
    buyerEmail: null,
    request,
  });
}
