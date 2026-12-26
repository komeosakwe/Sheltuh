import {
  ApiError,
  BUSY_MESSAGE,
  createApiClient,
  INCOMPLETE_MESSAGE,
  isRouteMissing,
  NOT_AVAILABLE_YET_MESSAGE,
  OFFLINE_MESSAGE,
  parseRetryAfter,
  REQUEST_TIMEOUT_MS,
  RequestAbortedError,
  SERVER_FAILED_MESSAGE,
  SignedOutError,
  SignInNotRenewedError,
  SIGNED_OUT_MESSAGE,
  TIMED_OUT_MESSAGE,
} from "~/api/client";
import { appUserAgent } from "~/api/user-agent";

const ORIGIN = "https://sheltuh.example";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A fetch that records its calls and answers with `answer`. */
function fakeFetch(answer: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = jest.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer(url, init);
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

/** A fetch that never answers until its signal aborts (then rejects, as fetch does). */
const hangingFetch = (_url: string, init: RequestInit) =>
  new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));

/** Call `i`'s request header `name` (the client always sends a plain object of headers). */
function headerOf(calls: { init: RequestInit }[], i: number, name: string): string | undefined {
  const call = calls[i];
  if (!call) throw new Error(`fetch wasn't called ${i + 1} times`);
  return (call.init.headers as Record<string, string>)[name];
}

