import { stripeErrorLabel } from "../checkout-attempts";
import { orderKey } from "../client-key";
import { giveBackKeyedLimit, rateLimitSecret, takeKeyedLimit } from "../client-limits";
import type { Deps } from "../deps";
import { redactForLog } from "../email-address";
import { emailOpsNoticeOnce } from "../ops-notice";
import { orderReference } from "../order-reference";
import {
  closeUncheckedPayments,
  findUnreportedPayment,
  flagRefundForPerson,
  flagUnsettledPayment,
  refundOversoldOrder,
  refundPaymentForFailedOrder,
} from "./orders";
import { clearUnpaidOrderDetails } from "./unpaid-details";

/**
 * Payments nobody comes back to by themselves (docs/architecture.md, "Payment
 * checks and alerts"), looked for after each checkout sweep
 * (./checkout-expiry.ts). Everything goes through the webhook's own paths and
 * Stripe idempotency keys, so running beside a webhook, or twice, settles or
 * refunds an order once.
 */

/** One run's bounds: nothing new is started after `budgetMs`; each Stripe call is capped, the next run being the retry. */
export const RECOVERY_RUN = { maxOrders: 10, budgetMs: 15_000 } as const;
/** How long the alert about unreported payments is waited for: a mail server that hangs mustn't use up the run. */
const ALERT_WAIT_MS = 5_000;
export const RECOVERY_STRIPE_REQUEST = { timeout: 10_000, maxNetworkRetries: 0 } as const;

/**
 * An automatic refund that never got through to Stripe is tried again from an
 * hour after its order was made (its webhook event has its own retries until
 * then), once an hour, and flagged for a person after a day. For longer than
 * UNREPORTED_PAYMENT lasts: an order settled on its last day may be owed one.
 */
export const STUCK_REFUND = { from: "1 hour", until: "16 days", flagAfter: "24 hours", every: "1 hour" } as const;

/**
 * Orders owed a refund that Stripe has no record of (no refund id) and nobody
 * has been told about: charged but not fulfillable, or paid after they had
 * failed. An exception about anything else, or another payment, doesn't stop
 * it; one an admin has resolved for this payment does, as it stops the
 * refund itself (settledByPerson, ./orders.ts). At most hourly (a scan of `orders`: such an order is rare, so it
 * has no index of its own).
 */
