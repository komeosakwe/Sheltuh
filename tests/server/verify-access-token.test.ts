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

describe("getDeps().verifyAccessTokenLocally", () => {
  it("a shared-secret (HS256) token: asks Supabase Auth exactly as verifyAccessToken, and fetches no keys", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const hs = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: USER, exp: now() + 3600 })}.c2lnbmF0dXJl`;
      accepts({ app_metadata: { role: "admin" } });
      expect(await verifyLocally(hs)).toMatchObject({ userId: USER, emailVerified: true, isAdmin: true });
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
