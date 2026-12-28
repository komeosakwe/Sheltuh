import type Stripe from "stripe";
import { type Db } from "../../db";
import type { Deps } from "../../deps";
import { queueNotReservedEmail, sendOpsAlertsSoon } from "../../email-outbox";
import { stripeErrorLabel, stripeOutcomeUnknown } from "../../checkout-attempts";
import { ORDER_ID_PATTERN, orderReference } from "../../order-reference";
import { payoutsSchemaMissing } from "../../payout-schema";
import { flagRefundForPerson, raiseManualRefund, settledByPerson } from "./manual-refunds";
import { recordRefundStatus } from "./refund-status";
import { expandableId, MAX_INT4, stripeId } from "./stripe-ids";

/**
 * Stripe's answer to refunding a charge that's already refunded in full
 * (someone refunded it in the dashboard first, or an earlier attempt of ours
 * did). Nothing more can be refunded, so it's done: not an error to retry.
 */
function isChargeAlreadyRefunded(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "charge_already_refunded";
}

/**
 * Whether Stripe refused the refund itself (a 4xx: not refundable, disputed,
 * a key without the permission), so asking again won't help until someone
 * acts. Not when Stripe couldn't be reached, was rate limiting or failed
 * itself (stripeOutcomeUnknown, 5xx): the next try settles those.
 */
function refundRefused(err: unknown): boolean {
  if (stripeOutcomeUnknown(err) || typeof err !== "object" || err === null) return false;
  const { type, statusCode } = err as { type?: unknown; statusCode?: unknown };
  return typeof type === "string" && type.startsWith("Stripe") && typeof statusCode === "number" && statusCode >= 400 && statusCode < 500;
}

/**
 * The flags an automatic refund sends for a destination charge: the organiser's transfer is reversed and the
 * application fee refunded, so the refund costs the platform nothing. An order paid by separate charge and
 * transfer ('transfer', DELAYED_PAYOUTS) has no transfer yet at this point (it is only sent after the
 * event) and no application fee on the charge, and Stripe refuses these flags on a charge that has neither:
 * the platform's own balance pays the refund, and the transfer job never sends it (the order isn't paid).
 * Read from the order, never from the environment, so every retry of a refund sends Stripe the same
 * parameters. An unknown order is a destination order, as today.
 */
async function refundReversalFlags(db: Db, orderId: string): Promise<{ reverse_transfer?: true; refund_application_fee?: true }> {
  let payoutMethod: string | undefined;
  try {
    const [row] = await db.query<{ payout_method: string }>(`select payout_method from public.orders where id = $1`, [orderId]);
    payoutMethod = row?.payout_method;
  } catch (err) {
    // Before 20261119000000_delayed_payouts.sql is applied every order is a destination order, as it always was.
    if (!(await payoutsSchemaMissing(db, err))) throw err;
  }
  return payoutMethod === "transfer" ? {} : { reverse_transfer: true, refund_application_fee: true };
}

/**
 * Refunds a paid order that couldn't be fulfilled (sold out, or the event
 * was unpublished, before payment confirmed) — including Sheltüh's fee and
 * the organiser's transfer. Stripe's idempotency key makes a retry (e.g.
 * Stripe redelivering the webhook after an earlier attempt failed) refund at
 * most once. A charge already refunded in full (e.g. in the dashboard) is
 * done: the order is marked refunded. Throws on any other failure so the
 * webhook returns 500 and Stripe tries again later; one Stripe refuses is
 * flagged for a person first (flagRefundForPerson), and one a person has
 * dealt with is never asked for again (settledByPerson). `request` bounds
 * the Stripe calls for a caller with a time limit of its own.
 */
