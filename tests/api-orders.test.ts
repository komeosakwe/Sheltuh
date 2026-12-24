import { afterEach, describe, expect, it, vi } from "vitest";

// Live mode: the client only calls the API when Supabase is configured.
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: true }));

const { changeOrderEmail, confirmFreeOrder, createCheckoutSession, getOrderBySession, getOrderPayment } = await import("@/lib/api/orders");
const { createSeatedCheckout } = await import("@/lib/api/seating");
const { checkoutErrorCode, currentCheckoutKey, resetCheckoutAttempt } = await import("@/lib/api/checkout-attempt");

function stubFetch(body: unknown, status = 200) {
  const fetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createCheckoutSession", () => {
  it("sends the tracking code only when there is one", async () => {
    const fetch = stubFetch({ url: "https://checkout.example/x" }, 201);
    await createCheckoutSession("evt-1", [{ ticketTypeId: "ga", quantity: 1 }], undefined, "abcd2345");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      lineItems: [{ ticketTypeId: "ga", quantity: 1 }],
      trackingCode: "abcd2345",
    });

    await createCheckoutSession("evt-1", [{ ticketTypeId: "ga", quantity: 1 }], "fan@example.com");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      lineItems: [{ ticketTypeId: "ga", quantity: 1 }],
      buyerEmail: "fan@example.com",
    });
  });
});

describe("createCheckoutSession and createSeatedCheckout (buyer name)", () => {
  const lines = [{ ticketTypeId: "ga", quantity: 1 }];

  it("send buyerName only when there is one", async () => {
    const fetch = stubFetch({ url: "https://checkout.example/x" }, 201);
    await createCheckoutSession("evt-name", lines, "fan@example.com", undefined, undefined, undefined, "Alex Doe");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ lineItems: lines, buyerEmail: "fan@example.com", buyerName: "Alex Doe" });
    await createCheckoutSession("evt-name", lines, "fan@example.com");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty("buyerName");
    await createSeatedCheckout("evt-name-seated", { seats: { mapVersion: 1, seatIds: ["A1"] }, buyerName: "Alex Doe" });
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ seats: { mapVersion: 1, seatIds: ["A1"] }, buyerName: "Alex Doe" });
  });

  it("a changed name is a new attempt (a new Idempotency-Key)", async () => {
    resetCheckoutAttempt();
    const fetch = stubFetch({ url: "https://checkout.example/x" }, 400);
    const key = (i: number) => (fetch.mock.calls[i][1].headers as Record<string, string>)["idempotency-key"];
    await createCheckoutSession("evt-name-key", lines, undefined, undefined, undefined, undefined, "Alex").catch(() => {});
    await createCheckoutSession("evt-name-key", lines, undefined, undefined, undefined, undefined, "Alex").catch(() => {});
    await createCheckoutSession("evt-name-key", lines, undefined, undefined, undefined, undefined, "Alexa").catch(() => {});
    expect(key(0)).toBeTruthy();
    expect(key(2)).not.toBe(key(0));
  });
});

describe("createCheckoutSession and createSeatedCheckout (Support Sheltüh)", () => {
  it("send supportCents only when above 0, and a changed amount is a new attempt (a new key)", async () => {
    const fetch = stubFetch({ url: "/checkout/pay?order=o", orderId: "o" }, 201);
    const lines = [{ ticketTypeId: "ga", quantity: 1 }];
    await createCheckoutSession("evt-support", lines, undefined, undefined, undefined, 500);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ lineItems: lines, supportCents: 500 });
    await createCheckoutSession("evt-support", lines, undefined, undefined, undefined, 0);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ lineItems: lines });
    await createCheckoutSession("evt-support", lines, undefined, undefined, undefined, 1000);
    const keys = fetch.mock.calls.map((call) => call[1].headers["idempotency-key"]);
    expect(new Set(keys).size).toBe(3);

    await createSeatedCheckout("evt-support-seated", { seats: { mapVersion: 1, seatIds: ["A1"] }, supportCents: 200 });
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ seats: { mapVersion: 1, seatIds: ["A1"] }, supportCents: 200 });
    await createSeatedCheckout("evt-support-seated", { seats: { mapVersion: 1, seatIds: ["A1"] }, supportCents: 0 });
    expect(JSON.parse(fetch.mock.calls[4][1].body)).toEqual({ seats: { mapVersion: 1, seatIds: ["A1"] } });
  });
});

