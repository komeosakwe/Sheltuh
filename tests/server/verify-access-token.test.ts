import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The production verifyAccessToken (lib/server/deps.ts getDeps): Supabase Auth's getUser decides whether the token
// is valid and whose it is; only then is the token's own sign-in time read (lib/server/token-claims.ts). Supabase's
// client is stubbed, and the database is never connected to (postgres.js connects on the first query).

const getUser = vi.fn();
const createClient = vi.fn<(url: string, key: string, options: unknown) => { auth: { getUser: typeof getUser } }>(() => ({ auth: { getUser } }));
vi.mock("@supabase/supabase-js", () => ({ createClient }));

const USER = "6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";
const now = () => Math.floor(Date.now() / 1000);
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (payload: unknown) => `${part({ alg: "ES256", typ: "JWT" })}.${part(payload)}.c2lnbmF0dXJl`;

/** Supabase Auth's answer for an accepted token. */
function accepts(user: Record<string, unknown> = {}) {
  getUser.mockResolvedValueOnce({
    data: { user: { id: USER, email: "mia@example.com", email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: {}, ...user } },
    error: null,
  });
}

let verify: (token: string) => Promise<unknown>;
let verifyLocally: (token: string) => Promise<unknown>;
let clientCalls: unknown[][] = [];

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "postgres://nobody@127.0.0.1:1/never");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("AUTH_LOCAL_TOKEN_CHECK", "on");
  const { getDeps } = await import("@/lib/server/deps");
  verify = getDeps().verifyAccessToken;
  verifyLocally = getDeps().verifyAccessTokenLocally;
  // Recorded once here: getDeps creates (and caches) the client on its first call, and mock call lists don't outlive this hook.
  clientCalls = createClient.mock.calls.map((args) => [...args]);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  getUser.mockReset();
});

describe("getDeps().verifyAccessToken", () => {
  it("asks Supabase Auth with the project's URL and publishable key, and no stored session", () => {
    expect(clientCalls).toEqual([
      ["https://project.supabase.test", "sb_publishable_test", { auth: { persistSession: false, autoRefreshToken: false } }],
    ]);
  });

  it("an accepted token: the caller from Supabase's user, authenticatedAt from the token's sign-in", async () => {
    const signedIn = now() - 120;
    const t = token({ sub: USER, amr: [{ method: "password", timestamp: signedIn }] });
    accepts();
    expect(await verify(t)).toEqual({
      userId: USER,
      email: "mia@example.com",
      emailVerified: true,
      isAdmin: false,
      authenticatedAt: signedIn,
    });
    expect(getUser).toHaveBeenCalledExactlyOnceWith(t);
  });

  it("the role and confirmation come from Supabase's user, never from the token", async () => {
    const t = token({ sub: USER, app_metadata: { role: "admin" }, amr: [{ method: "otp", timestamp: now() }] });
    accepts({ email_confirmed_at: null });
    expect(await verify(t)).toMatchObject({ emailVerified: false, isAdmin: false });
    accepts({ app_metadata: { role: "admin" } });
    expect(await verify(t)).toMatchObject({ emailVerified: true, isAdmin: true });
  });

  it("no sign-in time when the token's amr has only non-sign-in methods, or is for another user", async () => {
    accepts();
    expect(await verify(token({ sub: USER, amr: [{ method: "totp", timestamp: now() }] }))).toMatchObject({ authenticatedAt: undefined });
    accepts();
    expect(await verify(token({ sub: "someone-else", amr: [{ method: "password", timestamp: now() }] }))).toMatchObject({
      userId: USER,
      authenticatedAt: undefined,
    });
  });

  it("a token Supabase Auth refuses is null, however fresh its claims look", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "User from sub claim in JWT does not exist", status: 403 } });
    expect(await verify(token({ sub: USER, amr: [{ method: "password", timestamp: now() }] }))).toBeNull();
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect(await verify(token({ sub: USER, amr: [{ method: "password", timestamp: now() }] }))).toBeNull();
  });
});

/** An ES256 key published as the project's, and tokens signed with it as Supabase Auth issues them. */
async function projectKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "project-key", alg: "ES256", use: "sig" };
  const sign = async (extra: Record<string, unknown> = {}) => {
    const input = `${part({ alg: "ES256", kid: "project-key", typ: "JWT" })}.${part({
      iss: "https://project.supabase.test/auth/v1",
      aud: "authenticated",
      sub: USER,
      role: "authenticated",
      iat: now(),
      exp: now() + 3600,
      session_id: "11111111-1111-4111-8111-111111111111",
      app_metadata: {},
      ...extra,
    })}`;
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(input));
    return `${input}.${Buffer.from(signature).toString("base64url")}`;
  };
  return { jwk, sign };
}

describe("getDeps().verifyAccessTokenLocally", () => {
  it("AUTH_LOCAL_TOKEN_CHECK=on, an ES256 token: verified here against the project's published keys, without getUser", async () => {
    const { jwk, sign } = await projectKey();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ keys: [jwk] }));
    try {
      expect(await verifyLocally(await sign())).toEqual({ userId: USER, local: true });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0][0])).toBe("https://project.supabase.test/auth/v1/.well-known/jwks.json");
      expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: "error" });
      expect(getUser).not.toHaveBeenCalled();
      // A bad signature: 401 without asking anyone; an admin's token: Supabase Auth decides.
      const good = await sign();
      expect(await verifyLocally(`${good.slice(0, good.lastIndexOf("."))}.${"A".repeat(86)}`)).toBeNull();
      expect(getUser).not.toHaveBeenCalled();
      const adminToken = await sign({ app_metadata: { role: "admin" } });
      accepts({ app_metadata: { role: "admin" } });
      expect(await verifyLocally(adminToken)).toEqual({ userId: USER, local: true });
      expect(getUser).toHaveBeenCalledWith(adminToken);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("AUTH_LOCAL_TOKEN_CHECK unset: even an ES256 token goes to getUser, and no keys are fetched", async () => {
    vi.resetModules();
    vi.stubEnv("AUTH_LOCAL_TOKEN_CHECK", "");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const { getDeps } = await import("@/lib/server/deps");
      const { sign } = await projectKey();
      const t = await sign();
      accepts();
      expect(await getDeps().verifyAccessTokenLocally(t)).toEqual({ userId: USER, local: true });
      expect(getUser).toHaveBeenCalledWith(t);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      vi.stubEnv("AUTH_LOCAL_TOKEN_CHECK", "on");
    }
  });

  it("a shared-secret (HS256) token: asks Supabase Auth exactly as verifyAccessToken, and fetches no keys", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const hs = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: USER, exp: now() + 3600 })}.c2lnbmF0dXJl`;
      accepts({ app_metadata: { role: "admin" } });
      expect(await verifyLocally(hs)).toEqual({ userId: USER, local: true });
      expect(getUser).toHaveBeenCalledWith(hs);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("an expired token is refused without asking anyone", async () => {
    expect(await verifyLocally(token({ sub: USER, exp: now() - 1 }))).toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });
});