export async function refundOversoldOrder(
  deps: Deps,
  orderId: string,
  paymentIntentId: string | undefined,
  eventId?: string,
  request: Stripe.RequestOptions = {},
) {
  await queueNotReservedEmail(deps, orderId);
  if (!paymentIntentId) {
    await raiseManualRefund(
      deps,
      orderId,
      eventId,
      `Order ${orderReference(orderId)} couldn't be fulfilled and has no payment intent on record — refund it manually.`,
    );
    return;
  }
  if (await settledByPerson(deps, orderId, paymentIntentId, eventId)) return;
  let refund: Stripe.Refund;
  try {
    refund = await deps.stripe().refunds.create(
      {
        payment_intent: paymentIntentId,
        ...(await refundReversalFlags(deps.db, orderId)),
        metadata: { orderId, reason: "could_not_fulfil_after_payment" },
      },
      { ...request, idempotencyKey: `oversold-refund-${orderId}` },
    );
  } catch (err) {
    if (refundRefused(err) && !isChargeAlreadyRefunded(err)) {
      await flagRefundForPerson(deps, orderId, eventId, paymentIntentId, "refund_refused");
    }
    if (!isChargeAlreadyRefunded(err)) throw err;
    await deps.db.query(`update public.orders set status = 'refunded' where id = $1 and status = 'oversold_refund_required'`, [
      orderId,
    ]);
    console.info(`Order ${orderReference(orderId)} couldn't be fulfilled; its payment was already refunded in full in Stripe: marked refunded.`);
    return;
  }
  // Our own call's answer, not an event: no Stripe event id or time (the webhook's event is the checkout's, not this refund's).
  await recordRefundStatus(deps, refund, { orderId, paymentIntentId, request: cappedOnly(request) });
}

/**
 * A payment for an order that had already failed: its checkout errored or was
 * cancelled, or its session expired, before Stripe reported the payment
 * (e.g. a delayed payment method, or a session Stripe created although the
 * call to create it failed), or the payment's amount or currency wasn't the
 * order's (failMismatchedOrder failed it). There's nothing to fulfil it with
 * (a seated order's seats were released), so it's refunded in full, Sheltüh's
 * fee and the organiser's transfer included, as for an oversold order.
 * Stripe's idempotency key (per order) and the refund id recorded on the
 * order make a redelivery refund at most once; a charge already refunded in
 * full is done. The refund's metadata reason is `amount_mismatch` when the
 * order has an `amount_mismatch` exception (any status), else
 * `paid_after_order_failed`: decided from the database, so every retry sends
 * Stripe the same parameters. The payment intent is recorded on the order
 * before Stripe is asked, so the refund's charge.refunded finds the order
 * (and changes nothing: it isn't paid) instead of being held as a refund
 * "before its payment was recorded". The order stays `failed`. Logged by the
 * order's short reference only. A refund Stripe refuses is flagged for a
 * person (flagRefundForPerson); one a person has dealt with isn't asked for
 * again (settledByPerson); one already made in full is recorded on the order
 * (amount_refunded_cents), so the hourly retry leaves it alone. Throws on any
 * other Stripe error so the webhook returns 500 and Stripe redelivers.
 * `request`: as refundOversoldOrder.
 */
