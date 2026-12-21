/**
 * KEEP THIS OFF until the Stripe webhook endpoints (live and test) subscribe
 * to payment_intent.succeeded, payment_intent.canceled and
 * payment_intent.payment_failed. Without the first two a payment sheet
 * payment is never fulfilled; without the third its card-testing protection
 * is only half there. The payment sheet hands its caller a payment intent's
 * client secret, which can be confirmed again and again until the order's pay
 * deadline, so (docs/architecture.md, "App checkout") such a checkout needs a
 * signed-in member with a verified email buying for that same email
 * (requireAppBuyer, ./handlers/orders.ts), an account has one open app
 * checkout at a time and starts at most 5 an hour (APP_CHECKOUT_LIMITS), and
 * its declines are limited per order and per account (APP_DECLINE_LIMITS,
 * counted from payment_intent.payment_failed: over either limit, the checkout
 * is closed, and over the account's no new one is started), with a
 * platform-wide breaker that answers as if this were off. Check the webhook
 * events with `npm run webhook-events` (scripts/webhook-events.ts).
 *
 * The native app's payment sheet (checkout `paymentUi: "payment_sheet"`,
 * docs/architecture.md, "App checkout") is dark-launched behind
 * APP_PAYMENT_SHEET (.env.example): "1" lets a checkout ask for one. Anything
 * else (the default) and such a checkout is a 503 (parsePaymentUi, in
 * ./order-input.ts), before any order, hold or Stripe object is made. A
 * checkout without `paymentUi` (the web's, and the app's web checkout) is
 * unaffected.
 *
 * New checkouts only. An order already paying by payment intent (only made
 * while this was on) keeps its payment page (GET …/payment), cancel route,
 * webhook and sweeper, so switching it off never strands a buyer mid-payment;
 * those intents close at the pay deadline anyway.
 *
 * Server-only (never NEXT_PUBLIC_: nothing in the browser needs it), read
 * when called, so a change takes effect on the next request after a redeploy
 * or env change, and tests can stub it.
 */
export function paymentSheetEnabled(): boolean {
  return process.env.APP_PAYMENT_SHEET === "1";
}
