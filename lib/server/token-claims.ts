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
 * Fails closed: anything missing or of an unexpected shape is `undefined`,
 * which the callers treat as "not signed in recently".
 */

/** How far ahead of our clock a sign-in time may be (Supabase Auth's clock against ours) and still count. */
export const MAX_FUTURE_SKEW_SECONDS = 60;

/** Far beyond a real access token (a few KB), so a payload is never decoded from something unbounded. */
const MAX_TOKEN_LENGTH = 16 * 1024;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function payloadOf(token: string): Record<string, unknown> | undefined {
  if (token.length > MAX_TOKEN_LENGTH) return undefined;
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
 * When this session last authenticated, in Unix seconds: the latest
 * `amr[].timestamp` of the token's payload (Supabase Auth writes one
 * `{method, timestamp}` entry per sign-in method used, e.g. password or
 * OAuth, and keeps them when the token is refreshed). `undefined` when the
 * payload isn't for `userId` (`sub`), has no `amr` list, or no entry has a
 * whole positive timestamp (RFC 8176's plain-string form carries no time),
 * or when the latest is more than MAX_FUTURE_SKEW_SECONDS ahead of
 * `nowSeconds`.
 */
export function authenticatedAtFromToken(
  token: string,
  userId: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): number | undefined {
  const payload = payloadOf(token);
  if (!payload || payload.sub !== userId || !Array.isArray(payload.amr)) return undefined;
  let latest: number | undefined;
  for (const entry of payload.amr as unknown[]) {
    if (!entry || typeof entry !== "object") continue;
    const timestamp = (entry as { timestamp?: unknown }).timestamp;
    if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) continue;
    if (latest === undefined || timestamp > latest) latest = timestamp;
  }
  if (latest === undefined || latest > nowSeconds + MAX_FUTURE_SKEW_SECONDS) return undefined;
  return latest;
}