export async function refundPaymentForFailedOrder(
  deps: Deps,
  orderId: string,
  paymentIntentId: string | undefined,
  eventId?: string,
  request: Stripe.RequestOptions = {},
) {
  const reference = orderReference(orderId);
  if (!paymentIntentId) {
    await raiseManualRefund(
      deps,
      orderId,
      eventId,
      `Order ${reference} was paid after it failed, with no payment intent on record — refund it manually.`,
    );
    return;
  }
  const [row] = await deps.db.query<{ stripe_refund_id: string | null; mismatched: boolean }>(
    `select o.stripe_refund_id,
            exists (select 1 from private.payment_exceptions e
                     where e.order_id = o.id and e.kind = 'amount_mismatch') as mismatched
       from public.orders o
      where o.id = $1 and o.status = 'failed'`,
    [orderId],
  );
  if (!row || row.stripe_refund_id) return;
  // Recorded before Stripe is asked (if the order has none yet), so every webhook about this refund finds the order.
  await deps.db.query(
    `update public.orders set stripe_payment_intent_id = $2
      where id = $1 and status = 'failed' and stripe_payment_intent_id is null`,
    [orderId, paymentIntentId],
  );
  if (await settledByPerson(deps, orderId, paymentIntentId, eventId)) return;
  const reason = row.mismatched ? "amount_mismatch" : "paid_after_order_failed";
  console.warn(
    row.mismatched
      ? `Order ${reference} was paid with a different amount or currency from its total: refunding the payment.`
      : `Order ${reference} was paid after it failed: refunding the payment.`,
  );
  let refund: Stripe.Refund;
  try {
    refund = await deps.stripe().refunds.create(
      {
        payment_intent: paymentIntentId,
        ...(await refundReversalFlags(deps.db, orderId)),
        metadata: { orderId, reason },
      },
      { ...request, idempotencyKey: `failed-order-refund-${orderId}` },
    );
  } catch (err) {
    if (refundRefused(err) && !isChargeAlreadyRefunded(err)) {
      await flagRefundForPerson(deps, orderId, eventId, paymentIntentId, "refund_refused");
    }
    if (!isChargeAlreadyRefunded(err)) throw err;
    // Refunded in full already (e.g. in the dashboard): nothing more to ask for, now or by the hourly retry.
    await deps.db.query(
      `update public.orders set amount_refunded_cents = greatest(amount_refunded_cents, total_cents) where id = $1 and status = 'failed'`,
      [orderId],
    );
    console.info(`Order ${reference}'s payment was already refunded in full in Stripe.`);
    return;
  }
  // Recorded so a redelivery doesn't ask again.
  await deps.db.query(`update public.orders set stripe_refund_id = $2 where id = $1 and status = 'failed'`, [orderId, refund.id]);
  // Our own call's answer, not an event: no Stripe event id or time.
  await recordRefundStatus(deps, refund, { orderId, paymentIntentId, request: cappedOnly(request) });
}

/** `request` when it says anything: the webhook's own calls keep Stripe's defaults. */
const cappedOnly = (request: Stripe.RequestOptions) => (Object.keys(request).length > 0 ? request : undefined);

/** Stripe answered that the object doesn't exist (HTTP 404, code resource_missing): the only failure that proves a payment isn't ours. */
export function isStripeNotFound(err: unknown): boolean {
  const { statusCode, code } = (typeof err === "object" && err !== null ? err : {}) as { statusCode?: unknown; code?: unknown };
  return statusCode === 404 || code === "resource_missing";
}

type PaymentRefundResult = "refunded" | "partial" | "unchanged" | "deferred" | "not_found";

/**
 * The connected account an early refund (one that arrives before its payment is recorded) of a separate charge
 * and transfer belongs to: the organiser of the 'transfer' order that the charge's metadata names (the
 * payment intent's, which the charge inherits; the payment intent is asked for when the charge lacks it).
 * Undefined when the payment is already recorded (the destination is then not needed), the charge isn't one
 * of those, or Stripe says it has no such payment intent (logged by error type and code; the refund is then
 * dropped as not ours). Any other Stripe failure is thrown, so the webhook is answered 500 and retried.
 */
