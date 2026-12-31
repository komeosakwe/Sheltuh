import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Deps } from "@/lib/server/deps";
import { HttpError } from "@/lib/server/http";
import { CRON_MONITORS, reportEmailQueueOverdue, withCronMonitor } from "@/lib/server/monitoring";
import { raiseOpsNotice } from "@/lib/server/ops-notice";
import { isReportedHttpError, runHandler, type Handler } from "@/lib/server/route";

/**
 * Error tracking from the API (lib/server/monitoring.ts, lib/server/route.ts):
 * Sentry's SDK replaced by spies, "started" or not per test.
 */
const sentry = vi.hoisted(() => {
  const scope = { setTag: vi.fn(), setContext: vi.fn(), setLevel: vi.fn(), setFingerprint: vi.fn(), setExtras: vi.fn() };
  return {
    started: false,
    scope,
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    flush: vi.fn(async () => true),
    withMonitor: vi.fn(<T>(_slug: string, callback: () => T) => callback()),
    isInitialized: vi.fn(() => true),
  };
});

vi.mock("@sentry/nextjs", () => ({
  isInitialized: () => sentry.isInitialized() && sentry.started,
  withScope: (callback: (scope: typeof sentry.scope) => void) => callback(sentry.scope),
  captureException: sentry.captureException,
  captureMessage: sentry.captureMessage,
  flush: sentry.flush,
  withMonitor: sentry.withMonitor,
}));

let deferred: (() => Promise<void>)[];
let deps: Deps;

