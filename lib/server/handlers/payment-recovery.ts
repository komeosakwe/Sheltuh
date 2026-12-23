import { stripeErrorLabel } from "../checkout-attempts";
import type { Deps } from "../deps";
import { redactForLog } from "../email-address";
import { orderReference } from "../order-reference";
import { flagRefundForPerson, refundOversoldOrder, refundPaymentForFailedOrder } from "./orders";

/**
 * Payments nobody comes back to by themselves (docs/architecture.md, "Payment
 * checks and alerts"), looked for after each checkout sweep
 * (./checkout-expiry.ts). Everything goes through the webhook's own paths and
 * Stripe idempotency keys, so running beside a webhook, or twice, settles or
 * refunds an order once.
 */

/** One run's bounds: nothing new is started after `budgetMs`; each Stripe call is capped, the next run being the retry. */
export const RECOVERY_RUN = { maxOrders: 10, budgetMs: 15_000 } as const;
export const RECOVERY_STRIPE_REQUEST = { timeout: 10_000, maxNetworkRetries: 0 } as const;

/**
 * An automatic refund that never got through to Stripe is tried again from an
 * hour after its order was made (its webhook event has its own retries until
 * then) for a week, once an hour, and flagged for a person after a day.
 */
export const STUCK_REFUND = { from: "1 hour", until: "7 days", flagAfter: "24 hours", every: "1 hour" } as const;

/**
 * Orders owed a refund that Stripe has no record of (no refund id) and nobody
 * has been told about: charged but not fulfillable, or paid after they had
 * failed. At most hourly (a scan of `orders`: such an order is rare, so it
 * has no index of its own).
 */
export async function retryStuckRefunds(deps: Deps, deadline: number): Promise<number> {
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_platform_rate_limit('stuck_refunds', 1, $1::interval) as allowed`,
    [STUCK_REFUND.every],
  );
  if (!allowed) return 0;
  const orders = await deps.db.query<{ id: string; status: string; payment_intent: string; overdue: boolean }>(
    `select o.id, o.status::text as status, o.stripe_payment_intent_id as payment_intent,
            o.created_at < now() - $3::interval as overdue
       from public.orders o
      where o.status in ('oversold_refund_required', 'failed')
        and o.stripe_payment_intent_id is not null and o.stripe_refund_id is null
        and o.created_at between now() - $2::interval and now() - $1::interval
        and not exists (select 1 from private.payment_exceptions e
                         where e.order_id = o.id and e.kind = 'manual_refund_required')
      order by o.created_at, o.id
      limit $4`,
    [STUCK_REFUND.from, STUCK_REFUND.until, STUCK_REFUND.flagAfter, RECOVERY_RUN.maxOrders],
  );
  let tried = 0;
  for (const order of orders) {
    if (Date.now() >= deadline) break;
    tried += 1;
    const refund = order.status === "failed" ? refundPaymentForFailedOrder : refundOversoldOrder;
    try {
      await refund(deps, order.id, order.payment_intent, undefined, RECOVERY_STRIPE_REQUEST);
    } catch (err) {
      console.warn(`Order ${orderReference(order.id)}'s refund still hasn't gone through (${stripeErrorLabel(err)}).`);
      if (order.overdue) await flagRefundForPerson(deps, order.id, undefined, order.payment_intent, "refund_unconfirmed");
    }
  }
  return tried;
}

/** Runs each check on its own: one failing never stops the others, or the sweep before them. */
export async function runPaymentRecovery(deps: Deps): Promise<void> {
  const deadline = Date.now() + RECOVERY_RUN.budgetMs;
  for (const [name, check] of [["stuck refunds", retryStuckRefunds]] as const) {
    try {
      const count = await check(deps, deadline);
      if (count > 0) console.info(`Payment recovery: ${count} ${name} handled.`);
    } catch (err) {
      console.error(`Payment recovery (${name}) failed:`, redactForLog(err instanceof Error ? err.message : "unknown error"));
    }
  }
}
