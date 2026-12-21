import Stripe from "stripe";
import { stripeApiOverride } from "./stripe-api-override";

export { stripeApiOverride, type StripeApiOverride } from "./stripe-api-override";

type Env = Record<string, string | undefined>;

/**
 * The server's Stripe client for `secretKey`: api.stripe.com, or the
 * stand-in when STRIPE_API_HOST is set where it's allowed (stripeApiOverride;
 * throws where it isn't). One log line names the override's host, never a key.
 */
export function createStripeClient(secretKey: string, env: Env = process.env): Stripe {
  const override = stripeApiOverride({ ...env, STRIPE_SECRET_KEY: secretKey });
  if (!override) return new Stripe(secretKey);
  console.warn(
    `Stripe API override: talking to ${override.protocol}://${override.host}${override.port ? `:${override.port}` : ""}, not Stripe (load testing only).`,
  );
  return new Stripe(secretKey, { ...override, telemetry: false });
}
