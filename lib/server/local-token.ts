/**
 * Checking a Supabase access token here, without asking Supabase Auth: the
 * signature against the project's published signing keys (JWKS), and the
 * claims (issuer, audience, expiry, subject). Only for a project that signs
 * its tokens with an asymmetric key (ES256 or RS256); a token signed with
 * the shared secret (HS256) can't be checked here and goes to Supabase Auth
 * as before. Used only by the routes that opt in (`verifyAccessTokenLocally`,
 * lib/server/auth.ts localTokenCheck); docs/architecture.md, "Local token
 * checks".
 *
 * What it can't see: anything that happened after the token was issued. A
 * signed-out, banned or deleted account's token passes here until it
 * expires (Supabase's default is an hour), so nothing that spends money,
 * changes an account or acts for an admin uses it.
 *
 * Three answers:
 * - `valid`: signature and claims check out; the claims are the issuer's.
 * - `invalid`: the token is malformed, expired, for another audience, has
 *   no subject, or its signature doesn't match its key: 401, as Supabase
 *   Auth would answer.
 * - `unverifiable`: this can't decide (a shared-secret token, an algorithm
 *   or key id it doesn't know, the keys couldn't be fetched, a token that
 *   lives longer than MAX_TOKEN_LIFETIME_SECONDS, one naming another issuer
 *   though signed with our key): the caller asks Supabase Auth instead, so a
 *   failure here is never more permissive than today's check, and never
 *   signs anyone out either.
 */

/** The claims a `valid` token is known to carry. */
export interface LocalTokenClaims {
  /** The user id (`sub`), a UUID. */
  sub: string;
  /** Whether the token's app_metadata says admin. Such a token is always checked with Supabase Auth (localTokenCheck). */
  adminRole: boolean;
}

export type LocalTokenResult = { kind: "valid"; claims: LocalTokenClaims } | { kind: "invalid" } | { kind: "unverifiable" };

export type VerifyTokenLocally = (token: string) => Promise<LocalTokenResult>;

/** How long fetched keys are used before they're fetched again (auth-js getClaims uses the same). */
export const JWKS_TTL_MS = 10 * 60 * 1000;
/** After a failed fetch, or a key id the keys didn't have, how long before the keys are fetched again. */
export const JWKS_RETRY_MS = 30 * 1000;
/** A fetch of the keys that takes longer is a failure. */
export const JWKS_TIMEOUT_MS = 2000;
/** The most of the keys' answer that's read; a longer one is a failure. A real one is well under 2 KB. */
export const JWKS_MAX_BYTES = 64 * 1024;
/** At most this many published keys are looked at (Supabase publishes a handful: current, standby, previous). */
export const MAX_KEYS = 20;
/**
 * The longest-lived token (`exp` - `iat`) checked here; a longer one goes to Supabase Auth. Bounds how long a
 * signed-out, banned or deleted account's token can still be accepted here, whatever the project's JWT expiry.
 */
export const MAX_TOKEN_LIFETIME_SECONDS = 3600;

/** Far beyond a real access token (a few KB). */
const MAX_TOKEN_LENGTH = 16 * 1024;
const BASE64URL = /^[A-Za-z0-9_-]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Supabase Auth's audience for a signed-in user's token. */
const AUDIENCE = "authenticated";

type Alg = "ES256" | "RS256";

const ALGORITHMS: Record<Alg, { import: EcKeyImportParams | RsaHashedImportParams; verify: EcdsaParams | AlgorithmIdentifier }> = {
  ES256: { import: { name: "ECDSA", namedCurve: "P-256" }, verify: { name: "ECDSA", hash: "SHA-256" } },
  RS256: { import: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, verify: { name: "RSASSA-PKCS1-v1_5" } },
};

const isAlg = (alg: unknown): alg is Alg => alg === "ES256" || alg === "RS256";

interface SigningKey {
  alg: Alg;
  key: CryptoKey;
}

