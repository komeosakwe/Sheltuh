import type { Db } from "../../db";
import type { Deps } from "../../deps";
import { requireVerifiedCaller } from "../../auth";
import { stripeErrorLabel } from "../../checkout-attempts";
import { accountKey, orderKey, PLATFORM_KEY, stripeEventKey } from "../../client-key";
import { countedIfDone, giveBackKeyedLimit, keyedLimitOver, type KeyedLimit, rateLimitSecret, takeKeyedLimit } from "../../client-limits";
import { HttpError, type RateWindow, tooManyRequests, windowSeconds } from "../../http";
import { PAYMENT_SHEET_OFF } from "../../order-input";
import { orderReference } from "../../order-reference";
import type { OrderRecord } from "../../types";
import { fail } from "../../validation";
import { type CheckoutClose, closePendingCheckout } from "./close-checkout";

/**
 * The native app's payment sheet: card-testing protection (docs/architecture.md, "App checkout"). Used by
 * ./checkout.ts and ./seated-checkout.ts for a new app checkout, and by ./settlement.ts for a declined payment.
 */

/** requireAppBuyer's 400 (`fieldErrors.buyerEmail`): the app buys only for the signed-in account's own email. */
export const APP_BUYER_EMAIL_MISMATCH = "Use the email address you're signed in with.";

/** requireAppBuyer's 429 (`code: "account_declines_limited"`): the account's declines reached APP_DECLINE_LIMITS.perAccount. */
export const APP_DECLINES_LIMITED = "Too many card payments have been declined on your account. Try again later.";

/** A new app checkout's 429 (`code: "account_rate_limited"`): over APP_CHECKOUT_LIMITS.perAccount. */
export const APP_CHECKOUTS_LIMITED = "You've started a lot of checkouts in the last hour. Wait a while, then try again.";

/** An app checkout's verified buyer (requireAppBuyer). `accountKey`: their counters' key, null without the secret. */
export type AppBuyer = { email: string; accountKey: string | null };

/**
 * Card-testing protection for the native app's payment sheet (`paymentUi:
 * "payment_sheet"`; docs/architecture.md, "App checkout"): its checkout hands
 * out a payment intent's client secret, which could be confirmed again and
 * again. First, who's buying (requireAppBuyer): a signed-in member whose
 * email Supabase Auth has confirmed (401 without a valid token, 403
 * unconfirmed: requireVerifiedCaller), buying for that very address (`buyerEmail`, compared trimmed and case-insensitively; 400
 * `fieldErrors.buyerEmail` otherwise), so every app order's buyer is a
 * verified account and its declines count against that account. Then a repeat
 * of a request already answered gets that answer again, whatever the limits
 * say now. Then, for a new checkout (refuseLimitedAppBuyer):
 * - while the platform-wide decline breaker is tripped
 *   (APP_DECLINE_LIMITS.platform), the 503 of paying in the app being off
 *   (PAYMENT_SHEET_OFF), so the app sends the buyer to the web's checkout;
 * - 429 `account_declines_limited` (Retry-After: the rest of the window)
 *   while the account's decline counter is over APP_DECLINE_LIMITS.perAccount
 *   (a read: no hit).
 * Both only with `paymentUi`, after parsePaymentUi (its 503 when paying in
 * the app is off comes first) and requirePaymentSheetDetails, and before any
 * write or any Stripe call. The per-account creation
 * limit (countAppCheckout) and closing the account's other open app checkouts
 * (closeOtherAppCheckouts) come later, only for a new order. Paid orders
 * only: a free order ignores `paymentUi`, and the web's checkout (no
 * `paymentUi`) stays a guest checkout. Without the rate-limit secret the
 * per-account limits fail open (logged); the breaker never needs it.
 */
