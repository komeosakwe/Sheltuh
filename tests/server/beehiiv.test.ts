import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BEEHIIV_API_ORIGIN,
  BEEHIIV_MAX_RETRY_AFTER_SECONDS,
  BEEHIIV_TIMEOUT_MS,
  createBeehiiv,
  parseRetryAfter,
  type NewsletterProviderResult,
} from "@/lib/server/beehiiv";

// lib/server/beehiiv.ts: the weekly email's provider adapter. fetch is
// always stubbed: no test reaches beehiiv.

const KEY = "bh_test_key_not_real";
const PUB = "pub_00000000-1111-4222-8333-444444444444";

function fakeFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return respond(url, init ?? {});
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const ok = () => new Response(JSON.stringify({ data: { id: "sub_x" } }), { status: 201, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createBeehiiv", () => {
  it("is null without both variables, or with a publication id that isn't pub_ and a UUID", () => {
    expect(createBeehiiv(undefined, PUB)).toBeNull();
    expect(createBeehiiv(KEY, undefined)).toBeNull();
    expect(createBeehiiv("  ", PUB)).toBeNull();
    expect(createBeehiiv(KEY, "  ")).toBeNull();
    expect(createBeehiiv(KEY, "00000000-1111-4222-8333-444444444444")).toBeNull();
    expect(createBeehiiv(KEY, "pub_123")).toBeNull();
    expect(createBeehiiv(KEY, `${PUB}/../x`)).toBeNull();
    expect(createBeehiiv(` ${KEY}\n`, ` ${PUB.toUpperCase().replace("PUB_", "pub_")} `)).not.toBeNull();
  });
});

describe("subscribe", () => {
  it("POSTs the address (lower-cased) with our options, the key in a header (trimmed), no redirects, an 8 s timeout", async () => {
    const { fetch, calls } = fakeFetch(() => ok());
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const provider = createBeehiiv(` ${KEY} `, PUB, fetch)!;
    expect(await provider.subscribe("Fan@Example.com", { source: "footer", reactivate: true, welcome: true })).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls;
    expect(url).toBe(`${BEEHIIV_API_ORIGIN}/v2/publications/${PUB}/subscriptions`);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.headers).toMatchObject({ authorization: `Bearer ${KEY}`, "content-type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({
      email: "fan@example.com",
      reactivate_existing: true,
      send_welcome_email: true,
      utm_source: "sheltuh",
      utm_medium: "footer",
      double_opt_override: "off",
    });
    expect(timeout).toHaveBeenCalledWith(BEEHIIV_TIMEOUT_MS);
    expect(BEEHIIV_TIMEOUT_MS).toBe(8_000);

    await provider.subscribe("a@example.com", { source: "settings", reactivate: false, welcome: false });
    expect(JSON.parse(String(calls[1].init.body))).toMatchObject({ reactivate_existing: false, send_welcome_email: false, utm_medium: "settings" });
  });

  it.each<[number, Record<string, string>, NewsletterProviderResult]>([
    [200, {}, { ok: true }],
    [400, {}, { ok: false, kind: "rejected", code: "invalid_request" }],
    [422, {}, { ok: false, kind: "rejected", code: "invalid_request" }],
    [401, {}, { ok: false, kind: "config", code: "provider_auth" }],
    [403, {}, { ok: false, kind: "config", code: "provider_auth" }],
    [404, {}, { ok: false, kind: "config", code: "not_found" }],
    [429, { "retry-after": "120" }, { ok: false, kind: "retry", code: "rate_limited", retryAfterSeconds: 120, unsent: true }],
    [429, {}, { ok: false, kind: "retry", code: "rate_limited", unsent: true }],
    // Capped at 7 days for a subscribe.
    [429, { "retry-after": String(30 * 24 * 3600) }, { ok: false, kind: "retry", code: "rate_limited", retryAfterSeconds: 7 * 24 * 3600, unsent: true }],
    [500, {}, { ok: false, kind: "retry", code: "server_error" }],
    [503, {}, { ok: false, kind: "retry", code: "server_error" }],
    [409, {}, { ok: false, kind: "retry", code: "unexpected_status" }],
  ])("a %i answer is %j", async (status, headers, expected) => {
    const { fetch } = fakeFetch(() => new Response(status === 200 ? "{}" : "<html>secret body</html>", { status, headers }));
    const result = await createBeehiiv(KEY, PUB, fetch)!.subscribe("a@example.com", { source: "footer", reactivate: true, welcome: true });
    expect(result).toEqual(expected);
  });

  it("a network failure or timeout is a retry with a fixed code", async () => {
    const network = fakeFetch(() => {
      throw new TypeError("fetch failed https://api.beehiiv.com/… a@example.com");
    });
    expect(await createBeehiiv(KEY, PUB, network.fetch)!.subscribe("a@example.com", { source: "footer", reactivate: true, welcome: true })).toEqual({
      ok: false,
      kind: "retry",
      code: "network",
    });
    const timedOut = fakeFetch(() => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    expect(await createBeehiiv(KEY, PUB, timedOut.fetch)!.unsubscribe("a@example.com")).toEqual({ ok: false, kind: "retry", code: "timeout" });
  });

  it("every code fits the database's last_sync_error pattern", async () => {
    for (const status of [400, 401, 404, 409, 429, 500]) {
      const { fetch } = fakeFetch(() => new Response("", { status }));
      const provider = createBeehiiv(KEY, PUB, fetch)!;
      for (const result of [
        await provider.subscribe("a@example.com", { source: "footer", reactivate: true, welcome: true }),
        await provider.unsubscribe("a@example.com"),
      ]) {
        if (!result.ok) expect(result.code).toMatch(/^[a-z_]{1,40}$/);
      }
    }
  });
});

