import { vi } from "vitest";
import { APPLE_REVOKE_URL, APPLE_TOKEN_URL, createAppleSignIn, type AppleSignIn } from "@/lib/server/apple-sign-in";

/**
 * Sign in with Apple's REST API, stubbed (lib/server/apple-sign-in.ts):
 * values shaped like Apple's (none real) and a fake fetch for
 * https://appleid.apple.com/auth/token and /auth/revoke.
 */

/** The app's bundle ID: APPLE_SIGN_IN_APP_CLIENT_ID. */
export const APPLE_CLIENT_ID = "au.com.sheltuh.app";
/** "Now" for the client, Unix seconds (the client secret's expiry is checked against it). */
export const APPLE_NOW = 1_800_000_000;
/** An Apple user identifier (an id_token's `sub`, Supabase's identities.provider_id). */
export const APPLE_SUB = "001234.0123456789abcdef0123456789abcdef.0123";
/** An authorisation code as Apple's sheet gives one. */
export const APPLE_CODE = "c1f0e2a3b4c5d6e7f8a9b0c1d2e3f4a5b.0.srtq.Xy-Z_abcDEF123";
export const APPLE_REFRESH_TOKEN = "r0a1b2c3d4e5f6.0.srtq.REFRESHtokenNOTreal";
export const APPLE_ACCESS_TOKEN = "a0a1b2c3d4e5f6.0.srtq.ACCESStokenNOTreal";

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A compact JWS with this payload and a signature nobody checks. */
export const appleJwt = (payload: Record<string, unknown>) =>
  `${b64url({ alg: "ES256", kid: "TESTKEY123" })}.${b64url(payload)}.c2lnbmF0dXJlLW5vdC1yZWFs`;

/** A client secret as `npm run apple-client-secret` makes one, for `sub` (expiring 180 days after APPLE_NOW by default). */
export const appleClientSecret = (sub = APPLE_CLIENT_ID, exp: number | undefined = APPLE_NOW + 180 * 86_400) =>
  appleJwt({ iss: "TEAMID1234", iat: APPLE_NOW - 60, ...(exp === undefined ? {} : { exp }), aud: "https://appleid.apple.com", sub });

export const APPLE_CLIENT_SECRET = appleClientSecret();
export const APPLE_ENV = { APPLE_SIGN_IN_APP_CLIENT_ID: APPLE_CLIENT_ID, APPLE_SIGN_IN_APP_CLIENT_SECRET: APPLE_CLIENT_SECRET };

/** Apple's id_token for APPLE_SUB, issued to our client, unless `claims` say otherwise. */
export const appleIdToken = (claims: Record<string, unknown> = {}) =>
  appleJwt({
    iss: "https://appleid.apple.com",
    aud: APPLE_CLIENT_ID,
    exp: APPLE_NOW + 600,
    iat: APPLE_NOW,
    sub: APPLE_SUB,
    email: "x@privaterelay.appleid.com",
    ...claims,
  });

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** What Apple's token endpoint answers a good authorisation code with. */
export const APPLE_TOKENS = {
  access_token: APPLE_ACCESS_TOKEN,
  token_type: "Bearer",
  expires_in: 3600,
  refresh_token: APPLE_REFRESH_TOKEN,
  id_token: appleIdToken(),
};

/** A fetch that never answers, and rejects once its signal aborts (as fetch does on a timeout). */
export function hangingResponse(_url: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
}

/**
 * Headers and the first bytes of a JSON body straight away, then nothing:
 * the body never ends until the request's signal aborts, when it errors with
 * the signal's reason, as fetch's body does (checked with Node's fetch: a
 * timeout signal also ends a stalled body's read, with a TimeoutError).
 */
export function stalledBodyResponse(_url: string, init: RequestInit): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"access_token":'));
      init.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
}

/** Answers the exchange with `tokens` (APPLE_TOKENS by default) and the revocation with `revoke` (200, empty). */
export function appleAnswering(
  tokens: () => Response | Promise<Response> = () => jsonResponse(APPLE_TOKENS),
  revoke: () => Response | Promise<Response> = () => new Response(null, { status: 200 }),
) {
  return (url: string) => {
    if (url === APPLE_TOKEN_URL) return tokens();
    if (url === APPLE_REVOKE_URL) return revoke();
    throw new Error(`Unexpected request to ${url}`);
  };
}

/**
 * The real client (lib/server/apple-sign-in.ts) over a fetch answering
 * `respond` (appleAnswering() by default). `fetch` records every call;
 * `form(i)` is call i's form body; `urls()` the URLs called, in order.
 */
export function fakeApple(
  respond: (url: string, init: RequestInit) => Response | Promise<Response> = appleAnswering(),
  options: { env?: Record<string, string>; timeoutMs?: number } = {},
) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init ?? {}));
  const client = createAppleSignIn(options.env ?? APPLE_ENV, {
    fetchImpl: fetch as unknown as typeof globalThis.fetch,
    timeoutMs: options.timeoutMs,
    now: () => APPLE_NOW,
  });
  if (!client) throw new Error("fakeApple: the client wasn't created (check the env)");
  const apple: AppleSignIn = client;
  return {
    apple,
    fetch,
    form: (i: number) => Object.fromEntries(new URLSearchParams(fetch.mock.calls[i][1]?.body as string)),
    urls: () => fetch.mock.calls.map(([url]) => String(url)),
  };
}
