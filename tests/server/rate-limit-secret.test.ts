import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clientKey } from "@/lib/server/client-key";
import { forgetRateLimitSecretReport, rateLimitSecret, rateLimitSecretOf } from "@/lib/server/client-limits";
import type { Deps } from "@/lib/server/deps";
import { getHealth, HEALTH_RATE_LIMIT } from "@/lib/server/handlers/health";
import { runHandler } from "@/lib/server/route";
import { SITE_URL, TestApi, WEBHOOK_SECRET } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

/**
 * The secret the anonymous rate limits' keys are salted with
 * (lib/server/client-limits.ts rateLimitSecretOf): RATE_LIMIT_SECRET when
 * set, else STRIPE_WEBHOOK_SECRET; with neither, requests are let through and
 * error tracking is told once per process.
 */
const monitoring = vi.hoisted(() => ({ reportOpsNotice: vi.fn(async () => {}) }));

vi.mock("@/lib/server/monitoring", async (original) => ({
  ...(await original<typeof import("@/lib/server/monitoring")>()),
  reportOpsNotice: monitoring.reportOpsNotice,
}));

const IP = "198.51.100.77";
const OWN_SECRET = "rate-limit-test-secret";

let api: TestApi;
let reset: () => Promise<void>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  forgetRateLimitSecretReport();
  monitoring.reportOpsNotice.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const counters = () =>
  api.db.query<{ client_key: string; bucket: string; hits: number }>(
    `select client_key, bucket, hits from private.client_rate_limits order by client_key`,
  );

/** Deps with neither secret set, as a deployment missing both variables. */
function withoutSecrets(): Deps {
  return {
    ...api.deps,
    rateLimitSecret: () => undefined,
    stripeWebhookSecret: () => {
      throw new Error("Missing required environment variable: STRIPE_WEBHOOK_SECRET");
    },
  };
}

const health = (deps: Deps) =>
  runHandler(getHealth, new Request(`${SITE_URL}/api/health`, { headers: { "x-forwarded-for": IP } }), {}, deps);

describe("which secret the keys are salted with", () => {
  it("RATE_LIMIT_SECRET unset: the webhook secret, as before the variable existed", async () => {
    expect(rateLimitSecretOf(api.deps)).toBe(WEBHOOK_SECRET);
    expect((await health(api.deps)).status).toBe(200);
    expect(await counters()).toEqual([{ client_key: clientKey(IP, WEBHOOK_SECRET), bucket: HEALTH_RATE_LIMIT.bucket, hits: 1 }]);
    expect(monitoring.reportOpsNotice).not.toHaveBeenCalled();
  });

  it("RATE_LIMIT_SECRET set: that one, whatever the webhook secret is", async () => {
    api.rateLimitSecret = OWN_SECRET;
    expect(rateLimitSecretOf(api.deps)).toBe(OWN_SECRET);
    expect((await health(api.deps)).status).toBe(200);
    const rows = await counters();
    expect(rows).toEqual([{ client_key: clientKey(IP, OWN_SECRET), bucket: HEALTH_RATE_LIMIT.bucket, hits: 1 }]);
    expect(rows[0].client_key).not.toBe(clientKey(IP, WEBHOOK_SECRET));
    expect(monitoring.reportOpsNotice).not.toHaveBeenCalled();
  });

  it("RATE_LIMIT_SECRET set and the webhook secret missing: the limits still apply", async () => {
    const deps = { ...withoutSecrets(), rateLimitSecret: () => OWN_SECRET };
    for (let i = 0; i < HEALTH_RATE_LIMIT.hits; i++) expect((await health(deps)).status).toBe(200);
    expect((await health(deps)).status).toBe(429);
    expect(monitoring.reportOpsNotice).not.toHaveBeenCalled();
  });

  it("the limit is the same limit under either secret", async () => {
    for (let i = 0; i < HEALTH_RATE_LIMIT.hits; i++) expect((await health(api.deps)).status).toBe(200);
    expect((await health(api.deps)).status).toBe(429);
    // Setting the variable starts the client's counters afresh, nothing more.
    api.rateLimitSecret = OWN_SECRET;
    expect((await health(api.deps)).status).toBe(200);
  });
});

describe("neither secret set", () => {
  it("lets every request through, counts nothing, logs each skip and reports once per process", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = withoutSecrets();
    for (let i = 0; i < HEALTH_RATE_LIMIT.hits + 5; i++) expect((await health(deps)).status).toBe(200);
    expect(await counters()).toEqual([]);

    expect(error).toHaveBeenCalledTimes(HEALTH_RATE_LIMIT.hits + 5);
    expect(error).toHaveBeenCalledWith(
      "RATE_LIMIT_SECRET isn't set (nor STRIPE_WEBHOOK_SECRET): the health check's rate limit was skipped.",
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain(IP);

    expect(monitoring.reportOpsNotice).toHaveBeenCalledTimes(1);
    expect(monitoring.reportOpsNotice).toHaveBeenCalledWith(
      "rate-limit-secret-missing",
      "Rate limits are off: RATE_LIMIT_SECRET isn't set",
      deps.defer,
    );
  });

  it("the silent form reports too, and still only once between them", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = withoutSecrets();
    expect(rateLimitSecretOf(deps)).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    expect(rateLimitSecret(deps, "a limit was skipped")).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(monitoring.reportOpsNotice).toHaveBeenCalledTimes(1);
  });

  it("an empty webhook secret counts as none", () => {
    const deps = { ...withoutSecrets(), stripeWebhookSecret: () => "" };
    expect(rateLimitSecretOf(deps)).toBeUndefined();
    expect(monitoring.reportOpsNotice).toHaveBeenCalledTimes(1);
  });
});