async function organiserAccountOfCharge(
  deps: Deps,
  charge: Stripe.Charge,
  paymentIntentId: string,
  request?: Stripe.RequestOptions,
): Promise<string | undefined> {
  const [recorded] = await deps.db.query(`select 1 from public.orders where stripe_payment_intent_id = $1 limit 1`, [paymentIntentId]);
  if (recorded) return undefined;
  let orderId = charge.metadata?.orderId;
  if (!orderId || !ORDER_ID_PATTERN.test(orderId)) {
    try {
      const { paymentIntents } = deps.stripe();
      const paymentIntent = await (request ? paymentIntents.retrieve(paymentIntentId, {}, request) : paymentIntents.retrieve(paymentIntentId));
      orderId = paymentIntent.metadata?.orderId;
    } catch (err) {
      // Only Stripe saying there is no such payment means it isn't ours. Anything else (a timeout, a 5xx, rate
      // limiting, our key failing) is unknown: rethrown, so the webhook answers 500 and Stripe sends it again,
      // instead of dropping the refund of one of our payments for good.
      if (!isStripeNotFound(err)) throw err;
      console.warn(`A refund's payment intent is unknown to Stripe (${stripeErrorLabel(err)}); treated as not ours.`);
      return undefined;
    }
  }
  if (!orderId || !ORDER_ID_PATTERN.test(orderId)) return undefined;
  try {
    const [row] = await deps.db.query<{ stripe_account_id: string | null }>(
      `select g.stripe_account_id from public.orders o join public.organisers g on g.id = o.organiser_id
        where o.id = $1 and o.payout_method = 'transfer'`,
      [orderId],
    );
    return row?.stripe_account_id ?? undefined;
  } catch (err) {
    // Before 20261119000000_delayed_payouts.sql there are no transfer orders, so no charge of that kind.
    if (!(await payoutsSchemaMissing(deps.db, err))) throw err;
    return undefined;
  }
}

/**
 * charge.refunded: a refund of one of our payments, whoever made it (usually
 * the Stripe dashboard). charge.amount_refunded is cumulative and
 * charge.refunded is true once it covers the whole charge. Only a full refund
 * (Stripe's `refunded`, or at least the order's total refunded) voids a paid
 * order (`refunded`, tickets void, inventory released); any other refund is
 * partial, whatever its amount (nothing is inferred from it: tickets only,
 * Support Sheltüh only or anything else), and is recorded with a payment
 * exception for a person, the tickets left valid
 * (private.record_payment_refund, 20261111000300_refund_no_inference.sql).
 * One that arrives before its order's payment is recorded, for a payment to
 * one of our organisers' accounts, is held for fulfilment (`deferred`) and
 * judged by the same rule then: in full, nothing is issued; in part, the
 * tickets are issued and flagged. Never throws for a payment that isn't ours
 * (Stripe would retry it for days), but does for a failure to find that out
 * (Stripe unreachable: organiserAccountOfCharge), so the webhook answers 500
 * and the refund is delivered again. Returns the result (undefined when the
 * charge was unusable). `eventId` is undefined for a charge read from Stripe
 * rather than delivered (findUnreportedPayment), whose `request` bounds any
 * further call.
 */
