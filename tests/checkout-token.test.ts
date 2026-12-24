import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHECKOUT_TOKEN_WAIT_MS, checkoutToken } from "@/lib/checkout-token";

// Live mode: the client only calls the API when Supabase is configured.
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: true }));

const { createCheckoutSession } = await import("@/lib/api/orders");
const { createSeatedCheckout } = await import("@/lib/api/seating");

// A signed-in buyer's token goes with every web checkout, and never holds one up.

let fetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  fetch = vi.fn(async () => new Response(JSON.stringify({ url: "https://checkout.example/x" }), { status: 201, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lines = [{ ticketTypeId: "ga", quantity: 1 }];
const checkouts = {
  "general admission": (getToken: () => Promise<string>) =>
    createCheckoutSession("evt-1", lines, "mia@example.com", undefined, getToken),
  seated: (getToken: () => Promise<string>) =>
    createSeatedCheckout("evt-1", { seats: { mapVersion: 1, seatIds: ["A1"] }, buyerEmail: "mia@example.com" }, getToken),
};
const sentToken = () => new Headers(fetch.mock.calls[0][1].headers).get("authorization");

it.each(Object.entries(checkouts))("%s: sends the token, and goes without one that fails", async (_name, checkout) => {
  await checkout(checkoutToken(async () => "tok", false));
  expect(sentToken()).toBe("Bearer tok");
  expect(vi.getTimerCount()).toBe(0);
  fetch.mockClear();
  await expect(checkout(checkoutToken(() => Promise.reject(new Error("expired")), false))).resolves.toBeDefined();
  expect(sentToken()).toBeNull();
});

it.each([
  ["paid", false, CHECKOUT_TOKEN_WAIT_MS.paid],
  ["free", true, CHECKOUT_TOKEN_WAIT_MS.free],
] as const)("a %s checkout goes without a token that never comes", async (_name, free, wait) => {
  for (const checkout of Object.values(checkouts)) {
    fetch.mockClear();
    const result = checkout(checkoutToken(() => new Promise(() => {}), free));
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBeDefined();
    expect(sentToken()).toBeNull();
  }
});
