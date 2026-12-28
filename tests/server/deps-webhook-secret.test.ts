import { afterEach, expect, it, vi } from "vitest";

// The connected accounts' signing secret as pasted into Vercel: a stray space
// or line break around it must not turn every one of their events away.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  [" whsec_connect\n", "whsec_connect"],
  ["whsec_connect", "whsec_connect"],
  ["  ", undefined],
  ["", undefined],
])("STRIPE_CONNECT_WEBHOOK_SECRET %j is read as %j", async (value, expected) => {
  vi.stubEnv("DATABASE_URL", "postgres://localhost:1/none");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "placeholder");
  vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", value);
  const { getDeps } = await import("@/lib/server/deps");
  expect(getDeps().stripeConnectWebhookSecret()).toBe(expected);
});

// The rate limits' own secret: optional, trimmed the same way; unset or blank falls back (lib/server/client-limits.ts).
it.each([
  [" a-long-random-value\n", "a-long-random-value"],
  ["a-long-random-value", "a-long-random-value"],
  ["  ", undefined],
  ["", undefined],
])("RATE_LIMIT_SECRET %j is read as %j", async (value, expected) => {
  vi.stubEnv("DATABASE_URL", "postgres://localhost:1/none");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "placeholder");
  vi.stubEnv("RATE_LIMIT_SECRET", value);
  const { getDeps } = await import("@/lib/server/deps");
  expect(getDeps().rateLimitSecret()).toBe(expected);
});
