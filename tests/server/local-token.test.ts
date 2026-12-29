import { describe, expect, it, vi } from "vitest";
import {
  createLocalTokenVerifier,
  JWKS_MAX_BYTES,
  JWKS_RETRY_MS,
  JWKS_TTL_MS,
  MAX_KEYS,
  MAX_TOKEN_LIFETIME_SECONDS,
} from "@/lib/server/local-token";

// The local check of a Supabase access token (lib/server/local-token.ts), against keys made here: a fake JWKS
// endpoint and a fake clock, nothing on the network.

const PROJECT = "https://project.supabase.test";
const ISSUER = `${PROJECT}/auth/v1`;
const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
const USER = "6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";
const T0 = Date.UTC(2026, 11, 29, 3, 0, 0);
const nowSeconds = Math.floor(T0 / 1000);

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

type Alg = "ES256" | "RS256";
interface TestKey {
  kid: string;
  alg: Alg;
  privateKey: CryptoKey;
  jwk: JsonWebKey & { kid: string; alg: Alg; use: string };
}

async function makeKey(alg: Alg, kid: string): Promise<TestKey> {
  const pair =
    alg === "ES256"
      ? await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
      : await crypto.subtle.generateKey(
          { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
          true,
          ["sign", "verify"],
        );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { kid, alg, privateKey: pair.privateKey, jwk: { ...jwk, kid, alg, use: "sig" } };
}

/** The claims Supabase Auth puts in a signed-in user's access token. */
function claims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: ISSUER,
    aud: "authenticated",
    sub: USER,
    exp: nowSeconds + 3600,
    iat: nowSeconds,
    role: "authenticated",
    aal: "aal1",
    session_id: "11111111-1111-4111-8111-111111111111",
    email: "mia@example.com",
    app_metadata: { provider: "email" },
    user_metadata: {},
    ...extra,
  };
}