export async function requireAppBuyer(req: Request, deps: Deps, buyerEmail: string | null): Promise<AppBuyer> {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  if (!buyerEmail || caller.email.trim().toLowerCase() !== buyerEmail.trim().toLowerCase()) {
    fail({ buyerEmail: APP_BUYER_EMAIL_MISMATCH });
  }
  const secret = rateLimitSecret(deps, "the app checkout's per-account limits were skipped");
  return { email: caller.email, accountKey: secret ? accountKey(caller.email, secret) : null };
}

/** The decline limits on a new app checkout (requireAppBuyer's comment): reads only, no hit taken. */
export async function refuseLimitedAppBuyer(deps: Deps, buyer: AppBuyer): Promise<void> {
  if ((await keyedLimitOver(deps.db, PLATFORM_KEY, declineCounter(APP_DECLINE_LIMITS.platform))) !== null) {
    throw new HttpError(503, PAYMENT_SHEET_OFF, { paymentUi: PAYMENT_SHEET_OFF });
  }
  if (!buyer.accountKey) return;
  const wait = await keyedLimitOver(deps.db, buyer.accountKey, declineCounter(APP_DECLINE_LIMITS.perAccount));
  if (wait !== null) throw tooManyRequests(APP_DECLINES_LIMITED, wait, undefined, { code: "account_declines_limited" });
}

/**
 * Makes a new app order (`createOrder`: the attempt's, never for a replay or a reused order) as one of the account's
 * hourly app checkouts (APP_CHECKOUT_LIMITS.perAccount): 429 `account_rate_limited` over it, before the order is
 * written. Only an order that was made counts: one refused (sold out, seats taken, the event closed) doesn't use up
 * the allowance. Uncounted without the account key (fails open, logged by requireAppBuyer).
 */
export async function countAppCheckout<T>(deps: Deps, buyer: AppBuyer | null, createOrder: () => Promise<T>): Promise<T> {
  if (!buyer?.accountKey) return createOrder();
  const limit = APP_CHECKOUT_LIMITS.perAccount;
  return countedIfDone(
    deps.db,
    buyer.accountKey,
    limit,
    () => tooManyRequests(APP_CHECKOUTS_LIMITED, windowSeconds(limit.window), undefined, { code: "account_rate_limited" }),
    createOrder,
  );
}

/**
 * At most one open app checkout per account (docs/architecture.md, "App checkout"): once a new one is open
 * (runPaidCheckout's afterOpen, its payment intent recorded), every other pending order of the same buyer email
 * (compared lower-cased) paying by payment intent (`pi_`) is closed as Back closes one (closePendingCheckout: the
 * payment intent cancelled first, then the order failed and any seats released; one Stripe already has a payment
 * is left to the webhook). So a tester can't open many checkouts and confirm cards on them all at once: of
 * several made at the same time, each closes every other recorded before its own look, so at most one survives.
 * The orders' reads use orders_pending_card_created_idx (pending card orders by created_at, a small set: the
 * sweeper closes each at its pay deadline); a day back covers every one still payable, the sweeper having
 * retried any it couldn't close. Never throws: a close that fails is logged (a count only) and left to the pay
 * deadline (the sweeper).
 */
export async function closeOtherAppCheckouts(deps: Deps, buyer: AppBuyer, orderId: string): Promise<void> {
  try {
    const others = await deps.db.query<{ id: string; stripe_checkout_session_id: string }>(
      `select o.id, o.stripe_checkout_session_id
         from public.orders o
        where o.status = 'pending' and o.confirmation_token_hash is null
          and o.created_at > now() - interval '1 day'
          and o.stripe_checkout_session_id like 'pi\\_%'
          and lower(o.buyer_email) = lower($1) and o.id <> $2`,
      [buyer.email, orderId],
    );
    if (others.length === 0) return;
    const results = await Promise.allSettled(
      others.map((other) => closePendingCheckout(deps, other.id, other.stripe_checkout_session_id)),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      console.warn(
        `App checkout ${orderReference(orderId)}: ${failed} of the account's other open app checkouts couldn't be closed; their pay deadline closes them.`,
      );
    }
  } catch (err) {
    console.warn(
      `App checkout ${orderReference(orderId)}: the account's other open app checkouts weren't closed (${stripeErrorLabel(err)}); their pay deadline closes them.`,
    );
  }
}

