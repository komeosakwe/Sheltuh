/**
 * Reading a Supabase access token's own claims, for the one thing Supabase
 * Auth's user record can't say: when this session last signed in (the
 * recency check before an account deletion; docs/architecture.md, "Account
 * deletion").
 *
 * Only ever call it on a token Supabase Auth has just accepted
 * (`auth.getUser(token)` in lib/server/deps.ts): nothing here checks the
 * signature, so on its own a payload proves nothing. Not `getClaims()`: with
 * asymmetric keys that verifies locally and wouldn't notice a deleted user.
 * Not the user's `last_sign_in_at` either: that's the whole account's (any
 * device), not this session's.
 *
 * Fails closed: anything missing or of an unexpected shape, and any `amr`
 * method that isn't a sign-in (SIGN_IN_AMR_METHODS), is `undefined` (or
 * skipped), which the callers treat as "not signed in recently".
 */

/** How far ahead of our clock a sign-in time may be (Supabase Auth's clock against ours) and still count. */
export const MAX_FUTURE_SKEW_SECONDS = 60;

/** Far beyond a real access token (a few KB), so a payload is never decoded from something unbounded. */
const MAX_TOKEN_LENGTH = 16 * 1024;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * The JSON payload of a compact JWS (`header.payload.signature`), decoded
 * and **not verified**: undefined for anything that isn't a string of that
 * shape, past MAX_TOKEN_LENGTH, or whose payload isn't a JSON object. Only
 * for a token whose origin something else vouches for: one Supabase Auth has
 * just accepted (below), or an id_token received straight from Apple over
 * TLS in answer to our client secret (lib/server/apple-sign-in.ts).
 */
export function unverifiedJwsPayload(token: unknown): Record<string, unknown> | undefined {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return undefined;
  const parts = token.split(".");
  if (parts.length !== 3 || !BASE64URL.test(parts[1])) return undefined;
  try {
    const value: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `amr` methods that are a sign-in: the person proved they hold the
 * password, the email (or phone) or the OAuth / SSO identity just then.
 * Supabase Auth's names (auth-js `AMRMethod`, GoTrue's AuthenticationMethod):
 * `password`; `otp` (an emailed or texted code); `magiclink`; `oauth`;
 * `sso/saml`; `recovery` (a password-reset link); `invite` (an invite link);
 * `email/signup` (the sign-up confirmation link).
 *
 * Everything else is skipped, so an entry of it never makes a session
 * "recently signed in", and an unknown or future name fails closed:
 * `totp` and `mfa/*` (a second factor: verifying a newly enrolled TOTP
 * factor adds a fresh entry without the password), `oauth_provider/*`
 * (Supabase acting as an OAuth server for another app), `anonymous`,
 * `token_refresh`, `email_change` and `web3` (not a sign-in path of ours).
 */
export const SIGN_IN_AMR_METHODS: ReadonlySet<string> = new Set([
  "password",
  "otp",
  "magiclink",
  "oauth",
  "sso/saml",
  "recovery",
  "invite",
  "email/signup",
]);

/**
 * When this session last signed in, in Unix seconds: the latest
 * `amr[].timestamp` of the token's payload among SIGN_IN_AMR_METHODS
 * entries (Supabase Auth writes one `{method, timestamp}` entry per method
 * used, e.g. password or OAuth, and keeps them when the token is refreshed).
 * `undefined` when the payload isn't for `userId` (`sub`), has no `amr`
 * list, or no sign-in entry has a whole positive timestamp (RFC 8176's
 * plain-string form carries no time), or when the latest of any entry with a
 * time (sign-in or not) is more than MAX_FUTURE_SKEW_SECONDS ahead of
 * `nowSeconds`.
 */
export function authenticatedAtFromToken(
  token: string,
  userId: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): number | undefined {
  const payload = unverifiedJwsPayload(token);
  if (!payload || payload.sub !== userId || !Array.isArray(payload.amr)) return undefined;
  let latest: number | undefined;
  for (const entry of payload.amr as unknown[]) {
    if (!entry || typeof entry !== "object") continue;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) continue;
    // Any entry from the future spoils the token's answer, sign-in or not: a clock that far off can't be trusted.
    if (timestamp > nowSeconds + MAX_FUTURE_SKEW_SECONDS) return undefined;
    if (typeof method !== "string" || !SIGN_IN_AMR_METHODS.has(method)) continue;
    if (latest === undefined || timestamp > latest) latest = timestamp;
  }
  return latest;
}
