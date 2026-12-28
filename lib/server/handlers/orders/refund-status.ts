import type Stripe from "stripe";
import type { Deps } from "../../deps";
import { sendOpsAlertsSoon } from "../../email-outbox";
import { stripeErrorLabel } from "../../checkout-attempts";
import { ORDER_ID_PATTERN, orderReference } from "../../order-reference";
import type { OrderStatus } from "../../types";
import { expandableId, MAX_INT4, stripeId } from "./stripe-ids";

type RefundStatusResult = "opened" | "reopened" | "updated" | "unchanged" | "stale" | "resolved" | "not_found";

/** Where a refund's status came from: a webhook event (its id and creation time), or our own refund call (neither). */
interface RefundStatusSource {
  eventId?: string;
  /** Stripe's event `created` (Unix seconds): events older than the last applied are ignored. */
  eventCreated?: number;
  /** Our automatic refunds carry the order id in their metadata. */
  orderId?: string;
  /**
   * Our own refund call: the payment intent we asked Stripe to refund, used
   * only if the refund object doesn't name one (Stripe's always does).
   */
  paymentIntentId?: string;
  /** Bounds the status check's Stripe call, for a caller with a time limit of its own. */
  request?: Stripe.RequestOptions;
}

/** A refund status that needs a person: the refund didn't (or hasn't yet) gone through. */
const REFUND_NEEDS_PERSON = new Set(["failed", "canceled", "requires_action"]);

function refundStatusOf(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^a-z_]/g, "").slice(0, 40) || "unknown" : "unknown";
}

function refundAmountOf(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_INT4 ? value : null;
}

/**
 * Before a refund is reported as not completed, its current status from
 * Stripe: events arrive out of order (a `succeeded` can come before the
 * older `requires_action` it replaced), and our own refund call's answer can
 * be a stored replay (Stripe's idempotency) of an older state. When Stripe
 * says the refund is fine now, that's what's recorded. When Stripe can't be
 * asked (or says something unusable), the reported status stands: the
 * database still drops an event older than the newest one it has for the
 * refund (private.refund_status_marks), and otherwise a person checks.
 * Logged by Stripe's error type and code only.
 */
async function confirmRefundStatus(deps: Deps, refundId: string, reported: string, label: string, request?: Stripe.RequestOptions) {
  try {
    const { refunds } = deps.stripe();
    const current = await (request ? refunds.retrieve(refundId, {}, request) : refunds.retrieve(refundId));
    if (current && current.id === refundId && typeof current.status === "string") {
      return { status: refundStatusOf(current.status), amount: refundAmountOf(current.amount) };
    }
    console.warn(`${label}: Stripe's answer for the refund had no usable status; acting on the reported ${reported}.`);
  } catch (err) {
    console.warn(`${label}: couldn't confirm the refund's status with Stripe (${stripeErrorLabel(err)}); acting on the reported ${reported}.`);
  }
  return undefined;
}

/**
 * A refund's status (refund.updated, refund.failed, charge.refund.updated, or
 * what our own refund call returned): private.record_refund_status records
 * our automatic refund on its oversold order (refunded once it succeeded),
 * then opens a payment exception for a refund that failed, was canceled or
 * requires action (above all a refund that failed after its order was
 * already voided: the buyer has neither tickets nor their money), and
 * resolves it if the same refund later succeeds. Nothing is ever restored or
 * refunded again automatically. An opened exception queues an ops alert.
 * A refund of a payment that isn't ours writes nothing. Logged by Stripe's
 * event id and the order's short reference: never the order id, the buyer or
 * the payment intent. Never throws for a payment that isn't ours.
 */
export async function recordRefundStatus(deps: Deps, refund: Stripe.Refund, source: RefundStatusSource) {
  const label = source.eventId ? `Stripe ${source.eventId}` : "Our refund call";
  const refundId = stripeId(refund.id);
  if (!refundId) {
    console.warn(`${label}: a refund without a usable id; ignored.`);
    return;
  }
  const paymentIntentId = expandableId(refund.payment_intent) ?? (source.eventId ? undefined : source.paymentIntentId);
  let status = refundStatusOf(refund.status);
  let amount = refundAmountOf(refund.amount);
  if (REFUND_NEEDS_PERSON.has(status)) {
    const confirmed = await confirmRefundStatus(deps, refundId, status, label, source.request);
    if (confirmed) {
      status = confirmed.status;
      amount = confirmed.amount ?? amount;
    }
  }
  const metadataOrderId = source.orderId && ORDER_ID_PATTERN.test(source.orderId) ? source.orderId : null;
  const created =
    source.eventCreated !== undefined && Number.isSafeInteger(source.eventCreated) && source.eventCreated > 0
      ? new Date(source.eventCreated * 1000).toISOString()
      : null;
  const [row] = await deps.db.query<{
    result: RefundStatusResult;
    order_id: string | null;
    order_status: OrderStatus | null;
    alert_queued: boolean;
  }>(
    `select result, order_id, order_status, alert_queued
       from private.record_refund_status($1, $2, $3, $4, $5, $6, $7::text::timestamptz)`,
    [refundId, paymentIntentId ?? null, metadataOrderId, status, amount, source.eventId ?? null, created],
  );
  if (row.result === "stale") {
    console.info(`${label}: an older refund status (${status}) than one already recorded for the refund; ignored.`);
    return;
  }
  const needsPerson = REFUND_NEEDS_PERSON.has(status);
  const exception =
    row.result === "opened" || row.result === "reopened" ? ` Payment exception ${row.result}.` : "";
  if (row.alert_queued) sendOpsAlertsSoon(deps);

  if (metadataOrderId) {
    // Our own automatic refund.
    if (needsPerson) {
      console.error(`${label}: refund for order ${orderReference(metadataOrderId)} ${status} — refund it manually.${exception}`);
    }
    return;
  }
  const reference = row.order_id ? orderReference(row.order_id) : undefined;
  const subject = reference
    ? `a refund of order ${reference}`
    : row.result === "not_found"
      ? "a refund of a payment with no order on record"
      : "a refund of a payment not yet matched to an order";
  if (needsPerson) {
    const voided = row.order_status === "refunded" ? " The order was already voided: the buyer has neither tickets nor their money." : "";
    console.error(
      `${label}: ${subject} (made outside Sheltüh) has status ${status}. Check it in the Stripe dashboard.${voided}${exception}`,
    );
  } else {
    console.info(`${label}: ${subject} (made outside Sheltüh) has status ${status}; charge.refunded records it.`);
  }
}
