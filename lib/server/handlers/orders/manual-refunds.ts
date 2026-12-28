import type { Deps } from "../../deps";
import { sendOpsAlertsSoon } from "../../email-outbox";
import { orderReference } from "../../order-reference";

/**
 * Why a payment needs refunding by hand (raiseManualRefund), stored as the
 * exception's `details.reason`:
 * - `no_payment_intent`: an automatic refund we couldn't even ask for (no
 *   payment intent on record);
 * - `unrecorded_payment_intent`: the app's payment intent succeeded, naming
 *   one of our orders in its metadata, but isn't the one recorded on that
 *   order (handlePaymentIntentEvent): nothing is fulfilled or refunded
 *   automatically for it;
 * - `refund_refused`: Stripe refused our automatic refund (refundRefused);
 * - `refund_unconfirmed`: our automatic refund still hasn't gone through a day
 *   after the order (retryStuckRefunds, ./payment-recovery.ts);
 * - `refund_not_repeated`: an automatic refund we didn't ask for, because a
 *   person had already resolved another exception about this payment
 *   (settledByPerson).
 * And a payment found with no event (findUnreportedPayment) that isn't
 * settled until a person has looked:
 * - `event_ended`: its event is over, so tickets would be no use;
 * - `payment_disputed`: the buyer's bank is already asking for it back;
 * - `payment_unchecked`: whether it was refunded couldn't be read, or it
 *   still couldn't be checked or settled a day after the order.
 */
type ManualRefundReason =
  | "no_payment_intent"
  | "unrecorded_payment_intent"
  | "refund_refused"
  | "refund_unconfirmed"
  | "refund_not_repeated"
  | UnsettledReason;

export type UnsettledReason = "event_ended" | "payment_disputed" | "payment_unchecked";

/**
 * A payment that must be refunded by hand: a `manual_refund_required` payment
 * exception (one open per order; `paymentIntentId`, when known, is stored on
 * it for the person refunding) and an ops alert. One already open takes the
 * new reason, and is alerted about again when that's a different one (what to
 * do has changed), within the same daily cap. Logged by short reference.
 */
export async function raiseManualRefund(
  deps: Deps,
  orderId: string,
  eventId: string | undefined,
  message: string,
  options: { reason?: ManualRefundReason; paymentIntentId?: string } = {},
) {
  console.error(message);
  // `before` locks the open one, so of two raised at once only the one that changes the reason is alerted about.
  const [row] = await deps.db.query<{ alert_queued: boolean; alerted_again: string | null }>(
    `with before as materialized (
       select e.details ->> 'reason' as reason from private.payment_exceptions e
        where e.kind = 'manual_refund_required' and e.order_id = $1 and e.status = 'open' for update
     ), raised as materialized (
       select r.exception_id, r.outcome, r.alert_queued, b.reason as reason_before
         from (select max(reason) as reason from before) b
        cross join lateral private.raise_payment_exception('manual_refund_required', $1, $3, null, $2, null,
          jsonb_strip_nulls(jsonb_build_object('reason', $4::text,
            'orderStatus', (select o.status::text from public.orders o where o.id = $1),
            'totalCents', (select o.total_cents from public.orders o where o.id = $1),
            'supportCents', (select o.support_cents from public.orders o where o.id = $1)))) r
     ), again as (
       insert into private.email_outbox (kind, payment_exception_id)
       select 'ops_alert', r.exception_id from raised r
        where case when r.outcome = 'updated' and r.reason_before <> $4::text
                   then private.take_platform_rate_limit('ops_alerts', 20, interval '24 hours') end
       on conflict do nothing
       returning payment_exception_id
     )
     select r.alert_queued, (select a.payment_exception_id from again a) as alerted_again from raised r`,
    [orderId, eventId ?? null, options.paymentIntentId ?? null, options.reason ?? "no_payment_intent"],
  );
  if (row.alerted_again) {
    await deps.db.query(`update private.payment_exceptions set alerted_at = now() where id = $1`, [row.alerted_again]);
  }
  if (row.alert_queued || row.alerted_again) sendOpsAlertsSoon(deps);
}

/**
 * An automatic refund that a person now has to make: flagged and alerted
 * once per order. While Stripe keeps redelivering the event each try fails
 * the same way, so a flag already raised for the order, resolved or not,
 * isn't raised again.
 */
