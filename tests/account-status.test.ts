import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountStatusForToken } from "@/lib/auth/account-status";

/** lib/auth/account-status.ts: is a refused token's account gone? Supabase Auth's GET /user, mocked at the client. */

const getUser = vi.fn();
let configured = true;
vi.mock("@/lib/supabase/lazy-browser", () => ({
  loadSupabaseBrowserClient: async () => (configured ? { auth: { getUser: (jwt: string) => getUser(jwt) } } : undefined),
}));

beforeEach(() => {
  getUser.mockReset();
  configured = true;
});

describe("accountStatusForToken", () => {
  it("asks with the token it's given: the user is there, so the account exists", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    expect(await accountStatusForToken("tok")).toBe("exists");
    expect(getUser).toHaveBeenCalledWith("tok");
  });

  it("user_not_found: gone", async () => {
    getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthApiError("User from sub claim in JWT does not exist", 403, "user_not_found"),
    });
    expect(await accountStatusForToken("tok")).toBe("gone");
  });

  it("another refusal (an ended session, a bad token): the account exists", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("Session not found", 403, "session_not_found") });
    expect(await accountStatusForToken("tok")).toBe("exists");
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("invalid JWT", 401, "bad_jwt") });
    expect(await accountStatusForToken("tok")).toBe("exists");
  });

  it("no answer (offline, a 5xx, a throw) or no Supabase: unknown", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) });
    expect(await accountStatusForToken("tok")).toBe("unknown");
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("boom", 500, "unexpected_failure") });
    expect(await accountStatusForToken("tok")).toBe("unknown");
    getUser.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await accountStatusForToken("tok")).toBe("unknown");
    configured = false;
    expect(await accountStatusForToken("tok")).toBe("unknown");
  });
});