/**
 * Card-testing protection for the app's payment sheet (docs/architecture.md,
 * "App checkout"), on top of requireAppBuyer's verified account: declined
 * payments (`payment_intent.payment_failed` for the payment intent recorded
 * on a pending order) counted on fixed windows of
 * private.take_client_rate_limit (no migration: new bucket names in
 * private.client_rate_limits, cleared by the daily purge a day after their
 * window starts), salted from STRIPE_WEBHOOK_SECRET as the other keyed
 * limits (the platform's isn't keyed: PLATFORM_KEY). `declines` is the
 * decline that reaches the limit (limitAppDeclines): the ones before it
 * change nothing. All three are taken on every counted decline.
 * - `perOrder`: keyed on the order (orderKey). The 5th decline within an hour
 *   of the first closes it: a buyer whose card is declined tries again, or
 *   another card, a few times; a card tester confirms the same payment
 *   intent with card after card.
 * - `perAccount`: keyed on the buyer's email (accountKey; an app order's is
 *   its verified caller's own), across all their orders. The 10th decline
 *   within a day of the first closes the order it happened on, and from then
 *   until the window ends the account can't start an app checkout at all
 *   (requireAppBuyer: 429 `account_declines_limited`, a read of this counter),
 *   and any checkout of theirs still open is closed on its next decline.
 * - `platform`: every counted decline, all accounts together. The 50th within
 *   10 minutes of the first trips a breaker: until the window ends, new app
 *   checkouts get the 503 of paying in the app being off (PAYMENT_SHEET_OFF),
 *   which the app turns into the web's checkout, and ops get a warning in the
 *   logs (at most one per window: APP_BREAKER_LOG). A spread-out attack over
 *   many verified accounts stays within each account's limits; this bounds it
 *   in all. Checkouts already open aren't touched: their own limits apply.
 */
type DeclineLimit = { readonly bucket: string; readonly declines: number; readonly window: RateWindow };

export const APP_DECLINE_LIMITS = {
  perOrder: { bucket: "app_payment_declines:order", declines: 5, window: "1 hour" },
  perAccount: { bucket: "app_payment_declines:account", declines: 10, window: "1 day" },
  platform: { bucket: "app_payment_declines:platform", declines: 50, window: "10 minutes" },
} as const satisfies Record<string, DeclineLimit>;

/** The breaker's ops warning (limitAppDeclines): at most one per window, on PLATFORM_KEY. */
const APP_BREAKER_LOG: KeyedLimit = { bucket: "app_payment_breaker_log", hits: 1, window: APP_DECLINE_LIMITS.platform.window };

/**
 * New app checkouts per account (requireAppBuyer's account key; countAppCheckout), taken only when a new app
 * order is about to be made: 5 an hour. With at most one open at a time (closeOtherAppCheckouts) it bounds how
 * many payment intents one account can have handed out, and so how many per-order decline allowances
 * (APP_DECLINE_LIMITS.perOrder) it can collect, while leaving a buyer room to go Back and change their basket a
 * few times. Over it: 429 `account_rate_limited`, nothing written.
 */
export const APP_CHECKOUT_LIMITS = {
  perAccount: { bucket: "app_checkouts:account", hits: 5, window: "1 hour" },
} as const satisfies Record<string, KeyedLimit>;

/** A decline limit as its counter: it allows the declines before the one that reaches the limit. */
function declineCounter(limit: DeclineLimit): KeyedLimit {
  return { bucket: limit.bucket, hits: limit.declines - 1, window: limit.window };
}

/**
 * A declined payment's event, counted once however often Stripe delivers it (its event id, hashed, is claimed for a
 * day: a pending order's declines stop at its pay deadline, minutes away). Given back if counting it throws, so the
 * redelivery after our 500 counts. An event without an id is counted as it comes.
 */
