import type { Deps } from "../../deps";
import { MAX_PEOPLE_PER_TYPE } from "@/lib/ticket-limits";
import { SEAT_HOLD } from "@/lib/api/types";
import type { OrderRecord } from "../../types";

/**
 * Stripe's shortest Checkout Session: it refuses an `expires_at` less than
 * 30 minutes after the session is created. Our own pay deadline
 * (CHECKOUT_PAY_MINUTES, 15) is shorter, so Stripe's expiry is only an outer
 * bound: the deadline is enforced by expiring the session ourselves
 * (getOrderPayment, and the sweeper: ./checkout-expiry.ts).
 */
export const STRIPE_MIN_SESSION_MINUTES = 30;

/**
 * Stripe's own expiry for a general admission Checkout Session (`expires_at`,
 * fixed at the order's creation plus this): 33 minutes, as short as Stripe
 * allows for a call repeated for the same order. A retry with the same
 * Idempotency-Key reuses a kept order up to CHECKOUT_ATTEMPT.gaReuseWithin
 * (2 minutes) old and its Stripe call can take about 33 seconds, so that
 * call still reaches Stripe with the session's expiry over 30 minutes ahead.
 * It bounds how long the client secret is any use to whoever holds the order
 * id, and how long a form already on screen could still be paid if expiring
 * the session at the pay deadline failed. Seated sessions have their own
 * (SEAT_HOLD_LIMITS).
 */
export const GA_CHECKOUT_SESSION_MINUTES = STRIPE_MIN_SESSION_MINUTES + 3;

/**
 * Anonymous rate limits on the card checkout routes: fixed windows on
 * private.take_client_rate_limit (no migration: the buckets are new names in
 * client_rate_limits), keyed with lib/server/client-key.ts and salted from
 * STRIPE_WEBHOOK_SECRET, as the per-client seat-hold limit. Each call that
 * gets past them can reach Stripe. Over one: 429, nothing else written.
 * - `paidCheckout`: paid general admission checkouts per client (its IP
 *   address), taken inside the checkout attempt (private.begin_checkout_attempt,
 *   which takes it in private.take_checkout_attempt under this bucket name,
 *   with the per-10-minute CHECKOUT_LIMITS, ../checkout-attempts.ts) only when
 *   a new order is about to be made: never for a reused order, a replay or a
 *   request that lost a race for its Idempotency-Key, nor after an early
 *   refusal. A refusal keeps no hit in any bucket. 10 a minute: a
 *   buyer starts one, or a few after going Back; 10 leaves room for several
 *   buyers on one address (venue wifi, a phone network's shared address)
 *   while bounding the pending orders and Stripe sessions one client can
 *   make. Seated checkouts have their own (SEAT_HOLD_LIMITS.perClient).
 * - `paymentPerClient`: GET …/payment per client, every well-formed id
 *   (unknown ones too). 30 a minute: the payment page reads it on load, on
 *   Back-Forward and at expiry, the return page once; 30 covers several
 *   buyers on one address and bounds how fast one client can try ids or
 *   drive Stripe retrieves.
 * - `paymentPerOrder`: GET …/payment per order (keyed on an HMAC of its id,
 *   never the id), taken just before the Stripe retrieve. 20 a minute: the
 *   bound on Stripe calls for one order however many addresses ask.
 * The per-client limits fail open, logged, without a client IP (always set
 * on Vercel); all three fail open, logged, without the secret.
 */
export const CHECKOUT_RATE_LIMITS = {
  paidCheckout: { bucket: "paid_checkouts", hits: 10, window: "1 minute" },
  paymentPerClient: { bucket: "order_payment", hits: 30, window: "1 minute" },
  paymentPerOrder: { bucket: "order_payment:order", hits: 20, window: "1 minute" },
} as const;