async function sign(key: TestKey, payload: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const signingInput = `${b64({ alg: key.alg, kid: key.kid, typ: "JWT", ...header })}.${b64(payload)}`;
  const algorithm = key.alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "RSASSA-PKCS1-v1_5" };
  const signature = await crypto.subtle.sign(algorithm, key.privateKey, new TextEncoder().encode(signingInput));
  return `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
}

/** A verifier over a fake JWKS endpoint serving `keys` (change `serve` to make it fail), on a clock a test moves. */
function setUp(keys: TestKey[]) {
  const clock = { now: T0 };
  const state: { serve: "ok" | "down" | "500" | "empty" | "huge" | "huge-streamed" | "not-json"; keys: TestKey[] } = { serve: "ok", keys };
  const fetchJwks = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe(JWKS_URL);
    // Never follows a redirect, never cached by Next.
    expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
    if (state.serve === "down") throw new TypeError("fetch failed");
    if (state.serve === "500") return new Response("nope", { status: 500 });
    if (state.serve === "empty") return Response.json({ keys: [] });
    if (state.serve === "not-json") return new Response("<html>", { status: 200 });
    const body = JSON.stringify({ keys: state.keys.map((k) => k.jwk), padding: "x".repeat(state.serve === "ok" ? 0 : JWKS_MAX_BYTES) });
    if (state.serve === "huge-streamed") {
      // No Content-Length: the cap applies as it's read.
      const bytes = new TextEncoder().encode(body);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 4096) controller.enqueue(bytes.slice(i, i + 4096));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    }
    return new Response(body, { status: 200, headers: { "content-length": String(Buffer.byteLength(body)) } });
  });
  const verify = createLocalTokenVerifier({
    supabaseUrl: `${PROJECT}/`,
    fetch: fetchJwks as unknown as typeof fetch,
    now: () => clock.now,
  });
  return { verify, fetchJwks, clock, state };
}

const valid = { kind: "valid", claims: { sub: USER, adminRole: false } };

describe("createLocalTokenVerifier", () => {
  it("accepts a valid ES256 token and a valid RS256 token, with the user id from `sub`", async () => {
    const es = await makeKey("ES256", "key-es");
    const rs = await makeKey("RS256", "key-rs");
    const { verify } = setUp([es, rs]);
    expect(await verify(await sign(es, claims()))).toEqual(valid);
    expect(await verify(await sign(rs, claims()))).toEqual(valid);
    expect(await verify(await sign(es, claims({ aud: ["other", "authenticated"] })))).toEqual(valid);
  });

  it("says whether the token claims the admin role (so the caller can ask Supabase Auth)", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify } = setUp([es]);
    expect(await verify(await sign(es, claims({ app_metadata: { role: "admin" } })))).toEqual({
      kind: "valid",
      claims: { sub: USER, adminRole: true },
    });
  });

  it("refuses an expired token (at `exp` itself), without fetching the keys", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify, fetchJwks } = setUp([es]);
    expect(await verify(await sign(es, claims({ exp: nowSeconds })))).toEqual({ kind: "invalid" });
    expect(await verify(await sign(es, claims({ exp: nowSeconds - 1 })))).toEqual({ kind: "invalid" });
    expect(await verify(await sign(es, claims({ exp: undefined })))).toEqual({ kind: "invalid" });
    expect(fetchJwks).not.toHaveBeenCalled();
  });

  it("a token valid now is refused once the clock passes its `exp`", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify, clock } = setUp([es]);
    const token = await sign(es, claims({ exp: nowSeconds + 60 }));
    expect(await verify(token)).toEqual(valid);
    clock.now = T0 + 60_000;
    expect(await verify(token)).toEqual({ kind: "invalid" });
  });

  it("refuses a bad signature: a changed payload, another key's signature, or garbage", async () => {
    const es = await makeKey("ES256", "key-es");
    const other = await makeKey("ES256", "key-es");
    const { verify } = setUp([es]);
    const good = await sign(es, claims());
    const [h, , s] = good.split(".");
    expect(await verify(`${h}.${b64(claims({ sub: "00000000-0000-4000-8000-000000000000" }))}.${s}`)).toEqual({ kind: "invalid" });
    expect(await verify(await sign(other, claims()))).toEqual({ kind: "invalid" });
    expect(await verify(`${h}.${good.split(".")[1]}.c2lnbmF0dXJl`)).toEqual({ kind: "invalid" });
    expect(await verify(`${h}.${good.split(".")[1]}.`)).toEqual({ kind: "invalid" });
  });

  it("refuses a token whose header names an algorithm other than its key's", async () => {
    const es = await makeKey("ES256", "key-es");
    const rs = await makeKey("RS256", "key-rs");
    const { verify } = setUp([es, rs]);
    // Signed with the RSA key but naming the EC key's id.
    expect(await verify(await sign(rs, claims(), { kid: "key-es" }))).toEqual({ kind: "invalid" });
  });

  it("refuses the wrong audience, a missing or odd `sub` or role, and a non-number `exp` or `nbf`", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify } = setUp([es]);
    for (const extra of [
        { aud: "anon" },
        { aud: undefined },
        { aud: ["other"] },
        { sub: undefined },
        { sub: "" },
        { sub: "not-a-uuid" },
        { role: "anon" },
        { role: "service_role" },
        { nbf: nowSeconds + 60 },
        { nbf: "0" },
        { nbf: null },
        { exp: String(nowSeconds + 3600) },
        { exp: null },
      ]) {
        expect([extra, await verify(await sign(es, claims(extra)))]).toEqual([extra, { kind: "invalid" }]);
    }
    expect(await verify(await sign(es, claims({ nbf: nowSeconds })))).toEqual(valid);
  });

  it("another issuer, though signed with our key: Supabase Auth decides, and it's said once without the token", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify } = setUp([es]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const extra of [{ iss: "https://other.supabase.test/auth/v1" }, { iss: PROJECT }, { iss: undefined }]) {
        expect([extra, await verify(await sign(es, claims(extra)))]).toEqual([extra, { kind: "unverifiable" }]);
      }
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0])).not.toContain(USER);
    } finally {
      warn.mockRestore();
    }
  });

  it("a token living longer than MAX_TOKEN_LIFETIME_SECONDS, or without `iat`: Supabase Auth decides", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify } = setUp([es]);
    const iat = nowSeconds - 100;
    expect(await verify(await sign(es, claims({ iat, exp: iat + MAX_TOKEN_LIFETIME_SECONDS })))).toEqual(valid);
    expect(await verify(await sign(es, claims({ iat, exp: iat + MAX_TOKEN_LIFETIME_SECONDS + 1 })))).toEqual({ kind: "unverifiable" });
    expect(await verify(await sign(es, claims({ exp: nowSeconds + 7 * 86400 })))).toEqual({ kind: "unverifiable" });
    expect(await verify(await sign(es, claims({ iat: undefined })))).toEqual({ kind: "unverifiable" });
    expect(await verify(await sign(es, claims({ iat: String(nowSeconds) })))).toEqual({ kind: "unverifiable" });
  });

  it("refuses what isn't a JWS: wrong shape, bad JSON, too long", async () => {
    const { verify, fetchJwks } = setUp([]);
    for (const token of ["", "abc", "a.b", "a.b.c.d", `${b64({ alg: "ES256" })}.%%%.sig`, `x.${b64(claims())}.sig`, "a".repeat(20_000)]) {
      expect([token.slice(0, 20), await verify(token)]).toEqual([token.slice(0, 20), { kind: "invalid" }]);
    }
    expect(fetchJwks).not.toHaveBeenCalled();
  });

  it("leaves a shared-secret (HS256) token, an unknown algorithm, or no key id to Supabase Auth, without fetching", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify, fetchJwks } = setUp([es]);
    const payload = b64(claims());
    for (const header of [{ alg: "HS256", typ: "JWT" }, { alg: "none" }, { alg: "ES384", kid: "key-es" }, { alg: "ES256" }, { alg: "ES256", kid: "" }]) {
      expect([header, await verify(`${b64(header)}.${payload}.c2ln`)]).toEqual([header, { kind: "unverifiable" }]);
    }
    expect(fetchJwks).not.toHaveBeenCalled();
  });

  it("leaves a token without a session id to Supabase Auth", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify } = setUp([es]);
    expect(await verify(await sign(es, claims({ session_id: undefined })))).toEqual({ kind: "unverifiable" });
  });

  it("fetches the keys once, keeps them for JWKS_TTL_MS, then fetches them again", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify, fetchJwks, clock } = setUp([es]);
    const token = await sign(es, claims());
    await Promise.all([verify(token), verify(token), verify(token)]);
    expect(await verify(token)).toEqual(valid);
    expect(fetchJwks).toHaveBeenCalledTimes(1);
    clock.now = T0 + JWKS_TTL_MS;
    expect(await verify(token)).toEqual(valid);
    expect(fetchJwks).toHaveBeenCalledTimes(2);
  });

  it("an unknown key id: fetches the keys again (a new key) at most once per JWKS_RETRY_MS, else Supabase Auth decides", async () => {
    const es = await makeKey("ES256", "key-es");
    const next = await makeKey("ES256", "key-next");
    const { verify, fetchJwks, clock, state } = setUp([es]);
    expect(await verify(await sign(es, claims()))).toEqual(valid);
    clock.now = T0 + JWKS_RETRY_MS;
    // A key id nobody published: one fetch, then Supabase Auth.
    expect(await verify(await sign(next, claims()))).toEqual({ kind: "unverifiable" });
    expect(fetchJwks).toHaveBeenCalledTimes(2);
    // Made-up key ids don't each cost a fetch.
    expect(await verify(await sign(next, claims()))).toEqual({ kind: "unverifiable" });
    expect(fetchJwks).toHaveBeenCalledTimes(2);
    // Supabase publishes the new key: found on the next fetch.
    state.keys = [es, next];
    clock.now = T0 + 2 * JWKS_RETRY_MS;
    expect(await verify(await sign(next, claims()))).toEqual(valid);
    expect(fetchJwks).toHaveBeenCalledTimes(3);
  });

  it("keys unreachable or unusable (network error, 500, too long, not JSON, none usable): Supabase Auth decides, tried again after JWKS_RETRY_MS", async () => {
    const es = await makeKey("ES256", "key-es");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const serves = ["down", "500", "huge", "huge-streamed", "not-json", "empty"] as const;
    try {
      for (const serve of serves) {
        const { verify, fetchJwks, clock, state } = setUp([es]);
        state.serve = serve;
        const token = await sign(es, claims());
        expect(await verify(token)).toEqual({ kind: "unverifiable" });
        expect(await verify(token)).toEqual({ kind: "unverifiable" });
        expect(fetchJwks).toHaveBeenCalledTimes(1);
        state.serve = "ok";
        clock.now = T0 + JWKS_RETRY_MS;
        expect(await verify(token)).toEqual(valid);
        expect(fetchJwks).toHaveBeenCalledTimes(2);
      }
      expect(warn).toHaveBeenCalledTimes(serves.length);
      for (const call of warn.mock.calls) expect(String(call)).not.toContain("padding");
    } finally {
      warn.mockRestore();
    }
  });

  it("a fetch that hangs is given up on (the request then asks Supabase Auth)", async () => {
    const es = await makeKey("ES256", "key-es");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const hang = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          }),
      );
      const verify = createLocalTokenVerifier({ supabaseUrl: PROJECT, fetch: hang as unknown as typeof fetch, now: () => T0 });
      expect(await verify(await sign(es, claims()))).toEqual({ kind: "unverifiable" });
      expect(hang).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("once the keys are stale and can't be fetched again, they aren't used", async () => {
    const es = await makeKey("ES256", "key-es");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { verify, clock, state } = setUp([es]);
      const token = await sign(es, claims());
      expect(await verify(token)).toEqual(valid);
      state.serve = "down";
      clock.now = T0 + JWKS_TTL_MS;
      expect(await verify(token)).toEqual({ kind: "unverifiable" });
    } finally {
      warn.mockRestore();
    }
  });

  it("skips published keys it can't use (encryption keys, other curves, malformed)", async () => {
    const es = await makeKey("ES256", "key-es");
    const { verify, state } = setUp([es]);
    state.keys = [{ ...es, jwk: { ...es.jwk, use: "enc" } }];
    expect(await verify(await sign(es, claims()))).toEqual({ kind: "unverifiable" });
    const { verify: verify2, state: state2 } = setUp([es]);
    state2.keys = [{ ...es, jwk: { ...es.jwk, x: "AAAA" } }];
    expect(await verify2(await sign(es, claims()))).toEqual({ kind: "unverifiable" });
  });

  it("an answer with no usable keys (or a failed fetch) doesn't replace keys that work", async () => {
    const es = await makeKey("ES256", "key-es");
    const next = await makeKey("ES256", "key-next");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const serve of ["empty", "down", "huge"] as const) {
        const { verify, clock, state, fetchJwks } = setUp([es]);
        expect(await verify(await sign(es, claims()))).toEqual(valid);
        // An unknown key id makes it fetch again; that answer is unusable.
        state.serve = serve;
        clock.now = T0 + JWKS_RETRY_MS;
        expect(await verify(await sign(next, claims()))).toEqual({ kind: "unverifiable" });
        expect(fetchJwks).toHaveBeenCalledTimes(2);
        // The keys from before still verify, until their JWKS_TTL_MS is up.
        expect(await verify(await sign(es, claims()))).toEqual(valid);
        clock.now = T0 + JWKS_TTL_MS;
        expect(await verify(await sign(es, claims({ iat: nowSeconds + 600, exp: nowSeconds + 3600 })))).toEqual({ kind: "unverifiable" });
      }
    } finally {
      warn.mockRestore();
    }
  });

  it(`looks at the first MAX_KEYS (${MAX_KEYS}) published keys only`, async () => {
    const keys = await Promise.all(Array.from({ length: MAX_KEYS + 5 }, (_, i) => makeKey("ES256", `key-${i}`)));
    const { verify } = setUp(keys);
    expect(await verify(await sign(keys[MAX_KEYS - 1], claims()))).toEqual(valid);
    expect(await verify(await sign(keys[MAX_KEYS + 2], claims()))).toEqual({ kind: "unverifiable" });
  });

  it("fetches keys only over https, or plain http to this machine", async () => {
    const es = await makeKey("ES256", "key-es");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const plain = vi.fn(async () => Response.json({ keys: [es.jwk] }));
      const verify = createLocalTokenVerifier({ supabaseUrl: "http://project.supabase.test", fetch: plain as unknown as typeof fetch, now: () => T0 });
      expect(await verify(await sign(es, claims({ iss: "http://project.supabase.test/auth/v1" })))).toEqual({ kind: "unverifiable" });
      expect(plain).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);

      const local = vi.fn(async () => Response.json({ keys: [es.jwk] }));
      const verifyLocal = createLocalTokenVerifier({ supabaseUrl: "http://127.0.0.1:54321", fetch: local as unknown as typeof fetch, now: () => T0 });
      expect(await verifyLocal(await sign(es, claims({ iss: "http://127.0.0.1:54321/auth/v1" })))).toEqual(valid);
      expect(local).toHaveBeenCalledWith("http://127.0.0.1:54321/auth/v1/.well-known/jwks.json", expect.anything());
    } finally {
      warn.mockRestore();
    }
  });
});
