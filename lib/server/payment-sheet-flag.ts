/**
 * KEEP THIS OFF until both (1) the Stripe webhook endpoints (live and test)
 * subscribe to payment_intent.succeeded and payment_intent.canceled (without
 * them a payment sheet payment is never fulfilled), and (2) card-testing
 * protection is in place for it (a signed-in requirement, a decline limit or
 * Stripe Radar rules): the payment sheet hands its caller a payment intent's
 * client secret, which can be confirmed again and again until the order's pay
 * deadline.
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
