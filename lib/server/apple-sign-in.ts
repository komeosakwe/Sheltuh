/**
 * Sign in with Apple, server side, for one thing only: when a member deletes
 * an account that signs in with Apple, revoke Sheltüh's Apple authorisation
 * for it, as App Store Review Guideline 5.1.1(v) requires (Supabase Auth
 * doesn't: it never calls Apple's revoke endpoint, and the deletion is SQL).
 *
 * We keep no Apple tokens. The app's delete screen (iOS) gets a fresh
 * authorisation code from Apple's own sheet and sends it with
 * `DELETE /api/me` (lib/server/handlers/account-deletion.ts). After the
 * deletion, this:
 *   1. POSTs https://appleid.apple.com/auth/token
 *      (grant_type=authorization_code, the code, client_id, client_secret);
 *   2. checks the id_token in the answer: `iss` is Apple, `aud` is our
 *      client id, and `sub` is one of the deleted account's Apple subjects
 *      (its auth.identities rows, provider 'apple'). Not its signature: it
 *      came straight from Apple over TLS, in answer to our client secret.
 *      Any other Apple ID (another person's, or the wrong one picked in the
 *      sheet) is never revoked;
 *   3. POSTs https://appleid.apple.com/auth/revoke with the refresh token
 *      (the access token if Apple sent none), which ends the app's
 *      authorisation: Sheltüh leaves the person's Apple ID settings.
 * Each request has APPLE_TIMEOUT_MS. Best effort: never throws, and answers
 * a short outcome for the log (AppleRevocationOutcome; isAppleConfigProblem
 * picks the ones a person must fix). It logs nothing itself; only
 * createAppleSignIn does, once, about the variables (unusable, or the secret
 * expired or within APPLE_SECRET_WARN_DAYS of it). Nothing it logs or returns
 * holds the code, a token, the client secret or Apple's error body (only
 * Apple's OAuth `error` value, from a fixed list).
 *
 * The only module that reads APPLE_SIGN_IN_APP_CLIENT_ID (the app's bundle
 * ID, au.com.sheltuh.app: a native code's client is the bundle ID, never the
 * website's Services ID) and APPLE_SIGN_IN_APP_CLIENT_SECRET (a client-secret
 * JWT whose `sub` is that bundle ID, made with `npm run apple-client-secret`;
 * Apple accepts one for at most 6 months, so it's rotated with Supabase's).
 * Server-only. Without both, createAppleSignIn returns undefined and
 * deletions skip the revocation.
 */

import { unverifiedJwsPayload } from "./token-claims";

export const APPLE_ID_ORIGIN = "https://appleid.apple.com";
export const APPLE_TOKEN_URL = `${APPLE_ID_ORIGIN}/auth/token`;
export const APPLE_REVOKE_URL = `${APPLE_ID_ORIGIN}/auth/revoke`;
/** The `iss` of Apple's id_tokens, and the `aud` Apple requires of a client secret. */
export const APPLE_ISSUER = "https://appleid.apple.com";

/** Per request to Apple. */
export const APPLE_TIMEOUT_MS = 5_000;

/** A client secret this close to its `exp` is warned about when the client is made. */
export const APPLE_SECRET_WARN_DAYS = 30;

/**
 * An authorisation code as `DELETE /api/me` accepts it. Apple documents it as
 * an opaque string (in practice hex, dots, letters, digits, `_` and `-`,
 * well under 100 characters), so this is deliberately loose: one to 1024
 * characters of base64, base64url and URL-unreserved ones, nothing that
 * could be a space, a quote or a control character. A tighter rule that
 * Apple's format outgrew would refuse deletions (400), which is worse than
 * Apple refusing an odd code (logged, and the deletion still happens).
 */
export const APPLE_AUTHORIZATION_CODE_PATTERN = /^[A-Za-z0-9._~+/=-]{1,1024}$/;

