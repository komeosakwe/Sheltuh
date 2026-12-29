import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clientKey } from "@/lib/server/client-key";
import {
  CLIENT_LIMITS_UNAVAILABLE,
  forgetRateLimitSecretReport,
  type KeyedLimit,
  overRequiredClientLimits,
  RATE_LIMIT_SECRET_NOTICE,
  rateLimitSecret,
  rateLimitSecretOf,
  requiredClientKey,
  takeClientLimit,
  takeRequiredClientLimit,
} from "@/lib/server/client-limits";
import type { Deps } from "@/lib/server/deps";
import { getHealth, HEALTH_RATE_LIMIT } from "@/lib/server/handlers/health";
import { HttpError } from "@/lib/server/http";
import { runHandler } from "@/lib/server/route";
import { SITE_URL, TestApi, WEBHOOK_SECRET } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

/**
 * The secret the anonymous rate limits' keys are salted with
 * (lib/server/client-limits.ts rateLimitSecretOf): RATE_LIMIT_SECRET when
 * set, else STRIPE_WEBHOOK_SECRET; with neither, requests are let through
 * (refused by the routes that need their limits: requiredClientKey) and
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
  it("lets a limit that fails open through, counts nothing, logs each skip and reports once per process", async () => {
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
      RATE_LIMIT_SECRET_NOTICE,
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

describe("limits that fail closed (requiredClientKey)", () => {
  const LIMIT: KeyedLimit = { bucket: "test_required", hits: 2, window: "1 minute" };
  const req = (headers: Record<string, string> = { "x-forwarded-for": IP }) => new Request(`${SITE_URL}/api/test`, { headers });

  /** The 503 a refusal throws, as its parts. */
  function refusal(run: () => unknown) {
    try {
      run();
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      return { status: err.statusCode, message: err.message, details: err.details, headers: err.headers };
    }
    throw new Error("expected a refusal");
  }
  const REFUSED = {
    status: 503,
    message: CLIENT_LIMITS_UNAVAILABLE,
    details: { code: "client_limits_unavailable" },
    headers: { "retry-after": "60" },
  };

  it("with the secret and a client IP: the same key, and the same counter, as a limit that fails open", async () => {
    expect(requiredClientKey(req(), WEBHOOK_SECRET, "A test")).toBe(clientKey(IP, WEBHOOK_SECRET));
    expect(await takeRequiredClientLimit(req(), api.deps, WEBHOOK_SECRET, LIMIT, "A test")).toBe(true);
    expect(await takeClientLimit(req(), api.deps, WEBHOOK_SECRET, LIMIT, "A test")).toBe(true);
    expect(await takeRequiredClientLimit(req(), api.deps, WEBHOOK_SECRET, LIMIT, "A test")).toBe(false);
    // One counter between them (a refused hit is counted too, as take_client_rate_limit always does).
    expect(await counters()).toEqual([{ client_key: clientKey(IP, WEBHOOK_SECRET), bucket: LIMIT.bucket, hits: 3 }]);
  });

  it("without the secret: refused (503), logged without request details, reported once", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = withoutSecrets();
    expect(refusal(() => requiredClientKey(req(), rateLimitSecretOf(deps), "A test request"))).toEqual(REFUSED);
    await expect(overRequiredClientLimits(req(), deps, [LIMIT], "A test request")).rejects.toMatchObject({
      statusCode: 503,
      message: CLIENT_LIMITS_UNAVAILABLE,
    });
    await expect(takeRequiredClientLimit(req(), deps, undefined, LIMIT, "A test request")).rejects.toBeInstanceOf(HttpError);
    expect(await counters()).toEqual([]);
    expect(error).toHaveBeenCalledWith("RATE_LIMIT_SECRET isn't set (nor STRIPE_WEBHOOK_SECRET): a test request was refused.");
    expect(JSON.stringify(error.mock.calls)).not.toContain(IP);
    expect(monitoring.reportOpsNotice).toHaveBeenCalledTimes(1);
  });

  it("without a usable client IP: refused (503), logged without request details", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const headers of [{}, { "x-forwarded-for": "" }, { "x-forwarded-for": "unknown" }] as Record<string, string>[]) {
      expect(refusal(() => requiredClientKey(req(headers), WEBHOOK_SECRET, "A test request"))).toEqual(REFUSED);
    }
    await expect(overRequiredClientLimits(req({}), api.deps, [LIMIT], "A test request")).rejects.toMatchObject({ statusCode: 503 });
    expect(await counters()).toEqual([]);
    expect(warn).toHaveBeenCalledWith("A test request without a client IP header: refused, as its per-client limit can't be applied.");
    expect(monitoring.reportOpsNotice).not.toHaveBeenCalled();
  });

  it("overRequiredClientLimits: the first limit used up, else null; a hit on each up to the one refused", async () => {
    const other: KeyedLimit = { bucket: "test_required:day", hits: 3, window: "1 day" };
    expect(await overRequiredClientLimits(req(), api.deps, [LIMIT, other], "A test")).toBeNull();
    expect(await overRequiredClientLimits(req(), api.deps, [LIMIT, other], "A test")).toBeNull();
    expect(await overRequiredClientLimits(req(), api.deps, [LIMIT, other], "A test")).toEqual(LIMIT);
    expect((await counters()).map((c) => [c.bucket, c.hits]).sort()).toEqual([
      [LIMIT.bucket, 3],
      [other.bucket, 2],
    ]);
  });
});
