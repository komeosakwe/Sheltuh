import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { AuthUnavailableError, tokenChecks } from "@/lib/server/auth";

/**
 * tokenChecks (lib/server/auth.ts) over the real Supabase client with a
 * stand-in for the network: which of Auth's answers mean "this token isn't
 * valid" and which mean "it couldn't be checked".
 */
function checksWith(answer: () => Response | Promise<Response>) {
  const client = createClient("https://auth.test", "publishable-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async () => answer() },
  });
  return tokenChecks(client.auth);
}

const json = (status: number, body: unknown) => () => Response.json(body, { status });

describe("tokenChecks", () => {
  it("a valid token is its caller, either way", async () => {
    const checks = checksWith(
      json(200, { id: "u1", email: "mia@example.com", email_confirmed_at: "2026-10-01T00:00:00Z", app_metadata: { role: "admin" } }),
    );
    const caller = { userId: "u1", email: "mia@example.com", emailVerified: true, isAdmin: true, isSales: false };
    expect(await checks.checkAccessToken("t")).toEqual(caller);
    expect(await checks.verifyAccessToken("t")).toEqual(caller);
  });

  it.each([
    ["sales", { isAdmin: false, isSales: true }],
    ["admin", { isAdmin: true, isSales: false }],
    ["Sales", { isAdmin: false, isSales: false }],
    [undefined, { isAdmin: false, isSales: false }],
  ])("app_metadata role %s is the sales role only when it's exactly `sales`", async (role, expected) => {
    const checks = checksWith(json(200, { id: "u1", email: "sam@example.com", email_confirmed_at: "2026-10-01T00:00:00Z", app_metadata: role ? { role } : {} }));
    expect(await checks.checkAccessToken("t")).toMatchObject(expected);
    expect(await checks.verifyAccessToken("t")).toMatchObject(expected);
  });

  it("user_metadata (which the person can set themselves) never gives a role", async () => {
    const checks = checksWith(json(200, { id: "u1", email: "sam@example.com", app_metadata: {}, user_metadata: { role: "sales" } }));
    expect(await checks.checkAccessToken("t")).toMatchObject({ isAdmin: false, isSales: false });
  });

  it.each([
    ["a bad or expired token", json(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" })],
    ["a signed-out session", json(403, { code: 403, error_code: "session_not_found", msg: "Session not found" })],
    ["a deleted user", json(403, { code: 403, error_code: "user_not_found", msg: "User not found" })],
    ["a 401", json(401, { code: 401, error_code: "no_authorization", msg: "no authorization" })],
  ])("%s is nobody, either way", async (_name, answer) => {
    expect(await checksWith(answer).checkAccessToken("t")).toBeNull();
    expect(await checksWith(answer).verifyAccessToken("t")).toBeNull();
  });

  it.each([
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a 500", json(500, { code: 500, error_code: "unexpected_failure", msg: "oops" })],
    ["a gateway's 503 page", () => new Response("<html>down</html>", { status: 503 })],
    ["a gateway's 522 page", () => new Response("timed out", { status: 522 })],
    ["a rate limit", json(429, { code: 429, error_code: "over_request_rate_limit", msg: "slow down" })],
    ["an answer that isn't Auth's", () => new Response("<html>blocked</html>", { status: 403 })],
  ])("%s says nothing about the token: checkAccessToken throws, verifyAccessToken treats it as signed out", async (_name, answer) => {
    await expect(checksWith(answer).checkAccessToken("t")).rejects.toBeInstanceOf(AuthUnavailableError);
    expect(await checksWith(answer).verifyAccessToken("t")).toBeNull();
  });
});
