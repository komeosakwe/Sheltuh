// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// lib/page-settled.ts: when code nobody waits for (analytics, error tracking) may start.

async function load() {
  vi.resetModules();
  return import("@/lib/page-settled");
}

function readyState(value: DocumentReadyState) {
  Object.defineProperty(document, "readyState", { value, configurable: true });
}

async function resolved(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => (done = true));
  await Promise.resolve();
  await Promise.resolve();
  return done;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  readyState("complete");
});

describe("whenPageSettled", () => {
  it("waits for the load event, then a moment", async () => {
    readyState("loading");
    const { whenPageSettled, IDLE_FALLBACK_MS } = await load();
    const settled = whenPageSettled();
    expect(whenPageSettled()).toBe(settled);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await resolved(settled)).toBe(false);
    window.dispatchEvent(new Event("load"));
    expect(await resolved(settled)).toBe(false);
    await vi.advanceTimersByTimeAsync(IDLE_FALLBACK_MS);
    expect(await resolved(settled)).toBe(true);
  });

  it("a page already loaded settles after the moment", async () => {
    readyState("complete");
    const { whenPageSettled, IDLE_FALLBACK_MS } = await load();
    const settled = whenPageSettled();
    expect(await resolved(settled)).toBe(false);
    await vi.advanceTimersByTimeAsync(IDLE_FALLBACK_MS);
    expect(await resolved(settled)).toBe(true);
  });

  it.each(["pointerdown", "keydown", "touchstart", "wheel"])("the visitor's first %s settles it at once", async (name) => {
    readyState("loading");
    const { whenPageSettled } = await load();
    const settled = whenPageSettled();
    window.dispatchEvent(new Event(name));
    expect(await resolved(settled)).toBe(true);
  });

  it("a scroll alone doesn't settle it: the home banner's carousel scrolls itself as it advances", async () => {
    readyState("loading");
    const { whenPageSettled } = await load();
    const settled = whenPageSettled();
    const scroller = document.body.appendChild(document.createElement("div"));
    scroller.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));
    expect(await resolved(settled)).toBe(false);
    scroller.remove();
  });

  it("never waits longer than its limit, even if the page never finishes loading", async () => {
    readyState("loading");
    const { whenPageSettled, SETTLED_AT_MOST_MS } = await load();
    const settled = whenPageSettled();
    await vi.advanceTimersByTimeAsync(SETTLED_AT_MOST_MS - 1);
    expect(await resolved(settled)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await resolved(settled)).toBe(true);
  });
});

describe("early errors", () => {
  it("keeps what was thrown before a reporter starts, up to its limit, and nothing unless asked to", async () => {
    vi.resetModules();
    // The handlers are called directly: an error event dispatched on the window would be reported as the test's own.
    const handlers: Record<string, (event: unknown) => void> = {};
    const listen = vi.spyOn(window, "addEventListener").mockImplementation((name: string, handler: unknown) => {
      handlers[name] = handler as (event: unknown) => void;
    });
    const { earlyErrors, watchEarlyErrors, EARLY_ERRORS_KEPT } = await import("@/lib/early-errors");
    expect(listen).not.toHaveBeenCalled();
    watchEarlyErrors();
    watchEarlyErrors();
    expect(listen.mock.calls.map(([name]) => name)).toEqual(["error", "unhandledrejection"]);
    const first = new Error("first");
    handlers.error({ error: first });
    handlers.unhandledrejection({ reason: "rejected" });
    // A script error with nothing thrown (another origin's) is kept by its message; with neither, nothing.
    handlers.error({ error: null, message: "Script error." });
    handlers.error({ error: null });
    handlers.unhandledrejection({ reason: undefined });
    const at = expect.any(Number);
    expect(earlyErrors()).toEqual([
      { source: "onerror", value: first, at },
      { source: "onunhandledrejection", value: "rejected", at },
      { source: "onerror", message: "Script error.", at },
    ]);
    for (let i = 0; i < EARLY_ERRORS_KEPT * 2; i++) handlers.error({ error: new Error(String(i)) });
    expect(earlyErrors()).toHaveLength(EARLY_ERRORS_KEPT);
    listen.mockRestore();
  });
});
