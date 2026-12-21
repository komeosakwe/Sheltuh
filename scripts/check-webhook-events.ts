/**
 * Read-only: checks that the Stripe webhook endpoints for this app subscribe to
 * payment_intent.succeeded, payment_intent.canceled and
 * payment_intent.payment_failed, which the native app's checkout needs before
 * APP_PAYMENT_SHEET=1 (docs/DEPLOYMENT.md). It only lists webhook endpoints:
 * nothing in Stripe is created, changed or deleted.
 *
 * Usage (the key from STRIPE_WEBHOOKS_KEY, else STRIPE_SECRET_KEY, e.g. in
 * .env.local; a restricted key with only "Webhook Endpoints: Read" is best):
 *   npm run webhook-events -- --mode test
 *   npm run webhook-events -- --mode live --url https://sheltuh.com.au/api/stripe/webhook
 *
 * `--mode` must be the key's mode: run it once with a test key and once with a
 * live key. Exits non-zero unless at least one enabled endpoint matches and
 * every enabled one has all three events. The key itself is never printed.
 * All the logic, and its tests, live in scripts/webhook-events.ts and
 * tests/webhook-events.test.ts.
 */
import Stripe from "stripe";
import { main } from "./webhook-events";

main({
  argv: process.argv.slice(2),
  env: process.env,
  // Listing only: the client handed over has no create, update or delete.
  makeClient: (key) => {
    const endpoints = new Stripe(key).webhookEndpoints;
    return { list: (params) => endpoints.list(params) };
  },
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
})
  .then((code) => process.exit(code))
  .catch(() => {
    // main() catches and redacts every error itself; this is only a last resort, so it prints no details.
    console.error("webhook-events failed unexpectedly.");
    process.exit(1);
  });
