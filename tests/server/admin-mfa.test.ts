import { createClient } from "@supabase/supabase-js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminMfaRequired, tokenChecks } from "@/lib/server/auth";
import { adminSummary } from "@/lib/server/handlers/admin";
import { runTrendingCron } from "@/lib/server/handlers/trending";
import { getMe } from "@/lib/server/handlers/me";
import { getMyOrganiser } from "@/lib/server/handlers/organisers";
import { runHandler, type Handler } from "@/lib/server/route";
import { MFA_REQUIRED_CODE } from "@/lib/two-step";
import { CRON_SECRET, TestApi } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

/**
 * Two-step sign-in for admins (lib/server/auth.ts): with ADMIN_REQUIRE_MFA on, an account with the admin
 * role is an admin only on a session whose access token says `aal2`. The real Supabase client checks each
 * token against a stand-in for Supabase Auth, which knows these tokens and refuses any other; the handlers
 * run on the test database.
 */

/** An access token shaped as Supabase Auth's: header.payload.signature, the payload carrying `aal`. */
function accessToken(sub: string, aal: string | undefined): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub, ...(aal ? { aal } : {}) })}.signature`;
}

/** Supabase Auth's GET /user: the user behind a token it issued, 403 for any other. */
function authKnowing(users: Map<string, { id: string; email: string; admin: boolean }>) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const token = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("authorization")?.replace(/^Bearer /, "");
    const user = token ? users.get(token) : undefined;
    if (!user) return Response.json({ code: 403, error_code: "bad_jwt", msg: "invalid JWT" }, { status: 403 });
    return Response.json({
      id: user.id,
      email: user.email,
      email_confirmed_at: "2026-10-01T00:00:00Z",
      app_metadata: user.admin ? { role: "admin" } : {},
    });
  };
}

function checksOver(users: Map<string, { id: string; email: string; admin: boolean }>, requireMfa: boolean) {
  const client = createClient("https://auth.test", "publishable-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: authKnowing(users) },
  });
  return tokenChecks(client.auth, () => requireMfa);
}

describe("ADMIN_REQUIRE_MFA", () => {
  it("is on only for 1, and off by default", () => {
    expect(adminMfaRequired({})).toBe(false);
    expect(adminMfaRequired({ ADMIN_REQUIRE_MFA: "" })).toBe(false);
    expect(adminMfaRequired({ ADMIN_REQUIRE_MFA: "0" })).toBe(false);
    expect(adminMfaRequired({ ADMIN_REQUIRE_MFA: "true" })).toBe(false);
    expect(adminMfaRequired({ ADMIN_REQUIRE_MFA: "1" })).toBe(true);
    expect(adminMfaRequired({ ADMIN_REQUIRE_MFA: " 1 " })).toBe(true);
  });
});

describe("tokenChecks with two-step sign-in", () => {
  const admin = { id: "u-admin", email: "admin@example.com", admin: true };
  const member = { id: "u-member", email: "member@example.com", admin: false };
  const aal1 = accessToken(admin.id, "aal1");
  const aal2 = accessToken(admin.id, "aal2");
  const noLevel = accessToken(admin.id, undefined);
  const memberToken = accessToken(member.id, "aal1");
  const users = new Map([
    [aal1, admin],
    [aal2, admin],
    [noLevel, admin],
    ["not-a-jwt", admin],
    [memberToken, member],
  ]);
  const adminCaller = { userId: admin.id, email: admin.email, emailVerified: true, isAdmin: true };
  const memberCaller = { userId: member.id, email: member.email, emailVerified: true, isAdmin: false };

  it("switched off, an admin is an admin whatever the session's level", async () => {
    const checks = checksOver(users, false);
    for (const token of [aal1, aal2, noLevel, "not-a-jwt"]) {
      expect(await checks.verifyAccessToken(token)).toEqual(adminCaller);
      expect(await checks.checkAccessToken(token)).toEqual(adminCaller);
    }
  });

  it("switched on, an admin's session without a code isn't an admin's, and says why", async () => {
    const checks = checksOver(users, true);
    for (const token of [aal1, noLevel, "not-a-jwt"]) {
      const expected = { ...adminCaller, isAdmin: false, mfaRequired: true };
      expect(await checks.verifyAccessToken(token)).toEqual(expected);
      expect(await checks.checkAccessToken(token)).toEqual(expected);
    }
  });

  it("switched on, an admin's session that entered a code is an admin's", async () => {
    const checks = checksOver(users, true);
    expect(await checks.verifyAccessToken(aal2)).toEqual(adminCaller);
    expect(await checks.checkAccessToken(aal2)).toEqual(adminCaller);
  });

  it("a member is the same either way", async () => {
    expect(await checksOver(users, false).verifyAccessToken(memberToken)).toEqual(memberCaller);
    expect(await checksOver(users, true).verifyAccessToken(memberToken)).toEqual(memberCaller);
  });

  it("a token Supabase Auth refuses is nobody, whatever it claims", async () => {
    const forged = accessToken(admin.id, "aal2").replace(/signature$/, "forged");
    expect(await checksOver(users, true).verifyAccessToken(forged)).toBeNull();
    expect(await checksOver(users, true).checkAccessToken(forged)).toBeNull();
  });
});

describe("admin routes with two-step sign-in", () => {
  let api: TestApi;
  let reset: () => Promise<void>;
  let users: Map<string, { id: string; email: string; admin: boolean }>;
  let adminAal1: string;
  let adminAal2: string;
  let memberToken: string;

  beforeAll(async () => {
    const testDb = await createTestDb();
    reset = testDb.reset;
    api = new TestApi(testDb.db);
  });

  beforeEach(async () => {
    await reset();
    api = new TestApi(api.db);
    const admin = await api.signUp({ admin: true });
    const member = await api.signUp();
    adminAal1 = accessToken(admin.userId, "aal1");
    adminAal2 = accessToken(admin.userId, "aal2");
    memberToken = accessToken(member.userId, "aal1");
    const adminUser = { id: admin.userId, email: admin.email, admin: true };
    users = new Map([
      [adminAal1, adminUser],
      [adminAal2, adminUser],
      [memberToken, { id: member.userId, email: member.email, admin: false }],
    ]);
  });

  /** The handler as a route runs it, its tokens checked by tokenChecks with the switch on or off. */
  async function call(handler: Handler, token: string | undefined, requireMfa: boolean, headers: Record<string, string> = {}) {
    const req = new Request("https://sheltuh.test/api/test", {
      headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    const res = await runHandler(handler, req, {}, { ...api.deps, ...checksOver(users, requireMfa) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("switched off: an admin route answers an admin as before, with or without a code", async () => {
    expect((await call(adminSummary, adminAal1, false)).status).toBe(200);
    expect((await call(adminSummary, adminAal2, false)).status).toBe(200);
  });

  it("switched on: a session without a code gets 403 mfa_required", async () => {
    const res = await call(adminSummary, adminAal1, true);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(MFA_REQUIRED_CODE);
    expect(res.body.error).toBe("Enter your two-step sign-in code to continue.");
  });

  it("switched on: a session that entered a code is let in", async () => {
    const res = await call(adminSummary, adminAal2, true);
    expect(res.status).toBe(200);
    expect(res.body.code).toBeUndefined();
  });

  it("a member gets the plain 403 either way, and signed out the 401", async () => {
    for (const requireMfa of [false, true]) {
      const res = await call(adminSummary, memberToken, requireMfa);
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ error: "Admin access required." });
      expect(res.body.code).toBeUndefined();
      expect((await call(adminSummary, undefined, requireMfa)).status).toBe(401);
    }
  });

  it("switched on: routes that aren't admin routes still answer everyone, the admin without a code included", async () => {
    expect((await call(getMe, memberToken, true)).status).toBe(200);
    expect((await call(getMe, adminAal1, true)).status).toBe(200);
    expect((await call(getMe, adminAal2, true)).status).toBe(200);
    // No organiser of their own: the same answer as any member's.
    expect((await call(getMyOrganiser, adminAal1, true)).status).toBe((await call(getMyOrganiser, memberToken, true)).status);
  });

  it("switched on: a cron route still runs on its secret alone", async () => {
    const res = await call(runTrendingCron, undefined, true, { authorization: `Bearer ${CRON_SECRET}` });
    expect(res.status).toBe(200);
  });
});
