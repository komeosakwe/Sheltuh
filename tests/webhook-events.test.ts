import { describe, expect, it, vi } from "vitest";
import {
  main,
  missingEvents,
  parseArgs,
  REQUIRED_EVENTS,
  runWebhookEvents,
  type WebhookEndpoint,
  type WebhookEndpointsClient,
} from "@/scripts/webhook-events";

// Shaped like Stripe keys, never real ones.
const TEST_KEY = "rk_test_" + "51FakeRestrictedKeyValue0000";
const LIVE_KEY = "rk_live_" + "51FakeRestrictedKeyValue1111";
const SECRET_KEY = "sk_test_" + "51FakeSecretKeyValue2222";

const ALL = [...REQUIRED_EVENTS, "checkout.session.completed", "charge.refunded"];

function endpoint(id: string, overrides: Partial<WebhookEndpoint> = {}): WebhookEndpoint {
  return { id, url: "https://sheltuh.com.au/api/stripe/webhook", status: "enabled", livemode: false, enabled_events: ALL, ...overrides };
}

/** A fake stripe.webhookEndpoints: listing only, paged `pageSize` at a time. */
function fakeClient(endpoints: WebhookEndpoint[], pageSize = 100) {
  const list = vi.fn(async ({ starting_after }: { limit: number; starting_after?: string }) => {
    const start = starting_after ? endpoints.findIndex((e) => e.id === starting_after) + 1 : 0;
    const data = endpoints.slice(start, start + pageSize);
    return { data, has_more: start + pageSize < endpoints.length };
  });
  return { list } satisfies WebhookEndpointsClient;
}

async function run(endpoints: WebhookEndpoint[], options: { mode?: "test" | "live"; url?: string | null; key?: string; pageSize?: number } = {}) {
  const lines: string[] = [];
  const client = fakeClient(endpoints, options.pageSize);
  const code = await runWebhookEvents({
    client,
    mode: options.mode ?? "test",
    url: options.url ?? null,
    key: options.key ?? TEST_KEY,
    print: (line) => lines.push(line),
  });
  return { code, output: lines.join("\n"), client };
}

describe("parseArgs", () => {
  it("needs --mode; --url is optional and must be https", () => {
    expect(parseArgs(["--mode", "test"])).toEqual({ ok: true, action: "check", mode: "test", url: null });
    expect(parseArgs(["--mode=live", "--url", "https://sheltuh.com.au/api/stripe/webhook"])).toEqual({
      ok: true,
      action: "check",
      mode: "live",
      url: "https://sheltuh.com.au/api/stripe/webhook",
    });
    expect(parseArgs([])).toMatchObject({ ok: false, errors: [expect.stringMatching(/--mode/)] });
    expect(parseArgs(["--mode", "prod"])).toMatchObject({ ok: false });
    expect(parseArgs(["--mode", "test", "--url", "http://example.com/api/stripe/webhook"])).toMatchObject({ ok: false, errors: [expect.stringMatching(/https/)] });
    expect(parseArgs(["--mode", "test", "--register"])).toMatchObject({ ok: false, errors: ["Unknown argument --register."] });
    expect(parseArgs(["--help"])).toEqual({ ok: true, action: "help" });
  });

  it("refuses a key passed as an argument without echoing it", () => {
    const parsed = parseArgs(["--mode", "test", LIVE_KEY]);
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed)).not.toContain(LIVE_KEY);
  });
});