const APP_DECLINE_EVENT: KeyedLimit = { bucket: "app_payment_decline_events", hits: 1, window: "1 day" };
export async function countDeclineOnce(deps: Deps, eventId: string | undefined, count: () => Promise<void>): Promise<void> {
  if (!eventId) return count();
  const key = stripeEventKey(eventId);
  if (!(await takeKeyedLimit(deps.db, key, APP_DECLINE_EVENT))) return;
  try {
    await count();
  } catch (err) {
    await giveBackKeyedLimit(deps.db, key, APP_DECLINE_EVENT);
    throw err;
  }
}

/** One hit on a decline counter: whether this decline reaches the limit (the counter allows the ones before it). */
async function reachesDeclineLimit(db: Db, key: string, limit: DeclineLimit): Promise<boolean> {
  return !(await takeKeyedLimit(db, key, declineCounter(limit)));
}

/**
 * A declined payment on a pending app order's own payment intent
 * (handlePaymentIntentEvent): one hit on the platform's decline breaker, the
 * order's decline counter and its buyer's account's (APP_DECLINE_LIMITS; the
 * breaker only refuses new app checkouts, in requireAppBuyer, and warns ops
 * once per window); when the order's or the account's is reached, the
 * checkout is closed (closePendingCheckout, as Back does): the payment intent
 * is cancelled first, so it can't be confirmed again, then the order fails
 * and any seats it holds are released. The buyer's payment page then answers
 * `closed` and the app starts again. When Stripe refuses the cancel because
 * the payment is processing or succeeded, nothing is released: the webhook
 * settles it. When Stripe can't be asked or refuses for anything else (a
 * payment under way), it's logged and left: the pay deadline closes it.
 * Never throws for Stripe (the webhook answers 200 either way); logged by
 * short reference only, never the order id, payment intent or email.
 */
export async function limitAppDeclines(deps: Deps, order: OrderRecord, intentId: string): Promise<void> {
  // The platform-wide breaker first: it needs no secret, so it counts even when the keyed limits can't.
  if (
    (await reachesDeclineLimit(deps.db, PLATFORM_KEY, APP_DECLINE_LIMITS.platform)) &&
    (await takeKeyedLimit(deps.db, PLATFORM_KEY, APP_BREAKER_LOG))
  ) {
    const { declines, window } = APP_DECLINE_LIMITS.platform;
    console.warn(
      `OPS: app payment breaker tripped: ${declines} declined app payments within ${window}. New app checkouts are ` +
        "sent to the web checkout (503) until the window ends. Possible card testing: check Stripe's declined payments.",
    );
  }
  const secret = rateLimitSecret(deps, "the app's decline limits were skipped");
  if (!secret) return;
  const reference = orderReference(order.orderId);
  const perOrder = await reachesDeclineLimit(deps.db, orderKey(order.orderId, secret), APP_DECLINE_LIMITS.perOrder);
  // An app order always has its buyer's (verified) email; an older one without could only be counted per order.
  const perAccount =
    !!order.buyerEmail &&
    (await reachesDeclineLimit(deps.db, accountKey(order.buyerEmail, secret), APP_DECLINE_LIMITS.perAccount));
  if (!perOrder && !perAccount) return;
  const which = perOrder ? "on the order" : "on the buyer's account";
  let closed: CheckoutClose;
  try {
    closed = await closePendingCheckout(deps, order.orderId, intentId);
  } catch (err) {
    console.warn(
      `Order ${reference}: too many declined payments in the app (${which}), but its checkout couldn't be closed ` +
        `(${stripeErrorLabel(err)}); its pay deadline closes it.`,
    );
    return;
  }
  if (closed.kind === "complete") {
    console.info(`Order ${reference}: too many declined payments in the app (${which}), but Stripe has a payment: left to the webhook.`);
    return;
  }
  console.warn(`Order ${reference}: too many declined payments in the app (${which}): checkout closed.`);
}