export async function recordPaymentRefund(
  deps: Deps,
  eventId: string | undefined,
  charge: Stripe.Charge,
  request?: Stripe.RequestOptions,
): Promise<PaymentRefundResult | undefined> {
  const source = eventId ? `Stripe ${eventId}` : "A payment read from Stripe";
  const paymentIntentId = expandableId(charge.payment_intent);
  const amount = charge.amount_refunded;
  if (
    !paymentIntentId ||
    typeof charge.refunded !== "boolean" ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    amount > MAX_INT4
  ) {
    console.warn(`${source}: charge.refunded without a usable payment intent or amount; ignored.`);
    return undefined;
  }
  // Only a charge paying out to one of our organisers can be held as an early refund. A destination charge
  // (payment_intent_data.transfer_data.destination, lib/server/checkout-attempts.ts) names the organiser's
  // account itself. A charge made for separate charges and transfers (DELAYED_PAYOUTS) has no transfer_data:
  // its organiser is the one of the order its metadata names (organiserAccountOfCharge).
  const destination =
    expandableId(charge.transfer_data?.destination) ?? (await organiserAccountOfCharge(deps, charge, paymentIntentId, request));
  const [row] = await deps.db.query<{ result: PaymentRefundResult; order_id: string | null }>(
    `select result, order_id from private.record_payment_refund($1, $2, $3, $4, $5, $6)`,
    [paymentIntentId, amount, charge.refunded, stripeId(charge.id) ?? null, destination ?? null, stripeId(eventId) ?? null],
  );
  // A transfer order's organiser share, not sent yet, is cancelled (refunded in full, and Stripe never asked to
  // create it) or held (in part, or in full when Stripe may have made it: outcome unknown); one already sent, or
  // possibly sent, can only be settled by a person: a payment exception and an ops alert. Run for every
  // delivery of the event (idempotent), whatever record_payment_refund made of it.
  let flag: { result: string; alert_queued: boolean } | undefined;
  try {
    [flag] = await deps.db.query<{ result: string; alert_queued: boolean }>(
      `select result, alert_queued from private.flag_transfer_after_refund($1, $2)`,
      [paymentIntentId, stripeId(eventId) ?? null],
    );
  } catch (err) {
    // Before 20261119000000_delayed_payouts.sql there are no transfers to cancel, hold or flag.
    if (!(await payoutsSchemaMissing(deps.db, err))) throw err;
  }
  if (flag?.alert_queued) sendOpsAlertsSoon(deps);
  if (flag?.result === "flagged") {
    console.error(
      `Order ${row.order_id ? orderReference(row.order_id) : "(unmatched)"} was refunded after its organiser's transfer was sent: reverse the transfer (a payment exception was opened).`,
    );
  }
  if (flag?.result === "unknown") {
    console.error(
      `Order ${row.order_id ? orderReference(row.order_id) : "(unmatched)"} was refunded in full while its organiser's transfer may already exist in Stripe: the transfer is held and a payment exception was opened (check Stripe, then cancel it in the transfer queue).`,
    );
  }
  // Logs name the order by its short reference only: never its id (the confirmation page's credential) or the buyer.
  const reference = row.order_id ? orderReference(row.order_id) : undefined;
  if (row.result === "unchanged" && (await settleRefundByPerson(deps.db, paymentIntentId, amount, charge.refunded))) {
    console.info(`Order ${reference} couldn't be fulfilled and was refunded in full by hand in Stripe: marked refunded.`);
  } else if (row.result === "refunded") {
    console.info(`Order ${reference} was refunded in full in Stripe: marked refunded, tickets void, inventory released.`);
  } else if (row.result === "partial") {
    // Needs a person: a payment exception (and an ops alert) as well as the log line.
    console.error(`Order ${reference} was partly refunded in Stripe; it stays paid and its tickets stay valid. Review it manually.`);
    sendOpsAlertsSoon(deps);
  } else if (row.result === "deferred") {
    console.warn(
      `${source}: charge.refunded arrived before its payment was recorded; held for the payment (a full refund voids the order, a partial one is flagged).`,
    );
  } else if (row.result === "not_found") {
    console.warn(`${source}: charge.refunded for a payment with no order on record; ignored.`);
  }
  return row.result;
}

/**
 * An order that couldn't be fulfilled and whose refund was left to a person
 * (a `manual_refund_required` exception, no refund of ours): refunded in full
 * in Stripe since, so it ends `refunded`, as its automatic refund would have
 * left it. private.record_payment_refund only settles paid orders. No tickets
 * or inventory to undo: none were issued or taken. Whether it was that.
 */
async function settleRefundByPerson(db: Db, paymentIntentId: string, amountRefunded: number, refunded: boolean): Promise<boolean> {
  const settled = await db.query(
    `update public.orders o set status = 'refunded', amount_refunded_cents = greatest(o.amount_refunded_cents, $2)
      where o.stripe_payment_intent_id = $1 and o.status = 'oversold_refund_required' and o.stripe_refund_id is null
        and ($3 or $2 >= o.total_cents)
        and exists (select 1 from private.payment_exceptions e where e.order_id = o.id and e.kind = 'manual_refund_required')
      returning 1`,
    [paymentIntentId, amountRefunded, refunded],
  );
  return settled.length > 0;
}