describe("unsubscribe", () => {
  it("PUTs {unsubscribe: true} to the address's by_email URL, lower-cased and encoded", async () => {
    const { fetch, calls } = fakeFetch(() => ok());
    expect(await createBeehiiv(KEY, PUB, fetch)!.unsubscribe("A+b/c?d#e@Example.com")).toEqual({ ok: true });
    const [{ url, init }] = calls;
    expect(url).toBe(`${BEEHIIV_API_ORIGIN}/v2/publications/${PUB}/subscriptions/by_email/a%2Bb%2Fc%3Fd%23e%40example.com`);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ unsubscribe: true });
    expect(init.headers).toMatchObject({ authorization: `Bearer ${KEY}` });
  });

  it.each<[number, NewsletterProviderResult]>([
    // Not there: the worker decides from provider_subscribed whether that's done.
    [404, { ok: false, kind: "missing", code: "not_found" }],
    [400, { ok: false, kind: "retry", code: "invalid_request" }],
    [422, { ok: false, kind: "retry", code: "invalid_request" }],
    [401, { ok: false, kind: "config", code: "provider_auth" }],
    [500, { ok: false, kind: "retry", code: "server_error" }],
  ])("a %i answer is %j (never given up on)", async (status, expected) => {
    const { fetch } = fakeFetch(() => new Response("", { status }));
    expect(await createBeehiiv(KEY, PUB, fetch)!.unsubscribe("a@example.com")).toEqual(expected);
  });

  it("honours a 429's Retry-After for at most 24 hours (a subscribe: 7 days)", async () => {
    expect(BEEHIIV_MAX_RETRY_AFTER_SECONDS).toEqual({ subscribe: 604_800, unsubscribe: 86_400 });
    const answer = (retryAfter: string) => fakeFetch(() => new Response("", { status: 429, headers: { "retry-after": retryAfter } }));
    expect(await createBeehiiv(KEY, PUB, answer("600").fetch)!.unsubscribe("a@example.com")).toEqual({
      ok: false,
      kind: "retry",
      code: "rate_limited",
      retryAfterSeconds: 600,
      unsent: true,
    });
    expect(await createBeehiiv(KEY, PUB, answer(String(3 * 24 * 3600)).fetch)!.unsubscribe("a@example.com")).toMatchObject({
      retryAfterSeconds: 86_400,
    });
    expect(
      await createBeehiiv(KEY, PUB, answer(String(3 * 24 * 3600)).fetch)!.subscribe("a@example.com", { source: "footer", reactivate: false, welcome: false }),
    ).toMatchObject({ retryAfterSeconds: 3 * 24 * 3600 });
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds or an HTTP date; anything else is undefined", () => {
    const now = Date.parse("2026-12-21T00:00:00Z");
    expect(parseRetryAfter("90", now)).toBe(90);
    expect(parseRetryAfter(" 0 ", now)).toBe(0);
    expect(parseRetryAfter("Mon, 21 Dec 2026 00:02:00 GMT", now)).toBe(120);
    expect(parseRetryAfter("Sun, 20 Dec 2026 00:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter("-5", now)).toBeUndefined();
  });
});

describe("privacy", () => {
  it("logs nothing at all, whatever the answer", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    for (const status of [200, 400, 401, 404, 429, 500]) {
      const { fetch } = fakeFetch(() => new Response("body", { status }));
      const provider = createBeehiiv(KEY, PUB, fetch)!;
      await provider.subscribe("a@example.com", { source: "footer", reactivate: true, welcome: true });
      await provider.unsubscribe("a@example.com");
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