describe("the API client", () => {
  it("sends an upload's bytes as they are, under their own media type", async () => {
    const { calls, fetch } = fakeFetch(async () => json(200, { ok: true }));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    const bytes = new Uint8Array([255, 216, 255, 0]);
    await api.request("/profiles/me/cover", { method: "PUT", upload: { bytes, type: "image/jpeg" } });
    expect(calls[0]?.init.body).toBe(bytes);
    expect(headerOf(calls, 0, "content-type")).toBe("image/jpeg");
    expect(headerOf(calls, 0, "authorization")).toBe("Bearer t");
  });

  it("calls the absolute API origin with a Bearer token read fresh for each request", async () => {
    let n = 0;
    const getToken = jest.fn(async () => `token-${++n}`);
    const { calls, fetch } = fakeFetch(async () => json(200, { ok: true }));
    const api = createApiClient({ origin: ORIGIN, getToken, fetch });

    await expect(api.request("/organisers/me/events/summary?filter=live")).resolves.toEqual({ ok: true });
    await api.request("/admin/events", { method: "POST", body: { a: 1 } });

    expect(calls[0]?.url).toBe(`${ORIGIN}/api/organisers/me/events/summary?filter=live`);
    expect(headerOf(calls, 0, "authorization")).toBe("Bearer token-1");
    expect(headerOf(calls, 1, "authorization")).toBe("Bearer token-2");
    expect(calls[1]?.init.method).toBe("POST");
    expect(calls[1]?.init.body).toBe('{"a":1}');
    expect(headerOf(calls, 1, "content-type")).toBe("application/json");
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("sends a request's own headers in lower case, but never in place of the client's own", async () => {
    const { calls, fetch } = fakeFetch(async () => json(200, {}));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "token", fetch, userAgent: "Sheltuh-app/1.0 (ios)" });
    await api.request("/x", {
      method: "POST",
      body: {},
      headers: {
        "Idempotency-Key": "key-1",
        Authorization: "Bearer someone-else",
        "Content-Type": "text/plain",
        Accept: "text/html",
        "User-Agent": "other",
      },
    });
    expect(calls[0]?.init.headers).toEqual({
      "idempotency-key": "key-1",
      accept: "application/json",
      "content-type": "application/json",
      authorization: "Bearer token",
      "user-agent": "Sheltuh-app/1.0 (ios)",
    });
    // A public route: a caller's authorization header is dropped too, and with no body there's no content-type.
    await api.request("/y", { auth: false, headers: { authorization: "Bearer x", "content-type": "application/json", "x-extra": "1" } });
    expect(calls[1]?.init.headers).toEqual({ "x-extra": "1", accept: "application/json", "user-agent": "Sheltuh-app/1.0 (ios)" });
  });

  it("sends no token to a public route", async () => {
    const getToken = jest.fn(async () => "token");
    const { calls, fetch } = fakeFetch(async () => json(200, {}));
    await createApiClient({ origin: ORIGIN, getToken, fetch }).request("/events", { auth: false });
    expect(headerOf(calls, 0, "authorization")).toBeUndefined();
    expect(getToken).not.toHaveBeenCalled();
  });

  it("is a 401 without calling the API only when there's no session", async () => {
    const { fetch } = fakeFetch(async () => json(200, {}));
    const api = createApiClient({ origin: ORIGIN, getToken: () => Promise.reject(new SignedOutError()), fetch });
    await expect(api.request("/x")).rejects.toMatchObject({ name: "ApiError", status: 401, message: SIGNED_OUT_MESSAGE });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is status 0, never signed out, when the token couldn't be refreshed", async () => {
    const { fetch } = fakeFetch(async () => json(200, {}));
    const offline = createApiClient({ origin: ORIGIN, getToken: () => Promise.reject(new ApiError(0, OFFLINE_MESSAGE)), fetch });
    await expect(offline.request("/x")).rejects.toMatchObject({ status: 0, message: OFFLINE_MESSAGE });
    const threw = createApiClient({ origin: ORIGIN, getToken: () => Promise.reject(new Error("storage exploded")), fetch });
    await expect(threw.request("/x")).rejects.toMatchObject({ status: 0, message: OFFLINE_MESSAGE });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says when it stopped still waiting for the token: the request was never sent", async () => {
    const { fetch } = fakeFetch(async () => json(200, {}));
    const never = createApiClient({ origin: ORIGIN, getToken: () => new Promise<string>(() => undefined), fetch });
    const controller = new AbortController();
    const cancelled = never.request("/x", { signal: controller.signal }).catch((e: unknown) => e);
    controller.abort();
    expect(await cancelled).toMatchObject({ name: "AbortError", duringSignIn: true });
    expect(await never.request("/x", { timeoutMs: 1 }).catch((e: unknown) => e)).toBeInstanceOf(SignInNotRenewedError);
    const threw = createApiClient({ origin: ORIGIN, getToken: () => Promise.reject(new Error("storage exploded")), fetch });
    expect(await threw.request("/x").catch((e: unknown) => e)).toBeInstanceOf(SignInNotRenewedError);
    expect(fetch).not.toHaveBeenCalled();
    // Stopped once it had been sent: not the sign-in.
    const hanging = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: () => new Promise<Response>(() => undefined) });
    expect(await hanging.request("/x", { timeoutMs: 5 }).catch((e: unknown) => e)).not.toBeInstanceOf(SignInNotRenewedError);
  });

  it.each([
    ["no body", () => new Response(null, { status: 200 })],
    ["HTML (a Wi-Fi sign-in page)", () => new Response("<html>Log in to Free WiFi</html>", { status: 200, headers: { "content-type": "text/html" } })],
    ["cut-off JSON", () => new Response('{"items": [', { status: 200, headers: { "content-type": "application/json" } })],
    ["JSON null", () => json(200, null)],
  ])("is status 0 for a success with %s", async (_label, answer) => {
    const { fetch } = fakeFetch(async () => answer());
    await expect(createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch }).request("/x")).rejects.toMatchObject({
      name: "ApiError",
      status: 0,
      message: INCOMPLETE_MESSAGE,
    });
  });

  it("throws the cancel, not the missing body, when the caller aborted while it was read", async () => {
    const controller = new AbortController();
    const { fetch } = fakeFetch(async () => {
      controller.abort();
      return new Response(null, { status: 200 });
    });
    const error = await createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch })
      .request("/x", { signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RequestAbortedError);
  });

  it("throws the web's ApiError for an HTTP error: status, the body's error, its field errors and the body", async () => {
    const { fetch } = fakeFetch(async () => json(400, { error: "Bad filter.", fieldErrors: { filter: "Unknown filter", n: 1 }, code: "x" }));
    const error = await createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch })
      .request("/x")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, message: "Bad filter.", fieldErrors: { filter: "Unknown filter" }, retryAfterMs: null });
    expect((error as ApiError).body).toMatchObject({ code: "x" });
  });

  it("knows a route the server doesn't have from the API's own 404, and never says its status to a person", async () => {
    let answer: Response = new Response("<html>404</html>", { status: 404, headers: { "content-type": "text/html" } });
    const { fetch } = fakeFetch(async () => answer);
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    const failure = () => api.request("/me/been-to").catch((e: unknown) => e);
    let error = await failure();
    expect(isRouteMissing(error)).toBe(true);
    expect(error).toMatchObject({ status: 404, message: NOT_AVAILABLE_YET_MESSAGE });
    // A route it has, without this method (DELETE /me on an older server).
    answer = new Response(null, { status: 405 });
    expect(isRouteMissing(await failure())).toBe(true);
    answer = json(404, { error: "Event not found." });
    error = await failure();
    expect(isRouteMissing(error)).toBe(false);
    expect(error).toMatchObject({ message: "Event not found." });
    answer = new Response("<html>500</html>", { status: 500, headers: { "content-type": "text/html" } });
    expect(isRouteMissing(await failure())).toBe(false);
  });

  it("marks an HTTP error without the API's own JSON error body as bodyMissing", async () => {
    let answer: Response = json(500, { error: "Boom." });
    const { fetch } = fakeFetch(async () => answer);
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    await expect(api.request("/x")).rejects.toMatchObject({ status: 500, message: "Boom.", bodyMissing: false });
    answer = new Response("<html>504</html>", { status: 504, headers: { "content-type": "text/html" } });
    await expect(api.request("/x")).rejects.toMatchObject({ status: 504, message: SERVER_FAILED_MESSAGE, bodyMissing: true });
    answer = json(502, { message: "not ours" });
    await expect(api.request("/x")).rejects.toMatchObject({ status: 502, bodyMissing: true });
  });

  it("says the status when the error has no JSON body", async () => {
    const { fetch } = fakeFetch(async () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }));
    await expect(createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch }).request("/x")).rejects.toMatchObject({
      status: 502,
      message: SERVER_FAILED_MESSAGE,
    });
  });

  it("reads a 429's Retry-After, in seconds or as a date", async () => {
    const now = Date.parse("2026-11-28T10:00:00Z");
    const seconds = fakeFetch(async () => json(429, { error: "Too many." }, { "retry-after": "300" }));
    await expect(createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: seconds.fetch, now: () => now }).request("/x")).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 300_000,
    });
    const date = fakeFetch(async () => json(429, {}, { "retry-after": "Sat, 28 Nov 2026 10:01:30 GMT" }));
    await expect(createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: date.fetch, now: () => now }).request("/x")).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 90_000,
    });
  });

  it("parses Retry-After strictly", () => {
    const now = Date.parse("2026-11-28T10:00:00Z");
    expect(parseRetryAfter("0", now)).toBe(0);
    expect(parseRetryAfter(" 12 ", now)).toBe(12_000);
    expect(parseRetryAfter("Sat, 28 Nov 2026 09:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter("-5", now)).toBeNull();
    expect(parseRetryAfter("1.5", now)).toBeNull();
    expect(parseRetryAfter("soon", now)).toBeNull();
  });

  it("is status 0 when the request gets no answer", async () => {
    const { fetch } = fakeFetch(() => Promise.reject(new TypeError("Network request failed")));
    await expect(createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch }).request("/x")).rejects.toMatchObject({
      status: 0,
      message: OFFLINE_MESSAGE,
    });
  });

  describe("timeout", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("gives up after the timeout with status 0 and aborts the request", async () => {
      const { calls, fetch } = fakeFetch(hangingFetch);
      const pending = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch }).request("/x").catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(calls[0]?.init.signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ name: "ApiError", status: 0, message: TIMED_OUT_MESSAGE });
      expect(calls[0]?.init.signal?.aborted).toBe(true);
    });

    it("takes a shorter timeout per request", async () => {
      const { fetch } = fakeFetch(hangingFetch);
      const pending = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch }).request("/x", { timeoutMs: 8000 }).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(8000);
      await expect(pending).resolves.toMatchObject({ status: 0, message: TIMED_OUT_MESSAGE });
    });

    it("keeps an HTTP error's status and Retry-After when the timeout cuts off its body", async () => {
      const stalled = (): Response => {
        const res = new Response(null, { status: 429, headers: { "content-type": "application/json", "retry-after": "120" } });
        jest.spyOn(res, "json").mockReturnValue(new Promise(() => undefined));
        return res;
      };
      const { fetch } = fakeFetch(async () => stalled());
      const pending = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch, now: () => 0 }).request("/x").catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      await expect(pending).resolves.toMatchObject({ name: "ApiError", status: 429, retryAfterMs: 120_000, message: BUSY_MESSAGE });
    });

    it("counts a stuck token refresh against the timeout", async () => {
      const { fetch } = fakeFetch(async () => json(200, {}));
      const never = () => new Promise<string>(() => undefined);
      const pending = createApiClient({ origin: ORIGIN, getToken: never, fetch }).request("/x").catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      await expect(pending).resolves.toMatchObject({ status: 0, message: TIMED_OUT_MESSAGE });
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it("throws the cancel, never an ApiError, when the caller aborts", async () => {
    const { fetch } = fakeFetch(hangingFetch);
    const controller = new AbortController();
    const pending = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch })
      .request("/x", { signal: controller.signal })
      .catch((e: unknown) => e);
    await Promise.resolve();
    controller.abort();
    const error = await pending;
    expect(error).toBeInstanceOf(RequestAbortedError);
    expect(error).not.toBeInstanceOf(ApiError);
  });

  it("makes the API's same-origin paths absolute, and drops anything else", () => {
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: jest.fn() as unknown as typeof fetch });
    expect(api.assetUrl("/api/events/abc/image?v=3")).toBe(`${ORIGIN}/api/events/abc/image?v=3`);
    expect(api.assetUrl("//evil.example/x.png")).toBeUndefined();
    expect(api.assetUrl("https://evil.example/x.png")).toBeUndefined();
    expect(api.assetUrl(undefined)).toBeUndefined();
  });

  it("names the app in every request's user-agent when given one, and sends the platform's own otherwise", async () => {
    const { calls, fetch } = fakeFetch(async () => json(200, { ok: true }));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch, userAgent: "Sheltuh-app/0.1.0 (android)" });
    await api.request("/events?upcoming=1", { auth: false });
    await api.request("/events/x/view", { method: "POST", body: {}, auth: false, noContent: true }).catch(() => undefined);
    expect(headerOf(calls, 0, "user-agent")).toBe("Sheltuh-app/0.1.0 (android)");
    expect(headerOf(calls, 1, "user-agent")).toBe("Sheltuh-app/0.1.0 (android)");

    const plain = fakeFetch(async () => json(200, { ok: true }));
    await createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: plain.fetch }).request("/events", { auth: false });
    expect(headerOf(plain.calls, 0, "user-agent")).toBeUndefined();
  });

  it("tells of an HTTP error's status and body (the update screen's cue), and still throws it", async () => {
    const refusal = { error: "Update the Sheltüh app to keep using it.", code: "app_update_required" };
    const onHttpError = jest.fn();
    const refused = fakeFetch(async () => json(426, refusal));
    await expect(createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: refused.fetch, onHttpError }).request("/x")).rejects.toMatchObject({ status: 426, message: refusal.error });
    expect(onHttpError.mock.calls).toEqual([[426, refusal]]);
    const fine = fakeFetch(async () => json(200, {}));
    await createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch: fine.fetch, onHttpError }).request("/x");
    expect(onHttpError).toHaveBeenCalledTimes(1);
  });

  it("builds the app's user-agent without okhttp (which the API's view counter reads as a bot)", () => {
    expect(appUserAgent("0.1.0", "ios")).toBe("Sheltuh-app/0.1.0 (ios)");
    expect(appUserAgent("0.1.0", "android")).toBe("Sheltuh-app/0.1.0 (android)");
    expect(appUserAgent(undefined, "web")).toBe("Sheltuh-app/0 (other)");
    // Only a version's own characters: nothing odd reaches a header.
    expect(appUserAgent("1.0\r\nx: y", "ios")).toBe("Sheltuh-app/0 (ios)");
    expect(appUserAgent("0.1.0", "android")).not.toMatch(/okhttp/i);
  });

  it("resolves a beacon's 204 to undefined with noContent, and is still INCOMPLETE without it", async () => {
    const { fetch } = fakeFetch(async () => new Response(null, { status: 204 }));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    await expect(api.request<void>("/events/x/view", { method: "POST", body: {}, auth: false, noContent: true })).resolves.toBeUndefined();
    await expect(api.request("/events/x/view", { method: "POST", body: {}, auth: false })).rejects.toEqual(new ApiError(0, INCOMPLETE_MESSAGE));
  });

  it("with successStatus, any other 2xx is INCOMPLETE (not the route's own answer), and HTTP errors stay errors", async () => {
    let answer: Response = json(200, { ok: true });
    const { fetch } = fakeFetch(async () => answer);
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    const deleting = () => api.request<void>("/me", { method: "DELETE", noContent: true, successStatus: 204 });
    await expect(deleting()).rejects.toEqual(new ApiError(0, INCOMPLETE_MESSAGE));
    answer = new Response(null, { status: 202 });
    await expect(deleting()).rejects.toEqual(new ApiError(0, INCOMPLETE_MESSAGE));
    answer = new Response(null, { status: 204 });
    await expect(deleting()).resolves.toBeUndefined();
    answer = json(409, { error: "Hosts can't.", code: "host_account" });
    await expect(deleting()).rejects.toMatchObject({ status: 409, message: "Hosts can't." });
  });

  it("still throws an HTTP error with noContent", async () => {
    const { fetch } = fakeFetch(async () => json(429, { error: "Slow down." }));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    await expect(api.request("/events/x/view", { method: "POST", body: {}, auth: false, noContent: true })).rejects.toMatchObject({ status: 429, message: "Slow down." });
  });

  it("sends PUT and DELETE with the token, a PUT's JSON body, and no body or content-type when there's none", async () => {
    const { calls, fetch } = fakeFetch(async (_url, init) =>
      init.method === "DELETE" ? new Response(null, { status: 204 }) : json(200, { eventId: "e", favourited: true }),
    );
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "member-token", fetch });

    await expect(api.request("/events/e/favourite", { method: "PUT" })).resolves.toEqual({ eventId: "e", favourited: true });
    await expect(api.request("/me/thing", { method: "PUT", body: { on: true } })).resolves.toEqual({ eventId: "e", favourited: true });
    await expect(api.request<void>("/organisers/o/follow", { method: "DELETE", noContent: true })).resolves.toBeUndefined();

    expect(calls.map((call) => call.init.method)).toEqual(["PUT", "PUT", "DELETE"]);
    expect(calls[0]?.init.body).toBeUndefined();
    expect(headerOf(calls, 0, "content-type")).toBeUndefined();
    expect(calls[1]?.init.body).toBe('{"on":true}');
    expect(headerOf(calls, 1, "content-type")).toBe("application/json");
    expect(headerOf(calls, 2, "authorization")).toBe("Bearer member-token");
    expect(calls[2]?.init.body).toBeUndefined();
  });

  it("resolves a DELETE's 204 only with noContent; one whose route answers JSON is INCOMPLETE on a 204", async () => {
    const { fetch } = fakeFetch(async () => new Response(null, { status: 204 }));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    await expect(api.request<void>("/organisers/o/follow", { method: "DELETE", noContent: true })).resolves.toBeUndefined();
    await expect(api.request("/events/e/favourite", { method: "DELETE" })).rejects.toMatchObject({ status: 0, message: INCOMPLETE_MESSAGE });
  });

  it("keeps a PUT's or DELETE's HTTP errors, with a 429's Retry-After", async () => {
    const { fetch } = fakeFetch(async (_url, init) =>
      init.method === "PUT" ? json(409, { error: "You've saved 500 events." }) : json(429, { error: "Slow down." }, { "retry-after": "30" }),
    );
    const api = createApiClient({ origin: ORIGIN, getToken: async () => "t", fetch });
    await expect(api.request("/events/e/favourite", { method: "PUT" })).rejects.toMatchObject({ status: 409, message: "You've saved 500 events." });
    await expect(api.request("/organisers/o/follow", { method: "DELETE", noContent: true })).rejects.toMatchObject({ status: 429, retryAfterMs: 30_000 });
  });

  it("sends a PUT or DELETE that needs a token as a 401, without calling the API, when signed out", async () => {
    const { calls, fetch } = fakeFetch(async () => json(200, {}));
    const api = createApiClient({ origin: ORIGIN, getToken: async () => Promise.reject(new SignedOutError()), fetch });
    await expect(api.request("/events/e/favourite", { method: "PUT" })).rejects.toMatchObject({ status: 401, message: SIGNED_OUT_MESSAGE });
    await expect(api.request("/organisers/o/follow", { method: "DELETE", noContent: true })).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(0);
  });
});