describe("runWebhookEvents", () => {
  it("ready: every enabled endpoint for the app gets all three events (or *); only ever lists", async () => {
    const { code, output, client } = await run([
      endpoint("we_1"),
      endpoint("we_2", { url: "https://preview.sheltuh.com.au/api/stripe/webhook/", enabled_events: ["*"] }),
      // Not ours: another app's endpoint isn't checked.
      endpoint("we_other", { url: "https://example.com/hooks", enabled_events: ["charge.refunded"] }),
    ]);
    expect(code).toBe(0);
    expect(output).toContain("Ready in test mode: 2 enabled endpoint(s)");
    expect(output).not.toContain("we_other");
    expect(Object.keys(client)).toEqual(["list"]);
  });

  it.each(REQUIRED_EVENTS)("%s missing: not ready, naming it", async (event) => {
    const { code, output } = await run([endpoint("we_1", { enabled_events: ALL.filter((e) => e !== event) })]);
    expect(code).toBe(1);
    expect(output).toContain(`${event}: MISSING`);
    expect(output).toContain("Not ready in test mode: we_1.");
  });

  it("one good endpoint doesn't excuse another enabled one without the events; a disabled one doesn't count", async () => {
    expect((await run([endpoint("we_1"), endpoint("we_2", { enabled_events: ["checkout.session.completed"] })])).code).toBe(1);
    const disabled = await run([endpoint("we_1"), endpoint("we_2", { status: "disabled", enabled_events: [] })]);
    expect(disabled.code).toBe(0);
    expect(disabled.output).toContain("disabled: it receives nothing");
    expect((await run([endpoint("we_1", { status: "disabled" })])).code).toBe(1);
  });

  it("no endpoint for the app, or none at --url: not ready", async () => {
    expect((await run([])).output).toContain("No test-mode webhook endpoint for any URL with path /api/stripe/webhook");
    const narrowed = await run([endpoint("we_1")], { url: "https://app.sheltuh.com.au/api/stripe/webhook" });
    expect(narrowed.code).toBe(1);
    expect((await run([endpoint("we_1")], { url: "https://sheltuh.com.au/api/stripe/webhook" })).code).toBe(0);
  });

  it("the key's mode must be --mode; an endpoint Stripe says is of the other mode is flagged", async () => {
    const mismatch = await run([endpoint("we_1")], { mode: "live", key: TEST_KEY });
    expect(mismatch.code).toBe(1);
    expect(mismatch.client.list).not.toHaveBeenCalled();
    expect((await run([endpoint("we_1", { livemode: true })], { mode: "live", key: LIVE_KEY })).code).toBe(0);
    expect((await run([endpoint("we_1", { livemode: true })])).code).toBe(1);
  });

  it("reads every page", async () => {
    const many = Array.from({ length: 5 }, (_, i) => endpoint(`we_${i}`, { url: `https://example.com/${i}` }));
    const { code, client } = await run([...many, endpoint("we_last")], { pageSize: 2 });
    expect(code).toBe(0);
    expect(client.list).toHaveBeenCalledTimes(3);
  });

  it("Stripe's error is printed with the key redacted", async () => {
    const client = { list: vi.fn(async () => Promise.reject(new Error(`Invalid API Key provided: ${SECRET_KEY}`))) };
    const lines: string[] = [];
    const code = await runWebhookEvents({ client, mode: "test", url: null, key: SECRET_KEY, print: (l) => lines.push(l) });
    expect(code).toBe(1);
    expect(lines.join("\n")).not.toContain(SECRET_KEY);
  });

  it("missingEvents: * is every event", () => {
    expect(missingEvents(endpoint("we_1", { enabled_events: ["*"] }))).toEqual([]);
    expect(missingEvents(endpoint("we_1", { enabled_events: [] }))).toEqual([...REQUIRED_EVENTS]);
  });
});

describe("main", () => {
  it("prefers STRIPE_WEBHOOKS_KEY, naming the variable and the key's kind, never its value", async () => {
    const lines: string[] = [];
    const makeClient = vi.fn(() => fakeClient([endpoint("we_1")]));
    const code = await main({
      argv: ["--mode", "test"],
      env: { STRIPE_WEBHOOKS_KEY: TEST_KEY, STRIPE_SECRET_KEY: SECRET_KEY },
      makeClient,
      print: (l) => lines.push(l),
      printError: (l) => lines.push(l),
    });
    expect(code).toBe(0);
    expect(makeClient).toHaveBeenCalledWith(TEST_KEY);
    expect(lines[0]).toContain("Using STRIPE_WEBHOOKS_KEY: a restricted test-mode key");
    expect(lines.join("\n")).not.toContain(TEST_KEY);
  });

  it("no key: exits 1 without calling Stripe", async () => {
    const makeClient = vi.fn(() => fakeClient([]));
    const code = await main({ argv: ["--mode", "test"], env: {}, makeClient, print: () => {}, printError: () => {} });
    expect(code).toBe(1);
    expect(makeClient).not.toHaveBeenCalled();
  });
});