/**
 * General admission holds (docs/architecture.md, "General admission holds";
 * supabase/migrations/20261230000000_ga_ticket_holds.sql). A paid checkout
 * holds its general admission tickets from the moment the order is made
 * (private.create_ga_order, or private.hold_seats for a seated order's general
 * admission lines), so a checkout that couldn't be fulfilled is refused before
 * it's charged.
 * - `hold`: the seats' window, SEAT_HOLD.holdMinutes: the pay deadline
 *   (CHECKOUT_PAY_MINUTES) plus time for a payment made at the last moment to
 *   be confirmed. It ends sooner when the order leaves pending.
 * - `firstHold`: how long a general admission order holds until its Stripe
 *   session or payment intent is recorded, which gives it the rest of `hold`
 *   in the same transaction. Longer than the slowest checkout that can still
 *   succeed: a retry reuses the order for CHECKOUT_ATTEMPT.gaReuseWithin (2
 *   minutes), then Stripe has at most 33 seconds (two tries of 15, a pause).
 *   Change those together.
 * - `client`: how much one client may hold (private.hold_order_tickets,
 *   p_limits). Of a group ticket `groupPeople`, one order's worth, in place of
 *   `typePeople`: smaller, two orders for several groups could both be paid
 *   for when only one fits. Past the limits the order is made unheld, never
 *   refused: it holds nothing, goes to whoever pays first as every order did
 *   before holds (refunded in full if the tickets went meanwhile), and the
 *   payment page says so (`ticketsHeld: false`).
 */
export const GA_HOLD_LIMITS = {
  hold: `${SEAT_HOLD.holdMinutes} minutes`,
  firstHold: "3 minutes",
  client: {
    typePeople: 8,
    groupPeople: MAX_PEOPLE_PER_TYPE,
    typeShare: 0.25,
    eventPeople: 2 * MAX_PEOPLE_PER_TYPE,
    windowTimes: 2,
    window: "1 hour",
  },
} as const;

/** p_limits for private.hold_order_tickets: with TICKET_HOLDS_OFF on, room for nobody, so every new order is unheld. */
export function holdLimits(deps: Deps): string {
  return JSON.stringify(deps.ticketHoldsOff() ? { ...GA_HOLD_LIMITS.client, eventPeople: 0 } : GA_HOLD_LIMITS.client);
}

/**
 * Seat holds (decisions 1 and 5 of the owner's seating plan, private): SEAT_HOLD.holdMinutes
 * (20), five minutes past the checkout's pay deadline (CHECKOUT_PAY_MINUTES,
 * 15, which is what the buyer is told), when the seats are released anyway;
 * Stripe's own session expires at 31 minutes (its minimum is 30), an outer
 * bound only; per event,
 * 120 holds per 10 minutes (refused attempts don't count), and at most the
 * larger of 20 seats or 30% of its unblocked seats held at once.
 *
 * Per client (keyed on its IP address, lib/server/client-key.ts; a manager
 * decision): 20 hold attempts per event and 60 across all events per 10
 * minutes. Every attempt that reaches private.hold_seats counts, refused or
 * not. A buyer whose seats keep being taken retries a handful of times, so
 * 20 leaves plenty for them and for a few people on one connection (venue
 * wifi, a phone network's shared address), while one client can no longer
 * use up the event's 120 alone (it takes at least six). 60 bounds a client
 * working through many events.
 */
export const SEAT_HOLD_LIMITS = {
  hold: `${SEAT_HOLD.holdMinutes} minutes`,
  stripeSessionMinutes: STRIPE_MIN_SESSION_MINUTES + 1,
  attempts: { limit: 120, window: "10 minutes" },
  perClient: { event: 20, allEvents: 60, window: "10 minutes" },
  capMin: 20,
  capShare: 0.3,
} as const;

/**
 * The outer bound on paying for an app checkout (handlePaymentIntentEvent), in
 * minutes from its order's creation: the latest a web Checkout Session for the
 * same order could have been paid, since Stripe closes one at its own
 * `expires_at` (GA_CHECKOUT_SESSION_MINUTES, 33, for general admission;
 * SEAT_HOLD_LIMITS.stripeSessionMinutes, 31, seated). A payment intent never
 * expires, so a payment later than this (our cancel at the pay deadline never
 * landed) is failed and refunded rather than fulfilled. Past the pay deadline
 * (CHECKOUT_PAY_MINUTES) and up to this, a payment is fulfilled, as a session's
 * would be.
 */
export const APP_PAYMENT_LATEST_MINUTES = {
  generalAdmission: GA_CHECKOUT_SESSION_MINUTES,
  seated: SEAT_HOLD_LIMITS.stripeSessionMinutes,
} as const;

/** APP_PAYMENT_LATEST_MINUTES for this order: seated or general admission. */
export function appPaymentLatestMinutes(order: OrderRecord): number {
  return order.seatIds ? APP_PAYMENT_LATEST_MINUTES.seated : APP_PAYMENT_LATEST_MINUTES.generalAdmission;
}