export async function retryStuckRefunds(deps: Deps, deadline: number): Promise<number> {
  // Before the hour's turn is taken: a run with no time left leaves it to the next one.
  if (Date.now() >= deadline) return 0;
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
        and o.amount_refunded_cents < o.total_cents
        and o.created_at between now() - $2::interval and now() - $1::interval
        and not exists (select 1 from private.payment_exceptions e
                         where e.order_id = o.id and e.kind = 'manual_refund_required'
                           and (e.details ->> 'reason' in ('refund_refused', 'refund_unconfirmed', 'refund_not_repeated')
                                or (e.resolution = 'admin'
                                    and (e.payment_intent_id is null or e.payment_intent_id = o.stripe_payment_intent_id))))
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

/**
 * A paid checkout whose webhook never settled it, from this long after its
 * order was made (Stripe's event normally takes seconds) and for two weeks.
 * Each order is asked about at most once per `perOrder` window. One that still
 * can't be checked or settled after `flagAfter` is flagged for a person, long
 * before it's left alone.
 */
export const UNREPORTED_PAYMENT = {
  from: "30 minutes",
  until: "14 days",
  flagAfter: "24 hours",
  perOrder: { bucket: "unreported_payment", hits: 1, window: "30 minutes" },
} as const;

/**
 * Orders still pending although Stripe told the sweeper their checkout is
 * complete (private.checkout_expiry_checks): the event was lost, or keeps
 * failing here. Those Stripe reports paid are alerted about, then settled as
 * the webhook would have (findUnreportedPayment): tickets issued, or refunded
 * when they can't be. One whose event has ended, or whose payment is disputed
 * or can't be judged, is only flagged for a person; those already flagged are
 * looked at last (a refund made in Stripe since settles them) and left out of
 * the email. So is one that keeps failing here for a day; that flag closes
 * once the order has settled, here or by its event (closeUncheckedPayments).
 *
 * The run can be cut off at any point, so what tells people comes first: a
 * flag is stored with its alert, and the email about the others is sent
 * before any is settled (at most one an hour), but waited for only
 * ALERT_WAIT_MS. Nothing is started after `deadline`, except that a run which
 * found payments always settles one, so slow runs still get through them; an
 * order that wasn't reached gives its turn back, so the next run has it.
 */
export async function settleUnreportedPayments(deps: Deps, deadline: number): Promise<number> {
  await closeUncheckedPayments(deps);
  const orders = await deps.db.query<{ id: string; intent: string | null; overdue: boolean; flagged: boolean }>(
    `select o.id, o.created_at < now() - $3::interval as overdue,
            exists (select 1 from private.payment_exceptions e where e.order_id = o.id and e.kind = 'manual_refund_required') as flagged,
            case when starts_with(o.stripe_checkout_session_id, 'pi_') then o.stripe_checkout_session_id end as intent
       from private.checkout_expiry_checks c
       join public.orders o on o.id = c.order_id
      where c.last_outcome = 'complete' and c.next_check_at is null and o.status = 'pending'
        and o.created_at between now() - $2::interval and now() - $1::interval
      order by flagged, o.created_at, o.id
      limit 50`,
    [UNREPORTED_PAYMENT.from, UNREPORTED_PAYMENT.until, UNREPORTED_PAYMENT.flagAfter],
  );
  if (orders.length === 0) return 0;
  const secret = rateLimitSecret(deps, "the per-order limit on checking for unreported payments was skipped");
  type Order = (typeof orders)[number];
  const flagIfOverdue = async ({ id, intent, overdue }: Order) => {
    if (overdue) await flagUnsettledPayment(deps, id, intent ?? undefined, "payment_unchecked");
  };
  const paid: { order: Order; settle: () => Promise<boolean> }[] = [];
  let asked = 0;
  for (const order of orders) {
    const { id } = order;
    if (asked >= RECOVERY_RUN.maxOrders || Date.now() >= deadline) break;
    if (secret && !(await takeKeyedLimit(deps.db, orderKey(id, secret), UNREPORTED_PAYMENT.perOrder))) continue;
    asked += 1;
    try {
      const payment = await findUnreportedPayment(deps, id, RECOVERY_STRIPE_REQUEST);
      if (payment?.review) await flagUnsettledPayment(deps, id, payment.paymentIntentId, payment.review);
      else if (payment) paid.push({ order, settle: payment.settle });
    } catch (err) {
      console.warn(`Order ${orderReference(id)}'s payment couldn't be checked with Stripe (${stripeErrorLabel(err)}).`);
      await flagIfOverdue(order);
    }
  }
  // Those a person has been told about already aren't news every hour.
  const news = paid.filter(({ order }) => !order.flagged);
  if (news.length > 0) {
    try {
      const sent = emailOpsNoticeOnce(deps, "unreported-payment", "1 hour", {
        title: "Paid orders weren't confirmed by Stripe's webhook",
        lead: "Stripe has these payments, but their webhook event didn't settle the order. They're settled next, without it, unless one turns out to need a person (that's a separate email).",
        facts: news.map(({ order }) => `Order: ${orderReference(order.id)}`),
        todo: [
          "Check each order: its tickets are issued, or it's refunded if they couldn't be.",
          "In Stripe, Developers, Webhooks: check that the endpoint is enabled and see why its deliveries failed.",
          "This is sent at most once an hour: later orders are in the log.",
        ],
        raisedAt: new Date(),
      });
      await within(ALERT_WAIT_MS, sent);
    } catch (err) {
      // The buyers' tickets matter more than the email; the next order found this way sends it.
      console.error("The alert about unreported payments wasn't emailed:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    }
  }
  let settled = 0;
  for (const [i, { order, settle }] of paid.entries()) {
    const { id } = order;
    if (i > 0 && Date.now() >= deadline) {
      if (secret) await giveBackKeyedLimit(deps.db, orderKey(id, secret), UNREPORTED_PAYMENT.perOrder);
      continue;
    }
    const reference = orderReference(id);
    try {
      if (!(await settle())) continue;
      settled += 1;
      console.warn(`Order ${reference} was paid but its webhook never settled it: settled now.`);
    } catch (err) {
      const why = err instanceof Error ? redactForLog(err.message) : "unknown error";
      console.error(`Order ${reference} was paid but couldn't be settled; tried again later: ${why}`);
      await flagIfOverdue(order);
    }
  }
  return settled;
}

/** `work`'s result, or an error once `ms` have passed without one (it isn't stopped, only no longer waited for). */
async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer after ${ms / 1000} seconds`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs each check on its own: one failing never stops the others, or the sweep before them. */
export async function runPaymentRecovery(deps: Deps): Promise<void> {
  const deadline = Date.now() + RECOVERY_RUN.budgetMs;
  for (const [name, check] of [
    ["unreported payments", settleUnreportedPayments],
    ["stuck refunds", retryStuckRefunds],
    ["unpaid orders' names and emails cleared:", clearUnpaidOrderDetails],
  ] as const) {
    try {
      const count = await check(deps, deadline);
      if (count > 0) console.info(`Payment recovery: ${count} ${name} handled.`);
    } catch (err) {
      console.error(`Payment recovery (${name}) failed:`, redactForLog(err instanceof Error ? err.message : "unknown error"));
    }
  }
}