/** A bundle ID (or Services ID): reverse-DNS letters, digits, dots and hyphens. */
const CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;
/** A compact JWS: three base64url segments. */
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Apple's OAuth `error` values (Sign in with Apple REST API, ErrorResponse): safe to log, unlike anything else in a body. */
const APPLE_ERRORS = new Set(["invalid_request", "invalid_client", "invalid_grant", "unauthorized_client", "unsupported_grant_type", "invalid_scope"]);

/**
 * How a revocation went, for the log only:
 *   - `revoked`: Apple accepted the revocation;
 *   - `subject_mismatch`: the code is another Apple ID's (nothing revoked);
 *   - `client_secret_expired`: APPLE_SIGN_IN_APP_CLIENT_SECRET's `exp` has passed (Apple not called; make a new one);
 *   - `exchange_…` / `revoke_…`: that request failed: `timeout`, `network`,
 *     `http_<status>` (with Apple's OAuth error after it when it sent a known one), or `bad_response`;
 *   - `id_token_invalid` / `issuer_mismatch` / `audience_mismatch`: the exchange's id_token isn't one for us;
 *   - `no_token`: the exchange answered no refresh or access token.
 */
export type AppleRevocationOutcome =
  | "revoked"
  | "subject_mismatch"
  | "client_secret_expired"
  | "id_token_invalid"
  | "issuer_mismatch"
  | "audience_mismatch"
  | "no_token"
  | AppleRequestFailure;

type AppleRequestFailure = `${"exchange" | "revoke"}_${"timeout" | "network" | "bad_response" | `http_${number}` | `http_${number} ${string}`}`;

/**
 * Whether an outcome means the configuration is wrong, not Apple or the
 * code: the client secret expired, or Apple refusing our client
 * (`invalid_client`: a wrong, revoked or expired secret, or the wrong client
 * id). Every later revocation fails the same way until a person fixes it, so
 * it's logged as an error. (Not emailed: OPS_ALERT_EMAIL's alerts are
 * email-outbox jobs about payments and checkouts, and this has none.)
 */
export function isAppleConfigProblem(outcome: AppleRevocationOutcome): boolean {
  return outcome === "client_secret_expired" || outcome.endsWith(" invalid_client");
}

export interface AppleSignIn {
  /**
   * Exchanges `code` and, when its Apple ID is one of `appleSubjects`,
   * revokes the authorisation. Never throws.
   */
  revokeAuthorization(code: string, appleSubjects: readonly string[]): Promise<AppleRevocationOutcome>;
}

type Env = Record<string, string | undefined>;

/**
 * The client, or undefined when APPLE_SIGN_IN_APP_CLIENT_ID or
 * APPLE_SIGN_IN_APP_CLIENT_SECRET is unset. Also undefined (logged by
 * variable name, never a value) when either is set but unusable: a client id
 * that isn't a bundle ID, or a secret that isn't a client-secret JWT for that
 * client id (`sub` the client id, `aud` Apple), e.g. the website's
 * (`sub` au.com.sheltuh.web). `fetchImpl`, `timeoutMs` and `now` (Unix
 * seconds) are for tests.
 */
