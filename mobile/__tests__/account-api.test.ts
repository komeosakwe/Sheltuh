import { accountDeletionErrorKind, deleteAccount, getAccountDeletion, parseAccountDeletionState, toAccountDeletionError } from "~/api/account";
import { ApiError, createApiClient, INCOMPLETE_MESSAGE, OFFLINE_MESSAGE, RequestAbortedError } from "~/api/client";

const ORIGIN = "https://sheltuh.example";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** The client over a fetch that records its calls and answers with `answer`. */
function client(answer: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = jest.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url, init);
  });
  const api = createApiClient({ origin: ORIGIN, getToken: async () => "app-token", fetch: fetch as unknown as typeof globalThis.fetch });
  const header = (i: number, name: string) => (calls[i]?.init.headers as Record<string, string> | undefined)?.[name];
  return { api, calls, header };
}

const STATE = { mode: "delete", recentSignIn: false, withdrawsBuyerDetails: true, upcoming: { bought: 2, received: 1 } };

describe("the account deletion API", () => {
  it("reads what a deletion would do with the app's token", async () => {
    const { api, calls, header } = client(async () => json(200, STATE));
    await expect(getAccountDeletion(api)).resolves.toEqual(STATE);
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/me/account-deletion`);
    expect(calls[0]?.init.method).toBe("GET");
    expect(header(0, "authorization")).toBe("Bearer app-token");
  });

  it("keeps a host's name and request, and refuses an answer that isn't a deletion state", () => {
    expect(parseAccountDeletionState({ ...STATE, mode: "host", host: { name: "Night Owls", requestedAt: null } })).toEqual({
      ...STATE,
      mode: "host",
      host: { name: "Night Owls", requestedAt: null },
    });
    for (const bad of [null, [], { ...STATE, mode: "owner" }, { ...STATE, recentSignIn: "yes" }, { ...STATE, upcoming: { bought: -1, received: 0 } }, { ...STATE, upcoming: null }]) {
      expect(parseAccountDeletionState(bad)).toBeNull();
    }
  });

  it("says a garbled answer didn't come through, as no answer", async () => {
    const { api } = client(async () => json(200, { mode: "nope" }));
    await expect(getAccountDeletion(api)).rejects.toMatchObject({ name: "AccountDeletionError", kind: "no-answer", message: INCOMPLETE_MESSAGE });
  });

  it("deletes with DELETE /api/me {confirm: DELETE}, the 204 resolving, with the app's token by default", async () => {
    const { api, calls, header } = client(async () => new Response(null, { status: 204 }));
    await expect(deleteAccount(api)).resolves.toBeUndefined();
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/me`);
    expect(calls[0]?.init.method).toBe("DELETE");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ confirm: "DELETE" });
    expect(header(0, "authorization")).toBe("Bearer app-token");
  });

  it("sends the re-authenticated session's token, and Apple's code when there is one", async () => {
    const { api, calls, header } = client(async () => new Response(null, { status: 204 }));
    const getToken = jest.fn(async () => "fresh-token");
    await deleteAccount(api, { getToken, appleAuthorizationCode: "c0de.apple" });
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(header(0, "authorization")).toBe("Bearer fresh-token");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ confirm: "DELETE", appleAuthorizationCode: "c0de.apple" });
  });

  it.each([
    [401, {}, "signed-out"],
    [403, { code: "recent_sign_in_required" }, "recent-sign-in"],
    [403, {}, "failed"],
    [409, { code: "host_account" }, "host"],
    [409, { code: "admin_account" }, "admin"],
    [409, {}, "failed"],
    [429, {}, "rate-limited"],
    [503, { code: "try_again" }, "try-again"],
    [503, {}, "failed"],
    [400, { code: "confirm_required" }, "failed"],
    [500, {}, "failed"],
  ] as const)("reads a %i %j as %s", async (status, extra, kind) => {
    const { api } = client(async () => json(status, { error: "No.", ...extra }));
    await expect(deleteAccount(api)).rejects.toMatchObject({ name: "AccountDeletionError", kind, status });
  });

  it("keeps a 429's Retry-After", async () => {
    const { api } = client(async () => json(429, { error: "Too many." }, { "retry-after": "125" }));
    await expect(deleteAccount(api)).rejects.toMatchObject({ kind: "rate-limited", retryAfterMs: 125_000 });
  });

  it("reads no answer (no connection) as no-answer: it may or may not have happened", async () => {
    const { api } = client(async () => {
      throw new TypeError("Network request failed");
    });
    await expect(deleteAccount(api)).rejects.toMatchObject({ kind: "no-answer", status: 0, message: OFFLINE_MESSAGE });
  });

  it("passes the caller's own cancel on as it came, and anything else as failed", () => {
    const aborted = new RequestAbortedError();
    expect(toAccountDeletionError(aborted)).toBe(aborted);
    expect(toAccountDeletionError(new Error("boom"))).toMatchObject({ kind: "failed", message: "boom" });
    expect(accountDeletionErrorKind(new ApiError(0, OFFLINE_MESSAGE))).toBe("no-answer");
  });
});