function decodeJson(part: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The algorithm a published key is for, or undefined for one that can't verify ES256 / RS256 signatures. */
function algOfJwk(jwk: Record<string, unknown>): Alg | undefined {
  if (jwk.use !== undefined && jwk.use !== "sig") return undefined;
  if (jwk.kty === "EC" && jwk.crv === "P-256" && (jwk.alg === undefined || jwk.alg === "ES256")) return "ES256";
  if (jwk.kty === "RSA" && (jwk.alg === undefined || jwk.alg === "RS256")) return "RS256";
  return undefined;
}

/**
 * What `claims` say, given the signature checked out: invalid unless every claim we rely on is as Supabase Auth
 * issues it. Another issuer is left to Supabase Auth (localTokenCheck): signed with our key, it's a configuration
 * question (NEXT_PUBLIC_SUPABASE_URL against the issuer Auth uses), not a forgery.
 */
function checkClaims(payload: Record<string, unknown>, issuer: string, nowSeconds: number): LocalTokenResult {
  const { iss, aud, exp, iat, nbf, sub, role } = payload;
  if (iss !== issuer) return { kind: "unverifiable" };
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!audiences.includes(AUDIENCE)) return { kind: "invalid" };
  // Expired at `exp` itself, as Supabase Auth's own check. No leeway.
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= nowSeconds) return { kind: "invalid" };
  if (nbf !== undefined && (typeof nbf !== "number" || nbf > nowSeconds)) return { kind: "invalid" };
  if (typeof sub !== "string" || !UUID.test(sub)) return { kind: "invalid" };
  if (role !== "authenticated") return { kind: "invalid" };
  // A token that lives longer than we accept here (or doesn't say when it was issued): Supabase Auth decides.
  if (typeof iat !== "number" || !Number.isFinite(iat) || exp - iat > MAX_TOKEN_LIFETIME_SECONDS) return { kind: "unverifiable" };
  // Every session token Supabase Auth issues names its session; one that doesn't is left to Auth to judge.
  if (typeof payload.session_id !== "string" || payload.session_id === "") return { kind: "unverifiable" };
  const appMetadata = payload.app_metadata;
  const adminRole =
    !!appMetadata && typeof appMetadata === "object" && (appMetadata as { role?: unknown }).role === "admin";
  return { kind: "valid", claims: { sub: sub.toLowerCase(), adminRole } };
}

/** A failure of the keys' fetch, said by its message (no part of the answer). */
class KeysFetchError extends Error {}

/** https, or http to this machine only (a local Supabase in development). */
function isAllowedKeysUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" || (protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname));
  } catch {
    return false;
  }
}

