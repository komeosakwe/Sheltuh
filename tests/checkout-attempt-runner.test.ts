import { afterEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_KEY_TTL_MS, canonicalBasket, createCheckoutAttempts, type CheckoutApiFailure } from "@/lib/checkout-attempt-runner";

/**
 * The attempts' rules with their dependencies injected (the web's set is covered through createCheckoutSession in
 * tests/api-orders.test.ts; the app's in mobile/__tests__/checkout-api.test.ts).
 */
class FakeApiError extends Error implements CheckoutApiFailure {
  constructor(
    public status: number,
    public body?: Record<string, unknown>,
  ) {
    super(`status ${status}`);
  }
}

function attemptsWithKeys() {
  let n = 0;
  return createCheckoutAttempts({
    randomUUID: () => `key-${++n}`,
    apiFailureOf: (err) => (err instanceof FakeApiError ? { status: err.status, body: err.body } : null),
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createCheckoutAttempts", () => {
  it("takes its keys from the uuid it's given, one per scope and basket", async () => {
    const attempts = attemptsWithKeys();
    const keys: string[] = [];
    const send = async (key: string) => {
      keys.push(key);
      throw new FakeApiError(500);
    };
    await expect(attempts.run("evt-1", { a: 1, b: 2 }, send)).rejects.toThrow();
    // The same basket with its keys in another order is the same attempt.
    await expect(attempts.run("evt-1", { b: 2, a: 1 }, send)).rejects.toThrow();
    await expect(attempts.run("evt-2", { a: 1, b: 2 }, send)).rejects.toThrow();
    expect(keys).toEqual(["key-1", "key-1", "key-2"]);
    expect(canonicalBasket({ b: 2, a: [1, { d: undefined, c: 3 }] })).toBe('{"a":[1,{"c":3}],"b":2}');
  });

  it.each([0, 503])("sends once after a lost answer (%i) when the caller turns the resend off, and keeps the key", async (status) => {
    vi.useFakeTimers();
    const attempts = attemptsWithKeys();
    const send = vi.fn(async () => {
      throw new FakeApiError(status);
    });
    const failed = expect(attempts.run("evt-1", {}, send, { resendLost: false })).rejects.toMatchObject({ status });
    await vi.advanceTimersByTimeAsync(60_000);
    await failed;
    expect(send).toHaveBeenCalledTimes(1);
    expect(attempts.currentKey("evt-1")).toBe("key-1");
  });

  it("reads failures only through its error reader: anything else is never retried and keeps the key", async () => {
    vi.useFakeTimers();
    const attempts = attemptsWithKeys();
    const send = vi.fn(async () => {
      throw new Error("offline, but not an API error");
    });
    await expect(attempts.run("evt-1", {}, send)).rejects.toThrow("offline");
    expect(send).toHaveBeenCalledTimes(1);
    expect(attempts.currentKey("evt-1")).toBe("key-1");
    expect(attempts.errorCode(new Error("x"))).toBeUndefined();
    expect(attempts.errorCode(new FakeApiError(409, { code: "checkout_expired" }))).toBe("checkout_expired");

    // An API answer of no connection (status 0) is retried once, after a second.
    const lost = vi.fn().mockRejectedValueOnce(new FakeApiError(0)).mockResolvedValueOnce("ok");
    const result = attempts.run("evt-2", {}, lost);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toBe("ok");
    expect(lost).toHaveBeenCalledTimes(2);
  });

  it("starts a new attempt for the same basket once the key is older than the pay window", async () => {
    vi.useFakeTimers();
    const attempts = attemptsWithKeys();
    const send = async () => {
      throw new FakeApiError(503);
    };
    const first = attempts.run("evt-1", {}, send).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1000);
    await first;
    expect(attempts.currentKey("evt-1")).toBe("key-1");
    vi.setSystemTime(Date.now() + CHECKOUT_KEY_TTL_MS + 1);
    const second = attempts.run("evt-1", {}, send).catch(() => undefined);
    expect(attempts.currentKey("evt-1")).toBe("key-2");
    await vi.advanceTimersByTimeAsync(1000);
    await second;
    attempts.reset();
    expect(attempts.currentKey("evt-1")).toBeUndefined();
  });
});
