import type Stripe from "stripe";
import type { Deps } from "../../deps";
import { isPaymentIntentId, paymentProviderUnavailable, stripeErrorLabel, stripeUnavailable } from "../../checkout-attempts";
import { HttpError, okPrivate } from "../../http";
import { ORDER_ID_PATTERN } from "../../order-reference";
import type { Handler } from "../../route";
import type { CancelOrderResult, OrderStatus } from "../../types";
import { ORDER_NOT_FOUND } from "./lookups";

/** What Stripe said when asked to close a Checkout Session or payment intent (closeStripeSession). */
export type StripeSessionClose = { state: "expired" } | { state: "complete"; paid: boolean };

/**
 * Every Stripe call the buyer's own checkout requests make (the payment
 * page's GET …/payment, and the cancel route): at most 10 seconds each and
 * one network retry, so a slow Stripe can't hold a buyer's request open
 * (the routes' maxDuration is 60 seconds; closing a session is at most two
 * calls). The sweeper has its own, with no retry (./checkout-expiry.ts).
 */
export const BUYER_STRIPE_REQUEST = { timeout: 10_000, maxNetworkRetries: 1 } as const;

/**
 * Closes the Stripe object recorded on a card checkout's order
 * (orders.stripe_checkout_session_id), so it can't be paid any more:
 * `expired` (now, or it already was) or `complete` (Stripe already has the
 * payment; `paid` once it has cleared).
 * - A Checkout Session (the web's, `cs_…`) is expired. Stripe refuses to
 *   expire a session that isn't open, so on a refusal the session's status is
 *   read to tell which.
 * - A payment intent (the app's payment sheet, `pi_…`: isPaymentIntentId) is
 *   cancelled. Stripe refuses to cancel one that succeeded or is processing,
 *   so on a refusal it's read back: `canceled` is expired, `succeeded`
 *   complete and paid, `processing` complete and not yet paid.
 * Throws when Stripe can't be asked, says the object doesn't exist
 * (isStripeNotFound), or it's somehow still payable (e.g. a payment under
 * way): nothing may be released then. `options` bound both calls
 * (BUYER_STRIPE_REQUEST, or the sweeper's).
 */
export async function closeStripeSession(
  deps: Deps,
  sessionId: string,
  options: Stripe.RequestOptions,
): Promise<StripeSessionClose> {
  if (isPaymentIntentId(sessionId)) return closePaymentIntent(deps, sessionId, options);
  const sessions = deps.stripe().checkout.sessions;
  try {
    await sessions.expire(sessionId, {}, options);
    return { state: "expired" };
  } catch (err) {
    const session = await sessions.retrieve(sessionId, {}, options);
    if (session.status === "expired") return { state: "expired" };
    if (session.status === "complete") return { state: "complete", paid: session.payment_status === "paid" };
    throw err;
  }
}

/**
 * closeStripeSession for the app's payment intent: cancelled, or read back
 * when Stripe refuses. `processing` (complete, not yet paid) can still fail:
 * the sweeper rechecks it rather than leaving it to the webhook
 * (./checkout-expiry.ts), and the payment page and Back ask again on their
 * next call.
 */
async function closePaymentIntent(deps: Deps, intentId: string, options: Stripe.RequestOptions): Promise<StripeSessionClose> {
  const intents = deps.stripe().paymentIntents;
  try {
    await intents.cancel(intentId, { cancellation_reason: "abandoned" }, options);
    return { state: "expired" };
  } catch (err) {
    const intent = await intents.retrieve(intentId, {}, options);
    if (intent.status === "canceled") return { state: "expired" };
    if (intent.status === "succeeded") return { state: "complete", paid: true };
    if (intent.status === "processing") return { state: "complete", paid: false };
    throw err;
  }
}

/** What closing a pending card checkout came to (closePendingCheckout). */
export type CheckoutClose =
  | { kind: "complete"; paid: boolean }
  | { kind: "released" }
  /** The order wasn't pending any more (paid, refunded, being refunded; or gone): nothing changed. */
  | { kind: "settled"; status: string };

