/**
 * Whether the Stripe publishable key the payment page loads Stripe.js with
 * belongs with the secret key the server creates sessions with. A session
 * made with a live secret key can't be mounted with a test publishable key
 * (or the reverse), so a mismatched deploy would create orders, seat holds
 * and Stripe sessions nobody can pay. Neither key's value is ever logged or
 * returned in a reason: only which variable is wrong and the modes.
 */

export type StripeMode = "test" | "live";

/** `sk_`/`rk_` (secret or restricted) for the secret key, `pk_` for the publishable one. */
function keyMode(key: string | undefined, prefixes: readonly string[]): StripeMode | undefined {
  if (!key) return undefined;
  for (const prefix of prefixes) {
    if (key.startsWith(`${prefix}_test_`)) return "test";
    if (key.startsWith(`${prefix}_live_`)) return "live";
  }
  return undefined;
}

/** The secret key's mode, or undefined when it's unset or not a shape we know (never a guess). */
export function stripeSecretKeyMode(secretKey: string | undefined): StripeMode | undefined {
  return keyMode(secretKey?.trim(), ["sk", "rk"]);
}

/**
 * Whether this deployment may take Stripe test payments: anywhere but
 * Vercel's Production, where a test card would otherwise get real tickets,
 * unless STRIPE_ALLOW_TEST_MODE=1 says so (a smoke test before launch).
 */
export function testPaymentsAllowed(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.VERCEL_ENV !== "production" || env.STRIPE_ALLOW_TEST_MODE?.trim() === "1";
}

/**
 * What to do with a signed webhook event, by its mode (its own `livemode` and
 * its object's: a Checkout Session's or payment intent's), the secret key's,
 * and whether test payments are allowed here:
 * - `ok`: handle it.
 * - `retry`: real money, on a deployment that doesn't hold a live key. It
 *   can't be handled here, and must not be lost: answered 500, so Stripe
 *   delivers it again (for up to 3 days) and it settles once the key is
 *   put right.
 * - `ignore`: a test event where only live ones count. Never fulfilled, and
 *   acknowledged: it moved no money, and Stripe also sends test events to a
 *   live Connect endpoint as a matter of course.
 * An unknown key mode refuses nothing but a test event where test payments
 * aren't allowed; an event that doesn't say its mode (Stripe's always do) is
 * handled as before.
 */
export function webhookModeAction(
  event: { livemode?: unknown; data?: { object?: unknown } },
  keyModeNow: StripeMode | undefined,
  allowTest: boolean,
): "ok" | "retry" | "ignore" {
  const object = event.data?.object as { livemode?: unknown } | null | undefined;
  const modes = [event.livemode, object?.livemode].filter((m): m is boolean => typeof m === "boolean");
  if (modes.includes(true) && keyModeNow === "test") return "retry";
  if (modes.includes(false) && (keyModeNow === "live" || !allowTest)) return "ignore";
  return "ok";
}

export type PublishableKeyCheck = { ok: true; key: string } | { ok: false; reason: string };

export function checkPublishableKey(publishableKey: string | undefined, secretKey: string | undefined): PublishableKeyCheck {
  if (!publishableKey) return { ok: false, reason: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY isn't set." };
  const publishableMode = keyMode(publishableKey, ["pk"]);
  if (!publishableMode) {
    return { ok: false, reason: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY isn't a publishable key (pk_test_… or pk_live_…)." };
  }
  const secretMode = keyMode(secretKey, ["sk", "rk"]);
  if (!secretMode) return { ok: false, reason: "STRIPE_SECRET_KEY isn't set, or isn't a secret key." };
  if (publishableMode !== secretMode) {
    return {
      ok: false,
      reason: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is a ${publishableMode} key but STRIPE_SECRET_KEY is a ${secretMode} key: they must be the same account and mode.`,
    };
  }
  return { ok: true, key: publishableKey };
}

/**
 * The publishable key when it matches the secret key, else undefined, with
 * one log line saying why (never a key's value).
 */
export function matchingPublishableKey(publishableKey: string | undefined, secretKey: string | undefined): string | undefined {
  const check = checkPublishableKey(publishableKey, secretKey);
  if (check.ok) return check.key;
  console.error(`Card payments are off: ${check.reason}`);
  return undefined;
}