/** The response body as text, refusing one longer than `maxBytes` (by its Content-Length, or as it's read). */
async function boundedText(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new KeysFetchError("answer too long");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new KeysFetchError("answer too long");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The ES256 / RS256 signing keys of a JWKS answer, by key id (the first MAX_KEYS entries only). */
async function usableKeys(body: unknown, subtle: SubtleCrypto): Promise<Map<string, SigningKey>> {
  const list = body && typeof body === "object" ? (body as { keys?: unknown }).keys : undefined;
  const found = new Map<string, SigningKey>();
  if (!Array.isArray(list)) return found;
  for (const jwk of list.slice(0, MAX_KEYS)) {
    if (!jwk || typeof jwk !== "object") continue;
    const record = jwk as Record<string, unknown>;
    const alg = algOfJwk(record);
    if (!alg || typeof record.kid !== "string" || !record.kid) continue;
    try {
      const { kty, crv, x, y, n, e } = record as Record<string, string>;
      const jwkPublic: JsonWebKey = alg === "ES256" ? { kty, crv, x, y } : { kty, n, e };
      const key = await subtle.importKey("jwk", jwkPublic, ALGORITHMS[alg].import, false, ["verify"]);
      found.set(record.kid, { alg, key });
    } catch {
      // A key that won't import is skipped: tokens signed with it go to Supabase Auth.
    }
  }
  return found;
}

/**
 * A local verifier for the Supabase project at `supabaseUrl`. The keys come
 * from `${supabaseUrl}/auth/v1/.well-known/jwks.json` and are kept for
 * JWKS_TTL_MS (one fetch at a time); after a failed fetch, or a token whose
 * key id the fresh keys don't have, they aren't fetched again for
 * JWKS_RETRY_MS, so neither an outage nor made-up key ids turn into a fetch
 * per request. `fetch` and `now` (milliseconds) are for tests.
 */
export function createLocalTokenVerifier(options: {
  supabaseUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
}): VerifyTokenLocally {
  const base = options.supabaseUrl.replace(/\/+$/, "");
  const issuer = `${base}/auth/v1`;
  const jwksUrl = `${issuer}/.well-known/jwks.json`;
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? Date.now;
  const subtle = globalThis.crypto?.subtle;
  // Keys are only ever fetched over https (plain http only from this machine, for a local Supabase).
  const keysUrlAllowed = isAllowedKeysUrl(jwksUrl);
  if (!keysUrlAllowed) console.warn("NEXT_PUBLIC_SUPABASE_URL isn't https: tokens are checked with Supabase Auth only.");

  let keys: Map<string, SigningKey> | undefined;
  let fetchedAt = Number.NEGATIVE_INFINITY;
  let lastAttemptAt = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<void> | undefined;
  let issuerWarned = false;

  /**
   * Fetches the keys. A failure (network, status, redirect, an answer over JWKS_MAX_BYTES, not JSON, or no key we
   * can use) keeps the keys we had, with their age, so they're used until JWKS_TTL_MS and never after.
   */
  async function load(): Promise<void> {
    lastAttemptAt = now();
    let next: Map<string, SigningKey>;
    try {
      const res = await doFetch(jwksUrl, { signal: AbortSignal.timeout(JWKS_TIMEOUT_MS), cache: "no-store", redirect: "error" });
      if (!res.ok) throw new KeysFetchError(`status ${res.status}`);
      next = await usableKeys(JSON.parse(await boundedText(res, JWKS_MAX_BYTES)) as unknown, subtle);
      if (next.size === 0) throw new KeysFetchError("no usable keys");
    } catch (err) {
      // Only what kind of failure, never the answer. The requests meanwhile ask Supabase Auth.
      const what = err instanceof KeysFetchError ? err.message : err instanceof Error ? err.name : "error";
      console.warn("Supabase signing keys couldn't be fetched; checking tokens with Supabase Auth:", what);
      return;
    }
    keys = next;
    fetchedAt = now();
  }

  /** Fetch the keys unless another request already is; never throws. */
  async function refresh(): Promise<void> {
    inFlight ??= load().finally(() => {
      inFlight = undefined;
    });
    await inFlight;
  }

  const fresh = () => now() - fetchedAt < JWKS_TTL_MS;

  async function keyFor(kid: string): Promise<SigningKey | undefined> {
    if (fresh() && keys?.has(kid)) return keys.get(kid);
    // Never fetched, stale, or a key id they don't have (a new key): fetch them again, unless a fetch was tried
    // within JWKS_RETRY_MS (then only wait for one still running).
    if (now() - lastAttemptAt >= JWKS_RETRY_MS) await refresh();
    else if (inFlight) await inFlight;
    // Stale keys aren't used: a key Supabase has revoked stops verifying here within JWKS_TTL_MS.
    return fresh() ? keys?.get(kid) : undefined;
  }

  return async (token) => {
    if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return { kind: "invalid" };
    const parts = token.split(".");
    if (parts.length !== 3 || !parts.every((p) => BASE64URL.test(p)) || !parts[0] || !parts[1]) return { kind: "invalid" };
    const header = decodeJson(parts[0]);
    const payload = decodeJson(parts[1]);
    if (!header || !payload) return { kind: "invalid" };

    // Expired whoever signed it: refused without fetching anything (Supabase Auth would refuse it too).
    if (typeof payload.exp !== "number" || payload.exp <= Math.floor(now() / 1000)) return { kind: "invalid" };

    // A shared-secret (HS256) token, or an algorithm we don't check here: Supabase Auth decides, as before.
    if (!isAlg(header.alg) || typeof header.kid !== "string" || !header.kid || !subtle || !keysUrlAllowed) {
      return { kind: "unverifiable" };
    }

    const signingKey = await keyFor(header.kid);
    if (!signingKey) return { kind: "unverifiable" };
    // The key id names a key of another algorithm: not a token Supabase Auth signed.
    if (signingKey.alg !== header.alg) return { kind: "invalid" };

    const signature = Buffer.from(parts[2], "base64url");
    let verified = false;
    try {
      verified = await subtle.verify(
        ALGORITHMS[signingKey.alg].verify,
        signingKey.key,
        signature,
        new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
      );
    } catch {
      verified = false;
    }
    if (!verified) return { kind: "invalid" };

    const result = checkClaims(payload, issuer, Math.floor(now() / 1000));
    if (payload.iss !== issuer && !issuerWarned) {
      // Signed with this project's key but naming another issuer: most likely NEXT_PUBLIC_SUPABASE_URL isn't the
      // URL Supabase Auth issues tokens as (a custom domain). Said once, without the token.
      issuerWarned = true;
      console.warn("A token signed with this project's key named another issuer: is NEXT_PUBLIC_SUPABASE_URL the project's URL?");
    }
    return result;
  };
}