/**
 * Closes a pending card checkout for good: Stripe's session or the app's
 * payment intent (if it has one) is closed first (closeStripeSession), so
 * nothing can be paid for seats that are no longer held, then the order is failed and a seated order's holds released
 * (private.release_seat_holds, which changes nothing unless the order is
 * still pending). A session Stripe reports complete is left alone: Stripe has
 * the payment and the webhook settles it. Shared by Back from the payment
 * page (cancelPendingOrder) and the pay deadline (getOrderPayment). Throws
 * when Stripe can't be asked (closeStripeSession): nothing is released then.
 */
export async function closePendingCheckout(deps: Deps, orderId: string, sessionId: string | null): Promise<CheckoutClose> {
  if (sessionId) {
    const closed = await closeStripeSession(deps, sessionId, BUYER_STRIPE_REQUEST);
    if (closed.state === "complete") return { kind: "complete", paid: closed.paid };
  }
  const [released] = await deps.db.query<{ result: string }>(`select private.release_seat_holds($1) as result`, [orderId]);
  return released.result === "released" || released.result === "failed"
    ? { kind: "released" }
    : { kind: "settled", status: released.result };
}

/**
 * POST /api/orders/by-session/[sessionId]/cancel — public, the order id is
 * the credential (as for GET). The buyer left the payment page (Back to the
 * seat page, a hosted session's cancel_url from before embedded checkout, or
 * Back from the app's checkout): the Stripe session is expired (the app's
 * payment intent cancelled) first, so it can't be paid any more, then the
 * order is cancelled and its seats released.
 * CancelOrderResult: `released` (also when it already was), `paid`, or
 * `processing` (Stripe already has the payment). 404 unknown or not a card
 * checkout; 409 still being set up (try again). `private, no-store`.
 * The id (`ord_` + 32 hex: a UUIDv4, 122 random bits) only ever reaches the client
 * that made the order: the checkout's response, the payment page's URL and
 * Stripe's return URL. A paid order is never changed here, and the session
 * is expired before anything is released, so nothing can be paid for seats
 * that are no longer held (closePendingCheckout).
 */
export const cancelPendingOrder: Handler<{ sessionId: string }> = async (_req, { sessionId }, deps) => {
  if (!ORDER_ID_PATTERN.test(sessionId)) throw new HttpError(404, ORDER_NOT_FOUND);
  const [row] = await deps.db.query<{
    status: OrderStatus;
    stripe_checkout_session_id: string | null;
    free_link: boolean;
    event_title: string;
    event_slug: string | null;
  }>(
    `select o.status::text as status, o.stripe_checkout_session_id, o.confirmation_token_hash is not null as free_link,
            o.event_title, (select e.slug from public.events e where e.id = o.event_id) as event_slug
       from public.orders o where o.id = $1`,
    [sessionId],
  );
  // A guest's free booking isn't a card checkout: nothing to cancel here.
  if (!row || row.free_link) throw new HttpError(404, ORDER_NOT_FOUND);
  const answer = (status: CancelOrderResult["status"]) =>
    okPrivate({ status, eventTitle: row.event_title, ...(row.event_slug ? { eventSlug: row.event_slug } : {}) } satisfies CancelOrderResult);

  if (row.status === "paid") return answer("paid");
  if (row.status === "failed") return answer("released");
  if (row.status !== "pending") return answer("processing");
  if (!row.stripe_checkout_session_id) {
    throw new HttpError(409, "This checkout is still being set up. Try again in a moment.");
  }
  const recorded = row.stripe_checkout_session_id;
  // Stripe can't say whether the session is closed: a 503, nothing released.
  const closed = await readStripe(() => closePendingCheckout(deps, sessionId, recorded));
  if (closed.kind === "released") return answer("released");
  if (closed.kind === "settled" && closed.status === "paid") return answer("paid");
  return answer("processing");
};

/** What the payment page, or Back from it, asks of Stripe: a 503 with a code when Stripe can't answer, logged without an id. */
export async function readStripe<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (!stripeUnavailable(err)) throw err;
    console.warn(`Payment page: Stripe couldn't be asked about a checkout (${stripeErrorLabel(err)}).`);
    throw paymentProviderUnavailable();
  }
}