describe("createCheckoutSession (promo code)", () => {
  it("sends promoCode only when there is one, and a changed code is a new attempt (a new key)", async () => {
    const fetch = stubFetch({ url: "/checkout/pay?order=o", orderId: "o" }, 201);
    const lines = [{ ticketTypeId: "ga", quantity: 1 }];
    const send = (code?: string) =>
      createCheckoutSession("evt-promo", lines, undefined, undefined, undefined, undefined, undefined, code);
    await send();
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ lineItems: lines });
    await send("EARLY20");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ lineItems: lines, promoCode: "EARLY20" });
    await send("MATES5");
    expect(new Set(fetch.mock.calls.map((call) => call[1].headers["idempotency-key"])).size).toBe(3);
    // In the body only: an address is logged.
    expect(fetch.mock.calls.some((call) => String(call[0]).includes("EARLY20"))).toBe(false);
  });
});

describe("createCheckoutSession (free orders)", () => {
  it("sends the account's token when given one, and goes the guest way when there's none to be had", async () => {
    const fetch = stubFetch({ status: "confirmation_sent", expiresInHours: 24 }, 202);
    const result = await createCheckoutSession("evt-1", [{ ticketTypeId: "f", quantity: 1 }], "a@example.com", undefined, async () => "tok");
    expect(result).toEqual({ status: "confirmation_sent", expiresInHours: 24 });
    expect(fetch.mock.calls[0][1].headers.authorization).toBe("Bearer tok");

    await createCheckoutSession("evt-1", [{ ticketTypeId: "f", quantity: 1 }], "a@example.com", undefined, async () => {
      throw new Error("session expired");
    });
    expect(fetch.mock.calls[1][1].headers.authorization).toBeUndefined();
  });
});

describe("confirmFreeOrder", () => {
  it("posts the token", async () => {
    const fetch = stubFetch({ url: "/checkout/success?session_id=x" });
    expect(await confirmFreeOrder("tok")).toEqual({ url: "/checkout/success?session_id=x" });
    expect(fetch.mock.calls[0][0]).toBe("/api/orders/confirm");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ token: "tok" });
  });
});

describe("getOrderBySession", () => {
  it("encodes the id into the path", async () => {
    const fetch = stubFetch({ status: "pending" });
    expect(await getOrderBySession("ord_a/b")).toEqual({ status: "pending" });
    expect(fetch.mock.calls[0][0]).toBe("/api/orders/by-session/ord_a%2Fb");
    // No token: no header at all.
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty("x-order-access");
  });

  it("sends the order access token as the x-order-access header, never in the URL", async () => {
    const token = "c".repeat(64);
    const fetch = stubFetch({ status: "pending" });
    await getOrderBySession("ord_1", token);
    expect(fetch.mock.calls[0][0]).toBe("/api/orders/by-session/ord_1");
    expect(fetch.mock.calls[0][1].headers["x-order-access"]).toBe(token);
    expect(fetch.mock.calls[0][1].referrerPolicy).toBe("strict-origin");
  });
});

describe("changeOrderEmail", () => {
  const token = "d".repeat(64);

  it("POSTs {email} with the token in the header (never the URL or the body), and the account's bearer when given", async () => {
    const fetch = stubFetch({ result: "changed", order: { status: "paid" } });
    await changeOrderEmail("ord_1", "mia@gmail.com", token, async () => "jwt");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/orders/by-session/ord_1/email");
    expect(url).not.toContain(token);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ email: "mia@gmail.com" });
    expect(init.body).not.toContain(token);
    expect(init.headers["x-order-access"]).toBe(token);
    expect(init.headers.authorization).toBe("Bearer jwt");
  });

  it("goes without the bearer when there's no token to be had", async () => {
    const fetch = stubFetch({ result: "unchanged", order: { status: "paid" } });
    await changeOrderEmail("ord_1", "mia@gmail.com", token, async () => {
      throw new Error("signed out");
    });
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty("authorization");
    expect(fetch.mock.calls[0][1].headers["x-order-access"]).toBe(token);
  });

  it("a refused address is an ApiError with the suggestion in its body", async () => {
    stubFetch(
      { error: "That email address looks mistyped.", fieldErrors: { email: "That email address looks mistyped." }, code: "email_typo", suggestion: "mia@gmail.com" },
      400,
    );
    const err = await changeOrderEmail("ord_1", "mia@gmial.com", token).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 400, fieldErrors: { email: "That email address looks mistyped." } });
    expect((err as { body: Record<string, unknown> }).body.suggestion).toBe("mia@gmail.com");
  });
});