export async function flagRefundForPerson(
  deps: Deps,
  orderId: string,
  eventId: string | undefined,
  paymentIntentId: string,
  reason: "refund_refused" | "refund_unconfirmed" | "refund_not_repeated",
) {
  const [flagged] = await deps.db.query(
    `select 1 from private.payment_exceptions e
      where e.order_id = $1 and e.kind = 'manual_refund_required'
        and e.details ->> 'reason' in ('refund_refused', 'refund_unconfirmed', 'refund_not_repeated')
      limit 1`,
    [orderId],
  );
  if (flagged) return;
  const why = {
    refund_refused: "was refused by Stripe",
    refund_unconfirmed: "hasn't gone through after a day",
    refund_not_repeated: "wasn't asked for, because a person had already dealt with this payment",
  }[reason];
  await raiseManualRefund(
    deps,
    orderId,
    eventId,
    `The automatic refund of order ${orderReference(orderId)} ${why}: refund it manually. See GET /api/admin/payment-exceptions.`,
    { reason, paymentIntentId },
  );
}

/**
 * Whether an admin has already resolved a `manual_refund_required` exception
 * for this payment (one that closed by itself, closeUncheckedPayments, doesn't count): they've decided what happens to the money, and may have
 * returned it, so no automatic refund is asked for again, however often its
 * event is delivered. (One about another payment of the same order, by its
 * payment intent, doesn't count.) The order is flagged once if this is news
 * to whoever resolved it (flagRefundForPerson).
 */
export async function settledByPerson(deps: Deps, orderId: string, paymentIntentId: string, eventId: string | undefined): Promise<boolean> {
  const [resolved] = await deps.db.query(
    `select 1 from private.payment_exceptions e
      where e.order_id = $1 and e.kind = 'manual_refund_required' and e.resolution = 'admin'
        and (e.payment_intent_id is null or e.payment_intent_id = $2)
      limit 1`,
    [orderId, paymentIntentId],
  );
  if (!resolved) return false;
  console.warn(`Order ${orderReference(orderId)}: a person has already dealt with its refund; Stripe isn't asked again.`);
  await flagRefundForPerson(deps, orderId, eventId, paymentIntentId, "refund_not_repeated");
  return true;
}

/**
 * A payment Stripe has for a pending order that isn't settled until a person
 * has looked (UnsettledReason): flagged and alerted once per order and
 * reason. Not once the order has settled (its own paths flag what's wrong
 * then), and `payment_unchecked` says nothing new about an order already
 * flagged for a more telling reason, nor takes over an open exception about
 * another payment (`unrecorded_payment_intent`). An exception and its outbox job, so
 * nothing is lost if the run that found it is cut off.
 */
export async function flagUnsettledPayment(deps: Deps, orderId: string, paymentIntentId: string | undefined, reason: UnsettledReason) {
  const [toFlag] = await deps.db.query(
    `select 1 from public.orders o
      where o.id = $1 and o.status = 'pending'
        and not exists (select 1 from private.payment_exceptions e
                         where e.order_id = o.id and e.kind = 'manual_refund_required'
                           and (e.details ->> 'reason' = $2
                                or ($2 = 'payment_unchecked'
                                    and (e.details ->> 'reason' in ('event_ended', 'payment_disputed')
                                         or (e.details ->> 'reason' = 'unrecorded_payment_intent' and e.status = 'open')))))`,
    [orderId, reason],
  );
  if (!toFlag) return;
  await raiseManualRefund(
    deps,
    orderId,
    undefined,
    `Order ${orderReference(orderId)} was paid but its event never arrived, and it needs a person (${reason}): ` +
      "nothing issued or refunded. See GET /api/admin/payment-exceptions.",
    { reason, paymentIntentId },
  );
}

/**
 * Closes the `payment_unchecked` exception of an order that has settled since
 * (every such order, without `orderId`): what it advises, sending the event
 * again or refunding, is no longer wanted. Only once its tickets are issued or
 * its refund is made (a failed order stays `failed`, with the refund on it):
 * until then it's what tells a person. And only when it's about the order's
 * own payment.
 */
export async function closeUncheckedPayments(deps: Deps, orderId?: string): Promise<void> {
  await deps.db.query(
    `update private.payment_exceptions e
        set status = 'resolved', resolution = 'auto', resolved_at = now(), resolution_note = 'The order was settled.'
       from public.orders o
      where e.kind = 'manual_refund_required' and e.status = 'open' and e.details ->> 'reason' = 'payment_unchecked'
        and o.id = e.order_id and ($1::text is null or o.id = $1)
        and (e.payment_intent_id is null or e.payment_intent_id = o.stripe_payment_intent_id)
        and (o.status in ('paid', 'refunded')
             or (o.status = 'failed' and (o.stripe_refund_id is not null or o.amount_refunded_cents >= o.total_cents)))`,
    [orderId ?? null],
  );
}