beforeEach(() => {
  vi.stubEnv("SENTRY_DSN", "https://key@o1.ingest.sentry.io/2");
  sentry.started = true;
  deferred = [];
  deps = { defer: (task: () => Promise<void>) => deferred.push(task) } as unknown as Deps;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const request = () =>
  new Request("https://sheltuh.test/api/orders/ord_7c1f2e0a?session_id=ord_7c1f2e0a&email=fan@example.com", {
    method: "POST",
    headers: { authorization: "Bearer secret-token", cookie: "sb=secret" },
    body: JSON.stringify({ email: "fan@example.com" }),
  });

function throwing(err: unknown): Handler {
  return async () => {
    throw err;
  };
}

describe("route error capture (runHandler)", () => {
  it("reports an unexpected error (the 500) with the method, path and status only, then flushes after the response", async () => {
    const err = new Error("connection reset");
    const res = await runHandler(throwing(err), request(), {}, deps);

    expect(res.status).toBe(500);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).toHaveBeenCalledWith(err);
    expect(sentry.scope.setTag).toHaveBeenCalledWith("http.status_code", "500");
    expect(sentry.scope.setTag).toHaveBeenCalledWith("http.method", "POST");
    // The path, never the query string, headers or body.
    expect(sentry.scope.setContext).toHaveBeenCalledWith("request", { method: "POST", path: "/api/orders/ord_7c1f2e0a" });
    const reported = JSON.stringify([sentry.scope.setTag.mock.calls, sentry.scope.setContext.mock.calls]);
    expect(reported).not.toMatch(/session_id|fan@example\.com|secret-token|sb=secret/);

    expect(sentry.flush).not.toHaveBeenCalled();
    expect(deferred).toHaveLength(1);
    await deferred[0]();
    expect(sentry.flush).toHaveBeenCalledTimes(1);
  });

  it("reports a 500 or 502 HttpError (ours or a provider's fault)", async () => {
    for (const status of [500, 502]) {
      sentry.captureException.mockClear();
      const res = await runHandler(throwing(new HttpError(status, "Stripe couldn't start payouts setup")), request(), {}, deps);
      expect(res.status).toBe(status);
      expect(sentry.captureException).toHaveBeenCalledTimes(1);
      expect(sentry.scope.setTag).toHaveBeenCalledWith("http.status_code", String(status));
    }
  });

  it.each([400, 401, 403, 404, 409, 410, 413, 422, 429])("never reports a %i", async (status) => {
    const res = await runHandler(throwing(new HttpError(status, "No.")), request(), {}, deps);
    expect(res.status).toBe(status);
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(deferred).toHaveLength(0);
  });

  it("never reports a 503: the designed 'switched off' or 'busy, try again' answer", async () => {
    const res = await runHandler(throwing(new HttpError(503, "The waitlist is busy right now.")), request(), {}, deps);
    expect(res.status).toBe(503);
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(isReportedHttpError(new HttpError(503, "x"))).toBe(false);
    expect(isReportedHttpError(new HttpError(500, "x"))).toBe(true);
    expect(isReportedHttpError(new HttpError(404, "x"))).toBe(false);
  });

  it("without SENTRY_DSN, never even loads the SDK: nothing reported, no flush", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    const res = await runHandler(throwing(new Error("boom")), request(), {}, deps);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong." });
    expect(sentry.isInitialized).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(deferred).toHaveLength(0);
  });

  it("with the DSN but Sentry not started (init failed or skipped), reports nothing", async () => {
    sentry.started = false;
    const res = await runHandler(throwing(new Error("boom")), request(), {}, deps);
    expect(res.status).toBe(500);
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(deferred).toHaveLength(0);
  });

  it("a successful response reports nothing", async () => {
    const res = await runHandler(async () => Response.json({ ok: true }), request(), {}, deps);
    expect(res.status).toBe(200);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});

describe("withCronMonitor", () => {
  it("runs the work inside a check-in with the monitor's schedule, in UTC, then flushes", async () => {
    const result = await withCronMonitor(CRON_MONITORS.emailOutbox, deps, async () => "done");
    expect(result).toBe("done");
    expect(sentry.withMonitor).toHaveBeenCalledWith("email-outbox", expect.any(Function), {
      schedule: { type: "crontab", value: "*/5 * * * *" },
      checkinMargin: 5,
      maxRuntime: 3,
      timezone: "Etc/UTC",
      failureIssueThreshold: 2,
      recoveryThreshold: 1,
    });
    expect(deferred).toHaveLength(1);
  });

  it("rethrows the work's error (the route then answers 500), still flushing", async () => {
    await expect(
      withCronMonitor(CRON_MONITORS.payouts, deps, async () => {
        throw new Error("stripe down");
      }),
    ).rejects.toThrow("stripe down");
    expect(deferred).toHaveLength(1);
  });

  it("without Sentry, just runs the work", async () => {
    sentry.started = false;
    expect(await withCronMonitor(CRON_MONITORS.checkoutExpiry, deps, async () => 7)).toBe(7);
    expect(sentry.withMonitor).not.toHaveBeenCalled();
    expect(deferred).toHaveLength(0);
  });
});

describe("reportEmailQueueOverdue", () => {
  it("is one issue (a fixed fingerprint) at warning level, with the counts only", async () => {
    await reportEmailQueueOverdue({ transactional: 2, bulk: 0, oldestSeconds: 1800 }, deps.defer);
    expect(sentry.captureMessage).toHaveBeenCalledWith("Email queue overdue");
    expect(sentry.scope.setFingerprint).toHaveBeenCalledWith(["email-queue-overdue"]);
    expect(sentry.scope.setLevel).toHaveBeenCalledWith("warning");
    expect(sentry.scope.setExtras).toHaveBeenCalledWith({ transactional: 2, bulk: 0, oldestSeconds: 1800 });
    expect(deferred).toHaveLength(1);
  });

  it("without Sentry, does nothing", async () => {
    sentry.started = false;
    await reportEmailQueueOverdue({ transactional: 2, bulk: 0, oldestSeconds: 1800 }, deps.defer);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });
});

describe("raiseOpsNotice", () => {
  const notice = { title: "Something to look at", lead: "It repeats.", facts: [], todo: [], raisedAt: new Date() };
  /** A turn once, then none until the window ends. */
  const turns = (...answers: (boolean | Error)[]) => {
    const query = vi.fn(async () => {
      const allowed = answers.shift();
      if (allowed instanceof Error) throw allowed;
      return [{ allowed }];
    });
    return { ...deps, db: { query } } as unknown as Deps;
  };

  it("something that repeats is told to Sentry once per window, and logged each time", async () => {
    const repeating = turns(true, false, false, true);
    for (let i = 0; i < 3; i++) await raiseOpsNotice(repeating, "ticket-holds-1", "1 hour", notice);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(sentry.captureMessage).toHaveBeenCalledWith("Something to look at");
    expect(sentry.scope.setFingerprint).toHaveBeenCalledWith(["ops-notice", "ticket-holds-1"]);
    expect(console.error).toHaveBeenCalledTimes(3);
    await raiseOpsNotice(repeating, "ticket-holds-1", "1 hour", notice);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(2);
  });

  it("when the window can't be read (the database is down) Sentry is still told", async () => {
    await raiseOpsNotice(turns(new Error("connection refused")), "ticket-holds-1", "1 hour", notice);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
  });
});
