import {
  accountDeletionErrorKind,
  cancelAccountDeletion,
  deleteAccount,
  getAccountDeletion,
  parseAccountDeletionState,
  requestAccountDeletion,
  toAccountDeletionError,
} from "~/api/account";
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
    // Support mode (our support team closes the account; the API never says why).
    expect(parseAccountDeletionState({ ...STATE, mode: "support" })).toEqual({ ...STATE, mode: "support" });
    for (const bad of [null, [], { ...STATE, mode: "owner" }, { ...STATE, recentSignIn: "yes" }, { ...STATE, upcoming: { bought: -1, received: 0 } }, { ...STATE, upcoming: null }]) {
      expect(parseAccountDeletionState(bad)).toBeNull();
    }
  });

  it("reads the open request's time in every mode, leaving it out when an older server doesn't send it", () => {
    const at = "2026-12-09T03:00:00.000Z";
    expect(parseAccountDeletionState({ ...STATE, requestedAt: at })).toEqual({ ...STATE, requestedAt: at });
    expect(parseAccountDeletionState({ ...STATE, requestedAt: null })).toEqual({ ...STATE, requestedAt: null });
    expect(parseAccountDeletionState({ ...STATE, requestedAt: "soon" })).toEqual({ ...STATE, requestedAt: null });
    expect(parseAccountDeletionState(STATE)).toEqual(STATE);
    expect(parseAccountDeletionState(STATE)).not.toHaveProperty("requestedAt");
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
    [409, { code: "needs_support" }, "support"],
    [409, { code: "delete_instead" }, "delete-instead"],
    [409, {}, "failed"],
    [429, {}, "rate-limited"],
    [503, { code: "try_again" }, "try-again"],
    [503, { code: "account_deletion_unavailable" }, "unavailable"],
    [503, {}, "no-answer"],
    [400, { code: "confirm_required" }, "failed"],
    [500, {}, "no-answer"],
    [502, {}, "no-answer"],
  ] as const)("reads a %i %j as %s", async (status, extra, kind) => {
    const { api } = client(async () => json(status, { error: "No.", ...extra }));
    await expect(deleteAccount(api)).rejects.toMatchObject({ name: "AccountDeletionError", kind, status });
  });

  it.each([200, 202])("never reads a %i as a deletion: only the route's own 204 is one (no answer, as far as we know)", async (status) => {
    const { api } = client(async () => json(status, { ok: true }));
    await expect(deleteAccount(api)).rejects.toMatchObject({ kind: "no-answer", status: 0, message: INCOMPLETE_MESSAGE });
  });

  it("asks support to close a host's account with POST /api/me/account-deletion, and cancels it with POST …/cancel", async () => {
    const requestedAt = "2026-12-09T03:00:00.000Z";
    const { api, calls, header } = client(async (url) => json(200, { requestedAt: url.endsWith("/cancel") ? null : requestedAt }));
    await expect(requestAccountDeletion(api)).resolves.toEqual({ requestedAt });
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/me/account-deletion`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(header(0, "authorization")).toBe("Bearer app-token");
    await expect(cancelAccountDeletion(api)).resolves.toEqual({ requestedAt: null });
    expect(calls[1]?.url).toBe(`${ORIGIN}/api/me/account-deletion/cancel`);
    expect(calls[1]?.init.method).toBe("POST");
  });

  it("reads a host request's refusals as the deletion's, and an answer that isn't one as no answer", async () => {
    const refusals = [
      [409, { code: "delete_instead" }, "delete-instead"],
      [409, { code: "admin_account" }, "admin"],
      [429, {}, "rate-limited"],
      [503, { code: "try_again" }, "try-again"],
      [503, { code: "account_deletion_unavailable" }, "unavailable"],
      [401, {}, "signed-out"],
    ] as const;
    for (const [status, extra, kind] of refusals) {
      const { api } = client(async () => json(status, { error: "No.", ...extra }));
      await expect(requestAccountDeletion(api)).rejects.toMatchObject({ name: "AccountDeletionError", kind, status });
    }
    // A cancel can be busy too (support is closing the account right now): try again, with Retry-After.
    const busy = client(async () => json(503, { error: "We couldn't cancel your request just now.", code: "try_again" }, { "retry-after": "5" }));
    await expect(cancelAccountDeletion(busy.api)).rejects.toMatchObject({ kind: "try-again", status: 503, retryAfterMs: 5000 });
    for (const garbled of [{}, { requestedAt: "soon" }, { requestedAt: 12 }]) {
      const { api } = client(async () => json(200, garbled));
      await expect(cancelAccountDeletion(api)).rejects.toMatchObject({ kind: "no-answer", message: INCOMPLETE_MESSAGE });
    }
  });

  it.each([502, 504, 524])("reads a gateway's %i as no answer (the route may have run), even with a JSON body", async (status) => {
    const { api } = client(async () => json(status, { error: "Gateway timeout." }));
    await expect(deleteAccount(api)).rejects.toMatchObject({ kind: "no-answer", status });
  });

  it.each([400, 403, 404, 409, 500, 503])("reads a %i without the API's JSON error body (an error page) as no answer", async (status) => {
    const { api } = client(async () => new Response("<html>Bad gateway</html>", { status, headers: { "content-type": "text/html" } }));
    await expect(deleteAccount(api)).rejects.toMatchObject({ kind: "no-answer", status, bodyMissing: true });
    // A JSON body that isn't the API's error isn't the API's either.
    const other = client(async () => json(status, { message: "Something else." }));
    await expect(deleteAccount(other.api)).rejects.toMatchObject({ kind: "no-answer", status });
  });

  it("keeps a 401 as signed out and a 429 as rate-limited, body or not; the API's own 500 is no clear answer", async () => {
    const page = (status: number) => async () => new Response("nope", { status, headers: { "content-type": "text/plain" } });
    await expect(deleteAccount(client(page(401)).api)).rejects.toMatchObject({ kind: "signed-out" });
    await expect(deleteAccount(client(page(429)).api)).rejects.toMatchObject({ kind: "rate-limited" });
    await expect(deleteAccount(client(async () => json(500, { error: "Boom." })).api)).rejects.toMatchObject({ kind: "no-answer", bodyMissing: false });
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
