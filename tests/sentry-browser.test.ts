// @vitest-environment jsdom
import * as SentryBrowser from "@sentry/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserIntegrations, reportEarlyErrors, startBrowserSentry } from "@/lib/sentry/client";
import { sentryOptions } from "@/lib/sentry/options";

/**
 * The browser's Sentry start (lib/sentry/client.ts) with the real browser SDK
 * and a fake transport. Vitest resolves @sentry/nextjs to its server build,
 * so it's swapped for the browser SDK its browser build re-exports
 * (@sentry/nextjs → @sentry/react → @sentry/browser).
 */
vi.mock("@sentry/nextjs", async () => await import("@sentry/browser"));

/** Envelopes the fake transport was given, as text. */
let sent: string[] = [];

function fakeTransport(options: Parameters<typeof SentryBrowser.createTransport>[0]) {
  return SentryBrowser.createTransport(options, async (request) => {
    sent.push(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body));
    return { statusCode: 200 };
  });
}

function sentItems(): { type: string; payload: Record<string, unknown> }[] {
  return sent.flatMap((envelope) => {
    const lines = envelope.split("\n").filter((line) => line.length > 0);
    const items: { type: string; payload: Record<string, unknown> }[] = [];
    for (let i = 1; i + 1 < lines.length; i += 2) {
      items.push({ type: (JSON.parse(lines[i]) as { type: string }).type, payload: JSON.parse(lines[i + 1]) });
    }
    return items;
  });
}

afterEach(async () => {
  await SentryBrowser.close(2_000);
  document.body.innerHTML = "";
  sent = [];
});

describe("browserIntegrations", () => {
  it("drops BrowserTracing from the defaults and swaps in breadcrumbs that mask element attributes", () => {
    const defaults = [...SentryBrowser.getDefaultIntegrations({}), SentryBrowser.browserTracingIntegration()];
    const names = browserIntegrations(defaults).map((integration) => integration.name);
    expect(names).not.toContain("BrowserTracing");
    expect(names).toContain("Breadcrumbs");
    expect(names).toHaveLength(defaults.length - 1);
  });
});

describe("the browser's Sentry pipeline", () => {
  it("sends errors only: no IP inferred, no user, no spans, and click breadcrumbs without members' names", async () => {
    const options = sentryOptions({ dsn: "https://public@o1.ingest.sentry.io/2", environment: "test" })!;
    const withTransport = { ...options, transport: fakeTransport };
    startBrowserSentry(withTransport);
    const client = SentryBrowser.getClient()!;
    expect(client.getDataCollectionOptions()).toMatchObject({ userInfo: false, cookies: false, urlQueryParams: false });
    expect(client.getOptions().tracePropagationTargets).toEqual([]);

    document.body.innerHTML = `
      <button id="block-mia-rose" class="pill" type="button" aria-label="Block Mia Rose" title="Mia Rose" name="Mia Rose">
        Block</button>
      <img alt="Mia Rose" src="data:," />`;
    document.querySelector("button")!.click();
    document.querySelector("img")!.click();
    SentryBrowser.captureException(new Error("Couldn't block"));
    await SentryBrowser.flush(2_000);

    const items = sentItems();
    const types = items.map((item) => item.type);
    expect(types).toContain("event");
    expect(types).not.toContain("span");
    expect(types).not.toContain("transaction");
    const event = items.find((item) => item.type === "event")!.payload as {
      user?: unknown;
      sdk: { settings?: { infer_ip?: string }; integrations: string[] };
      breadcrumbs: { category: string; message: string }[];
    };
    expect(event.user).toBeUndefined();
    expect(event.sdk.settings?.infer_ip).toBe("never");
    expect(event.sdk.integrations).not.toContain("BrowserTracing");

    const clicks = event.breadcrumbs.filter((crumb) => crumb.category === "ui.click").map((crumb) => crumb.message);
    expect(clicks).toEqual([
      expect.stringContaining('button#[masked].pill[aria-label="[masked]"][type="button"][name="[masked]"][title="[masked]"]'),
      expect.stringContaining('img[alt="[masked]"]'),
    ]);
    expect(sent.join("\n")).not.toMatch(/Mia|Rose/);
  });
});

describe("errors from before the SDK started (reportEarlyErrors)", () => {
  it("go as unhandled, by the handler that caught them and at the time they happened; one with no error object as a message", async () => {
    const options = sentryOptions({ dsn: "https://public@o1.ingest.sentry.io/2", environment: "test" })!;
    const withTransport = { ...options, transport: fakeTransport };
    startBrowserSentry(withTransport);
    const at = Date.parse("2026-12-28T01:02:03.000Z");
    reportEarlyErrors([
      { source: "onerror", value: new Error("Hydration failed"), at },
      { source: "onunhandledrejection", value: new Error("Load failed"), at: at + 1000 },
      { source: "onerror", message: "Out of memory", at: at + 2000 },
    ]);
    // One the page reports itself afterwards is as it always was: handled, now.
    SentryBrowser.captureException(new Error("Caught by the page"));
    await SentryBrowser.flush(2_000);

    type Sent = { timestamp: number; message?: string; level?: string; exception?: { values: { value: string; mechanism?: { type: string; handled: boolean } }[] } };
    const events = sentItems().filter((item) => item.type === "event").map((item) => item.payload as unknown as Sent);
    const by = (value: string) => events.find((event) => event.exception?.values[0]?.value === value)!;
    expect(events).toHaveLength(4);
    expect([by("Hydration failed").timestamp, by("Hydration failed").exception!.values[0].mechanism]).toEqual([
      at / 1000,
      expect.objectContaining({ type: "auto.browser.global_handlers.onerror", handled: false }),
    ]);
    expect([by("Load failed").timestamp, by("Load failed").exception!.values[0].mechanism]).toEqual([
      at / 1000 + 1,
      expect.objectContaining({ type: "auto.browser.global_handlers.onunhandledrejection", handled: false }),
    ]);
    const message = events.find((event) => event.message === "Out of memory")!;
    expect([message.timestamp, message.level]).toEqual([at / 1000 + 2, "error"]);
    const caught = by("Caught by the page");
    expect(caught.exception!.values[0].mechanism?.handled).not.toBe(false);
    expect(caught.timestamp).toBeGreaterThan(at / 1000 + 2);
  });
});
