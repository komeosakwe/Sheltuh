/**
 * Runs once when a server instance starts, before it handles any request
 * (Next's instrumentation `register`).
 *
 * Refuses to start a server whose Stripe API host override (STRIPE_API_HOST,
 * for load tests on test copies: docs/load-testing.md) is set where it's never
 * allowed: the production deployment, or with a live key
 * (lib/server/stripe-api-override.ts). Throwing here stops the server, so such a
 * deploy never takes a payment through a stand-in. Unset, this does nothing.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { stripeApiOverride } = await import("./lib/server/stripe-api-override");
  stripeApiOverride(process.env);
}