describe("getOrderPayment", () => {
  it("GETs the payment view, the id encoded into the path", async () => {
    const fetch = stubFetch({ status: "done" });
    expect(await getOrderPayment("ord_a/b")).toEqual({ status: "done" });
    expect(fetch.mock.calls[0][0]).toBe("/api/orders/by-session/ord_a%2Fb/payment");
    expect(fetch.mock.calls[0][1].method ?? "GET").toBe("GET");
  });
});

// The Idempotency-Key (lib/api/checkout-attempt.ts; docs/architecture.md, "Checkout idempotency").
describe("checkout attempts", () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const GA = [{ ticketTypeId: "ga", quantity: 2 }];

  /** A fetch answering each call in turn (a status and body, or an Error for a network failure). */
  function fetchSequence(...answers: ([number, unknown] | Error)[]) {
    const fetch = vi.fn(async () => {
      const answer = answers.shift() ?? [201, { url: "https://checkout.example/x", orderId: "ord_x" }];
      if (answer instanceof Error) throw answer;
      return new Response(JSON.stringify(answer[1]), { status: answer[0], headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }
  const keyOf = (fetch: ReturnType<typeof fetchSequence>, call: number) =>
    (fetch.mock.calls[call] as unknown as [string, { headers: Record<string, string> }])[1].headers["idempotency-key"];

  afterEach(() => {
    resetCheckoutAttempt();
    vi.useRealTimers();
  });

  it("sends a UUID key, keeps it after a server error, and starts a new one after success or a changed basket", async () => {
    const fetch = fetchSequence([500, { error: "Something went wrong." }], [201, { url: "u", orderId: "o" }], [201, { url: "u2" }], [201, {}]);
    await expect(createCheckoutSession("evt-1", GA, "fan@example.com")).rejects.toMatchObject({ status: 500 });
    const first = keyOf(fetch, 0);
    expect(first).toMatch(UUID);
    expect(currentCheckoutKey("evt-1")).toBe(first);

    // Pressed again: the same key (the server replays or retries the same attempt).
    expect(await createCheckoutSession("evt-1", GA, "fan@example.com")).toEqual({ url: "u", orderId: "o" });
    expect(keyOf(fetch, 1)).toBe(first);
    // Body as before; the key is only a header.
    expect(JSON.parse((fetch.mock.calls[1] as unknown as [string, { body: string }])[1].body)).toEqual({
      lineItems: GA,
      buyerEmail: "fan@example.com",
    });
    expect(currentCheckoutKey("evt-1")).toBeUndefined();

    // After success, a new attempt.
    await createCheckoutSession("evt-1", GA, "fan@example.com");
    expect(keyOf(fetch, 2)).toMatch(UUID);
    expect(keyOf(fetch, 2)).not.toBe(first);
    // A different basket, a different key.
    await createCheckoutSession("evt-1", [{ ticketTypeId: "ga", quantity: 3 }], "fan@example.com");
    expect(keyOf(fetch, 3)).not.toBe(keyOf(fetch, 2));
  });

  it("a double click shares one request", async () => {
    const fetch = fetchSequence([201, { url: "u", orderId: "o" }]);
    const [a, b] = await Promise.all([createCheckoutSession("evt-1", GA), createCheckoutSession("evt-1", GA)]);
    expect(a).toEqual({ url: "u", orderId: "o" });
    expect(b).toBe(a);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("a changed basket while one is in flight is its own attempt", async () => {
    const fetch = fetchSequence([201, { url: "u1" }], [201, { url: "u2" }]);
    const [a, b] = await Promise.all([
      createCheckoutSession("evt-1", GA),
      createCheckoutSession("evt-1", [{ ticketTypeId: "vip", quantity: 1 }]),
    ]);
    expect([a, b]).toEqual([{ url: "u1" }, { url: "u2" }]);
    expect(keyOf(fetch, 0)).not.toBe(keyOf(fetch, 1));
  });

  it("retries a network failure once and an in-progress 409 after its Retry-After, all with the same key", async () => {
    vi.useFakeTimers();
    const fetch = fetchSequence(
      new TypeError("Failed to fetch"),
      [409, { error: "still being set up", code: "checkout_in_progress", retryAfterSeconds: 2 }],
      [200, { url: "u", orderId: "o" }],
    );
    const result = createCheckoutSession("evt-1", GA);
    await vi.advanceTimersByTimeAsync(1000); // the network retry
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetch).toHaveBeenCalledTimes(2); // still waiting out Retry-After
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ url: "u", orderId: "o" });
    expect(new Set([0, 1, 2].map((i) => keyOf(fetch, i))).size).toBe(1);
  });

  const busy = (retryAfterSeconds: number): [number, unknown] => [
    409,
    { error: "still being set up", code: "checkout_in_progress", retryAfterSeconds },
  ];

  it("waits out the server's worst case (a slow Stripe call and its retry, about 30 seconds) with the same key", async () => {
    vi.useFakeTimers();
    // 15 answers of "in progress, retry in 2 seconds": 30 seconds of waiting, then the first request's answer.
    const fetch = fetchSequence(...Array.from({ length: 15 }, () => busy(2)), [200, { url: "u", orderId: "o" }]);
    const result = createCheckoutSession("evt-1", GA);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toEqual({ url: "u", orderId: "o" });
    expect(fetch).toHaveBeenCalledTimes(16);
    expect(new Set(Array.from({ length: 16 }, (_, i) => keyOf(fetch, i))).size).toBe(1);
  });

  it("gives up on an in-progress 409 after 35 seconds of waiting, keeping the key for the next press", async () => {
    vi.useFakeTimers();
    const fetch = fetchSequence(...Array.from({ length: 19 }, () => busy(2)), [200, { url: "u" }]);
    const result = createCheckoutSession("evt-1", GA).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(34_999);
    expect(fetch).toHaveBeenCalledTimes(18); // 17 waits of 2 seconds, then a last one cut to the second left
    await vi.advanceTimersByTimeAsync(1);
    const err = await result;
    expect(checkoutErrorCode(err)).toBe("checkout_in_progress");
    expect(fetch).toHaveBeenCalledTimes(19);
    expect(currentCheckoutKey("evt-1")).toBe(keyOf(fetch, 0));
    expect(await createCheckoutSession("evt-1", GA)).toEqual({ url: "u" });
    expect(keyOf(fetch, 19)).toBe(keyOf(fetch, 0));
  });

  it("gives up after 20 in-progress retries even with short waits", async () => {
    vi.useFakeTimers();
    const fetch = fetchSequence(...Array.from({ length: 21 }, () => busy(1)));
    const result = createCheckoutSession("evt-1", GA).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(checkoutErrorCode(await result)).toBe("checkout_in_progress");
    expect(fetch).toHaveBeenCalledTimes(21);
  });

  it("drops the key after a refusal (any other 4xx), so the next press is a new attempt", async () => {
    const fetch = fetchSequence(
      [409, { error: "This checkout has ended. Start a new checkout.", code: "checkout_expired" }],
      [429, { error: "busy", code: "client_rate_limited" }],
      [201, { url: "u" }],
    );
    const expired = await createCheckoutSession("evt-1", GA).catch((err: unknown) => err);
    expect(checkoutErrorCode(expired)).toBe("checkout_expired");
    const limited = await createCheckoutSession("evt-1", GA).catch((err: unknown) => err);
    expect(checkoutErrorCode(limited)).toBe("client_rate_limited");
    await createCheckoutSession("evt-1", GA);
    expect(new Set([0, 1, 2].map((i) => keyOf(fetch, i))).size).toBe(3);
  });

  it("seated checkouts send a key too, with the body unchanged", async () => {
    const fetch = fetchSequence([201, { url: "u", holdExpiresAt: "2026-10-22T10:00:00.000Z", orderId: "o" }]);
    await createSeatedCheckout("evt-2", { seats: { mapVersion: 3, seatIds: ["A1"] }, buyerEmail: "fan@example.com" });
    expect(keyOf(fetch, 0)).toMatch(UUID);
    expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({
      seats: { mapVersion: 3, seatIds: ["A1"] },
      buyerEmail: "fan@example.com",
    });
  });
});
