// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sentry starts once the page has settled (instrumentation-client.ts), and an error a page's error boundary
 * catches before then (lib/sentry/report.ts, from components/ErrorMessage.tsx) must wait for that start: sent
 * before init, the SDK drops it. The real instrumentation-client, report and started modules; the SDK's module
 * (lib/sentry/client.ts) and the settle are stand-ins.
 */
const calls: string[] = [];
const sdk = {
  startBrowserSentry: vi.fn(() => {
    // The SDK's chunk never arriving (blocked, offline) ends the start the same way: its promise rejects.
    if (!sdkLoads) throw new Error("blocked");
    calls.push("init");
  }),
  reportEarlyErrors: vi.fn((errors: unknown[]) => void calls.push(`early:${errors.length}`)),
  captureException: vi.fn((error: Error) => void calls.push(`capture:${error.message}`)),
};
let sdkLoads = true;
vi.mock("@/lib/sentry/client", () => sdk);

let settle!: () => void;
vi.mock("@/lib/page-settled", () => ({ whenPageSettled: () => new Promise<void>((resolve) => (settle = resolve)) }));
vi.mock("@/lib/analytics", () => ({ analyticsConfig: () => null, browserOptedOut: () => false, initAnalytics: () => {} }));

/** Lets the dynamic imports and the promise chains run. */
const turn = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  for (const fn of Object.values(sdk)) fn.mockClear();
  sdkLoads = true;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("an error boundary's report while Sentry hasn't started yet", () => {
  it("waits for the start, then is sent: after init, never before", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://public@o1.ingest.sentry.io/2");
    await import("@/instrumentation-client");
    const { reportPageError } = await import("@/lib/sentry/report");
    reportPageError(new Error("the page failed as it rendered"));
    await turn();
    // The page hasn't settled: nothing is started, and nothing was handed to an SDK that isn't up.
    expect(calls).toEqual([]);
    settle();
    await turn();
    expect(calls).toEqual(["init", "early:0", "capture:the page failed as it rendered"]);
    // Once it's up, a report goes straight through.
    reportPageError(new Error("later"));
    await turn();
    expect(calls.at(-1)).toBe("capture:later");
    expect(sdk.startBrowserSentry).toHaveBeenCalledTimes(1);
  });

  it("without a DSN nothing is loaded or sent, settled or not", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    await import("@/instrumentation-client");
    const { reportPageError } = await import("@/lib/sentry/report");
    reportPageError(new Error("x"));
    settle();
    await turn();
    expect(calls).toEqual([]);
  });

  it("an SDK that can't be started (blocked) breaks nothing: the report is dropped quietly", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://public@o1.ingest.sentry.io/2");
    sdkLoads = false;
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    await import("@/instrumentation-client");
    const { reportPageError } = await import("@/lib/sentry/report");
    reportPageError(new Error("x"));
    settle();
    await turn();
    process.off("unhandledRejection", unhandled);
    expect(calls).toEqual([]);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
