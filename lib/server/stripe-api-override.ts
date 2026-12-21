/**
 * The opt-in Stripe API host override the load test uses to point the
 * server's Stripe client (./stripe-client.ts) at a local stand-in instead of
 * api.stripe.com (docs/load-testing.md; scripts/loadtest/stripe-standin.mjs).
 *
 * The override is for test copies only. Stripe forbids load-testing its API
 * and caps test mode at about 25 requests a second, so a checkout rush is
 * rehearsed against a stand-in that answers like Stripe. Production must never
 * be able to use one, so the override is refused outright (stripeApiOverride
 * throws, and instrumentation.ts runs it when the server starts, so such a
 * deploy never serves a request; no imports, so that check costs a cold start
 * nothing):
 * - on Vercel's production environment (VERCEL_ENV=production), whatever the keys;
 * - on any Vercel deployment (VERCEL set) whose VERCEL_ENV isn't `preview` or
 *   `development`: production, a custom environment, or none at all;
 * - when NEXT_PUBLIC_SITE_URL is the production site (sheltuh.com.au or
 *   www.sheltuh.com.au, PRODUCTION_SITE_HOSTS), wherever it runs: a server
 *   that calls itself the live site never talks to a stand-in;
 * - unless STRIPE_SECRET_KEY is a test-mode key (sk_test_ or rk_test_): a
 *   live key is never sent anywhere but Stripe;
 * - with a live publishable key (pk_live_), which would mean a live deploy.
 *
 * Unset (or blank) STRIPE_API_HOST is today's client exactly: no options, api.stripe.com.
 */

export interface StripeApiOverride {
  host: string;
  port?: number;
  protocol: "http" | "https";
}

type Env = Record<string, string | undefined>;

/** The production site's hosts: a NEXT_PUBLIC_SITE_URL on either refuses the override. */
export const PRODUCTION_SITE_HOSTS: readonly string[] = ["sheltuh.com.au", "www.sheltuh.com.au"];

/** The Vercel environments the override may run on (VERCEL set): never production or a custom one. */
const VERCEL_TEST_ENVS: readonly string[] = ["preview", "development"];

/**
 * The host of a site URL, lower-cased without a trailing dot (one given without a scheme is read as https), or
 * undefined when it isn't a URL.
 */
function siteHost(url: string | undefined): string | undefined {
  const value = url?.trim();
  if (!value) return undefined;
  for (const candidate of [value, `https://${value}`]) {
    try {
      const host = new URL(candidate).hostname.toLowerCase().replace(/\.$/, "");
      if (host) return host;
    } catch {
      // Not a URL as given: try it with a scheme, then give up.
    }
  }
  return undefined;
}

/** A bare host name or IP address: no scheme, path, port, credentials or whitespace. */
const HOST_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/**
 * The STRIPE_API_HOST override (with STRIPE_API_PORT and STRIPE_API_PROTOCOL),
 * or undefined when it isn't set. Throws when it is set where it's never
 * allowed (above), or when any of the three is malformed. Never logs or
 * returns a key.
 */
export function stripeApiOverride(env: Env = process.env): StripeApiOverride | undefined {
  const host = env.STRIPE_API_HOST?.trim();
  const port = env.STRIPE_API_PORT?.trim();
  const protocol = env.STRIPE_API_PROTOCOL?.trim();
  if (!host) {
    if (port || protocol) {
      throw new Error("STRIPE_API_PORT and STRIPE_API_PROTOCOL only apply with STRIPE_API_HOST: unset them.");
    }
    return undefined;
  }
  const vercelEnv = env.VERCEL_ENV?.trim();
  if (vercelEnv === "production") {
    throw new Error("STRIPE_API_HOST is set on the production deployment: refused. It's for load tests on test copies only.");
  }
  if (env.VERCEL?.trim() && !VERCEL_TEST_ENVS.includes(vercelEnv ?? "")) {
    throw new Error(
      "STRIPE_API_HOST is set on a Vercel deployment that isn't a preview or development one (VERCEL_ENV): refused.",
    );
  }
  const site = siteHost(env.NEXT_PUBLIC_SITE_URL);
  if (site && PRODUCTION_SITE_HOSTS.includes(site)) {
    throw new Error("STRIPE_API_HOST is set with NEXT_PUBLIC_SITE_URL on the production site: refused.");
  }
  const secretKey = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!secretKey.startsWith("sk_test_") && !secretKey.startsWith("rk_test_")) {
    throw new Error(
      "STRIPE_API_HOST needs a test-mode STRIPE_SECRET_KEY (sk_test_… or rk_test_…): refused, so a live key is never sent anywhere but Stripe.",
    );
  }
  if (env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim().startsWith("pk_live_")) {
    throw new Error("STRIPE_API_HOST is set with a live publishable key (pk_live_…): refused.");
  }
  if (!HOST_PATTERN.test(host) || host.length > 253) {
    throw new Error("STRIPE_API_HOST must be a bare host name or IP address (no scheme, port or path).");
  }
  let parsedPort: number | undefined;
  if (port) {
    parsedPort = Number(port);
    if (!/^\d{1,5}$/.test(port) || parsedPort < 1 || parsedPort > 65535) {
      throw new Error("STRIPE_API_PORT must be a port number (1–65535).");
    }
  }
  if (protocol && protocol !== "http" && protocol !== "https") {
    throw new Error('STRIPE_API_PROTOCOL must be "http" or "https".');
  }
  return { host, ...(parsedPort ? { port: parsedPort } : {}), protocol: protocol === "http" ? "http" : "https" };
}
