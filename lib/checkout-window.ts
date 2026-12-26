/**
 * Checkout limits for the web app and the server: plain constants with no
 * imports, so any bundle can take them. lib/api/types.ts re-exports both, so
 * existing imports from there keep working. The native app shares it
 * (mobile/shared-modules.json), so it stays import-free.
 */

/** Most tickets one free order can have (POST …/checkout is a 400 beyond it). */
export const MAX_FREE_TICKETS_PER_ORDER = 4;

/**
 * How long a card checkout (general admission or seated, on the web's
 * payment page or the app's payment sheet) can be paid for, from when it
 * starts (its order is made): 15 minutes (owner decision). Then it closes for
 * good: the payment page's `expiresAt` is this deadline (OrderPaymentLookup),
 * the server closes Stripe's session or payment intent and fails the order
 * (seats released) on the first read after it, and the sweeper (GET
 * /api/cron/checkout-expiry, every 2 minutes) closes any nobody read.
 * Stripe's own Checkout Session lasts a little over 30 minutes (its minimum)
 * as an outer bound only; a payment intent has no expiry of its own.
 * docs/architecture.md, "Checkout pay deadline".
 */
export const CHECKOUT_PAY_MINUTES = 15;

/** How long a checkout holds its seats and general admission tickets at most: the pay deadline and 5 minutes over. */
export const CHECKOUT_HOLD_MINUTES = CHECKOUT_PAY_MINUTES + 5;
