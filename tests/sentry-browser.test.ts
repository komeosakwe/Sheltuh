// @vitest-environment jsdom
import * as SentryBrowser from "@sentry/browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserIntegrations, startBrowserSentry } from "@/lib/sentry/client";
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