export function createAppleSignIn(
  env: Env = process.env,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; now?: () => number } = {},
): AppleSignIn | undefined {
  const clientId = env.APPLE_SIGN_IN_APP_CLIENT_ID?.trim();
  const clientSecret = env.APPLE_SIGN_IN_APP_CLIENT_SECRET?.trim();
  if (!clientId && !clientSecret) return undefined;
  if (!clientId || !clientSecret) {
    console.error(
      `Sign in with Apple revocation is off: ${clientId ? "APPLE_SIGN_IN_APP_CLIENT_SECRET" : "APPLE_SIGN_IN_APP_CLIENT_ID"} isn't set.`,
    );
    return undefined;
  }
  if (!CLIENT_ID_PATTERN.test(clientId)) {
    console.error("Sign in with Apple revocation is off: APPLE_SIGN_IN_APP_CLIENT_ID isn't a bundle ID.");
    return undefined;
  }
  const secret = JWT_PATTERN.test(clientSecret) ? unverifiedJwsPayload(clientSecret) : undefined;
  if (!secret || secret.sub !== clientId || secret.aud !== APPLE_ISSUER) {
    console.error(
      "Sign in with Apple revocation is off: APPLE_SIGN_IN_APP_CLIENT_SECRET isn't a client-secret JWT for APPLE_SIGN_IN_APP_CLIENT_ID (npm run apple-client-secret, with the bundle ID).",
    );
    return undefined;
  }
  const secretExpiresAt = typeof secret.exp === "number" && Number.isFinite(secret.exp) ? secret.exp : undefined;

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? APPLE_TIMEOUT_MS;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));

  // Said once, when the client is made (Deps keeps it for the server's life): the rotation is a person's job.
  // The variable's name and the days left only, never a value.
  if (secretExpiresAt === undefined) {
    console.warn("APPLE_SIGN_IN_APP_CLIENT_SECRET has no expiry (`exp`): Apple will refuse it. Make a new one (npm run apple-client-secret).");
  } else {
    const daysLeft = Math.floor((secretExpiresAt - now()) / 86_400);
    if (secretExpiresAt <= now()) {
      console.error("APPLE_SIGN_IN_APP_CLIENT_SECRET has expired: Sign in with Apple isn't revoked on account deletion until it's replaced.");
    } else if (daysLeft < APPLE_SECRET_WARN_DAYS) {
      console.warn(`APPLE_SIGN_IN_APP_CLIENT_SECRET expires in ${daysLeft} days: make a new one (npm run apple-client-secret) and redeploy.`);
    }
  }

  /** A form POST to Apple: the JSON answer (or null for an empty one), or a failure outcome. */
  async function post(step: "exchange" | "revoke", url: string, form: Record<string, string>): Promise<{ ok: true; body: unknown } | { ok: false; outcome: AppleRequestFailure }> {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
        // The body carries the secret and the code: a redirect is an error, never followed.
        redirect: "error",
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      return { ok: false, outcome: `${step}_${timedOut ? "timeout" : "network"}` };
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      return { ok: false, outcome: `${step}_${timedOut ? "timeout" : "network"}` };
    }
    let body: unknown = null;
    if (text.trim() !== "") {
      try {
        body = JSON.parse(text);
      } catch {
        return { ok: false, outcome: res.ok ? `${step}_bad_response` : `${step}_http_${res.status}` };
      }
    }
    if (!res.ok) {
      const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
      const outcome: AppleRequestFailure =
        typeof error === "string" && APPLE_ERRORS.has(error) ? `${step}_http_${res.status} ${error}` : `${step}_http_${res.status}`;
      return { ok: false, outcome };
    }
    return { ok: true, body };
  }

  return {
    async revokeAuthorization(code, appleSubjects) {
      if (secretExpiresAt !== undefined && secretExpiresAt <= now()) return "client_secret_expired";

      const exchanged = await post("exchange", APPLE_TOKEN_URL, {
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
      });
      if (!exchanged.ok) return exchanged.outcome;
      const tokens = exchanged.body && typeof exchanged.body === "object" ? (exchanged.body as Record<string, unknown>) : {};

      const idToken = unverifiedJwsPayload(tokens.id_token);
      if (!idToken) return "id_token_invalid";
      if (idToken.iss !== APPLE_ISSUER) return "issuer_mismatch";
      const aud = idToken.aud;
      if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) return "audience_mismatch";
      if (typeof idToken.sub !== "string" || !appleSubjects.includes(idToken.sub)) return "subject_mismatch";

      const refreshToken = typeof tokens.refresh_token === "string" && tokens.refresh_token !== "" ? tokens.refresh_token : undefined;
      const accessToken = typeof tokens.access_token === "string" && tokens.access_token !== "" ? tokens.access_token : undefined;
      const token = refreshToken ?? accessToken;
      if (token === undefined) return "no_token";

      const revoked = await post("revoke", APPLE_REVOKE_URL, {
        client_id: clientId,
        client_secret: clientSecret,
        token,
        token_type_hint: refreshToken !== undefined ? "refresh_token" : "access_token",
      });
      return revoked.ok ? "revoked" : revoked.outcome;
    },
  };
}
