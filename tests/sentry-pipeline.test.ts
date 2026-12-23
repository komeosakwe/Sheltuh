import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sentryOptions, startWithoutTracing } from "@/lib/sentry/options";

/**
 * The server's Sentry pipeline end to end (lib/sentry/options.ts, scrub.ts):
 * the real @sentry/nextjs client, started as instrumentation.ts starts it,
 * with a fake transport that keeps every envelope it would have sent. A
 * request whose URL has an email address and an order id in its query string
 * and an order-access header fails; whatever leaves must hold none of them,
 * and no span or transaction may leave at all, even with
 * SENTRY_TRACES_SAMPLE_RATE=1 and an incoming `sentry-trace` header that says
 * "sampled".
 */

// The sensitive values are assembled at run time, never written out whole: an error event carries the source lines
// around each stack frame (our code, which is fine to send), and this file's code would otherwise contain them.
const join = (...parts: string[]) => parts.join("");
const EMAIL = join("a", "@", "b.com");
const ORDER = join("ord", "_x");
const ACCESS = join("oa_", "Zk3pQ9vX2mL7wR4tY8uI1oP6aS5dF0gH");
const IP = join("203.0.", "113.9");
const CITY = join("Fitz", "roy");
const LATITUDE = join("-37", ".78");
const PATH = `/verify?email=${EMAIL}&order=${ORDER}`;
const URL_WITH_QUERY = `https://sheltuh.com.au${PATH}`;
const HEADERS = {
  "x-order-access": ACCESS,
  "x-forwarded-for": IP,
  "x-real-ip": IP,
  "x-vercel-ip-city": `${CITY}%20North`,
  "x-vercel-ip-latitude": LATITUDE,
  cookie: `sb-access-token=${ACCESS}`,
  authorization: `Bearer ${ACCESS}`,
  referer: `https://sheltuh.com.au/checkout/success?session_id=${ORDER}`,
  "user-agent": "Mozilla/5.0",
};
const SECRETS = [EMAIL, EMAIL.replace("@", "%40"), ORDER, ACCESS, IP, CITY, LATITUDE];
const INCOMING_TRACE = "0123456789abcdef0123456789abcdef-0123456789abcdef-1";

/** Envelopes the fake transport was given, as text. */
let sent: string[] = [];

function fakeTransport(options: Parameters<typeof Sentry.createTransport>[0]) {
  return Sentry.createTransport(options, async (request) => {
    sent.push(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body));
    return { statusCode: 200 };
  });
}

/** Every item sent: its type and its payload (an envelope is a header line, then an item header and payload per item). */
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

/** One local HTTP server, recording the headers of the request it gets. */
async function withEchoServer(run: (url: string) => Promise<void>): Promise<IncomingHttpHeaders> {
  let received: IncomingHttpHeaders = {};
  const server = createServer((req, res) => {
    received = req.headers;
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/payment_intents`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  return received;
}

/** A failing request as the app sees it: an error inside a "sampled" incoming trace, and Next's onRequestError. */
async function failingRequest(outgoingUrl: string): Promise<void> {
  await Sentry.withIsolationScope(async (scope) => {
    scope.setSDKProcessingMetadata({
      normalizedRequest: { url: URL_WITH_QUERY, method: "GET", headers: HEADERS, query_string: PATH.split("?")[1] },
    });
    await Sentry.continueTrace({ sentryTrace: INCOMING_TRACE, baggage: "sentry-sampled=true,sentry-sample_rate=1" }, () =>
      Sentry.startSpan(
        {
          name: `GET ${PATH}`,
          op: "http.server",
          attributes: { "http.target": PATH, "url.full": URL_WITH_QUERY, "http.request.header.x_order_access": ACCESS },
        },
        async () => {
          Sentry.startSpan({ name: `select * from orders where id = '${ORDER}'`, op: "db" }, () => {});
          await fetch(outgoingUrl);
          Sentry.captureException(new Error("Couldn't load the order"));
        },
      ),
    );
  });
  Sentry.captureRequestError(
    new Error("The page failed to render"),
    { path: PATH, method: "GET", headers: HEADERS },
    { routerKind: "App Router", routePath: "/verify", routeType: "render" },
  );
  await Sentry.flush(5_000);
}

afterEach(async () => {
  await Sentry.close(2_000);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sent = [];
});

describe("the server's Sentry pipeline", () => {
  it("sends the errors, scrubbed, and no span, transaction or trace header, whatever the environment and the incoming trace say", async () => {
    vi.stubEnv("SENTRY_TRACES_SAMPLE_RATE", "1");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const options = sentryOptions({ dsn: "https://public@o1.ingest.sentry.io/2", environment: "test" })!;
    const client = startWithoutTracing(Sentry.init, { ...options, transport: fakeTransport });
    expect(client).toBeDefined();

    // dataCollection, as the client resolved it.
    expect(client!.getDataCollectionOptions()).toMatchObject({
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
      queues: false,
    });
    expect(client!.getOptions().tracesSampleRate).toBeUndefined();
    expect(client!.getOptions().tracePropagationTargets).toEqual([]);
    // None of the SDK's performance (tracing) integrations. (SpanStreaming, the span sender the SDK always adds, is
    // there but never gets a span: none is recorded.)
    const installed = client!.getOptions().integrations.map((integration) => integration.name);
    const tracing = Sentry.getAutoPerformanceIntegrations().map((integration) => integration.name);
    expect(tracing.length).toBeGreaterThan(0);
    expect(installed.filter((name) => tracing.includes(name))).toEqual([]);

    const outgoing = await withEchoServer((url) => failingRequest(url));

    // No sentry-trace / baggage / traceparent on an outgoing request (Stripe, Supabase, Google, PostHog).
    expect(outgoing).not.toHaveProperty("sentry-trace");
    expect(outgoing).not.toHaveProperty("baggage");
    expect(outgoing).not.toHaveProperty("traceparent");

    const items = sentItems();
    const types = items.map((item) => item.type);
    expect(types.filter((type) => type === "event")).toHaveLength(2);
    expect(types).not.toContain("span");
    expect(types).not.toContain("transaction");
    for (const { payload } of items.filter((item) => item.type === "event")) {
      expect(payload.user).toBeUndefined();
      const request = payload.request as Record<string, unknown>;
      expect(Object.keys(request).sort()).toEqual(expect.arrayContaining(["headers", "method"]));
      expect(request).not.toHaveProperty("query_string");
      expect(request).not.toHaveProperty("cookies");
      expect(request).not.toHaveProperty("data");
      expect(request).not.toHaveProperty("env");
      expect(Object.keys(request.headers as object).every((name) => /^user-agent$/i.test(name))).toBe(true);
      // The trace context: ids only.
      expect(Object.keys((payload.contexts as { trace: object }).trace).sort()).toEqual(
        expect.arrayContaining(["span_id", "trace_id"]),
      );
      expect(Object.keys((payload.contexts as { trace: object }).trace).every((key) => /_id$/.test(key))).toBe(true);
    }
    const all = sent.join("\n");
    for (const secret of SECRETS) expect(all, secret).not.toContain(secret);
    // The errors are still there, with the path.
    expect(all).toContain("Couldn't load the order");
    expect(all).toContain("The page failed to render");
    expect(all).toContain("/verify");
  });

  it("control: started without startWithoutTracing, SENTRY_TRACES_SAMPLE_RATE alone sends spans (so the check above is real), which blankSpan empties", async () => {
    vi.stubEnv("SENTRY_TRACES_SAMPLE_RATE", "1");
    const options = sentryOptions({ dsn: "https://public@o1.ingest.sentry.io/2", environment: "test" })!;
    // Without ignoreSpans (it matches every named span) and the empty tracePropagationTargets too, to see what
    // tracing alone would do.
    const client = Sentry.init({ ...options, ignoreSpans: [], tracePropagationTargets: undefined, transport: fakeTransport });
    expect(client!.getOptions().tracesSampleRate).toBe(1);

    const outgoing = await withEchoServer((url) => failingRequest(url));
    // So the first test's "no trace header" is a real check: here the outgoing request gets one.
    expect(outgoing["sentry-trace"]).toMatch(/^0123456789abcdef0123456789abcdef-/);

    const spans = sentItems()
      .filter((item) => item.type === "span")
      .flatMap((item) => (item.payload as { items: { name: string; attributes: object }[] }).items);
    expect(spans.length).toBeGreaterThan(0);
    // The last guard (beforeSendSpan): every span leaves with its ids and timing only.
    for (const span of spans) {
      expect(span.name).toBe("span");
      expect(span.attributes).toEqual({});
    }
    const all = sent.join("\n");
    for (const secret of SECRETS) expect(all, secret).not.toContain(secret);
  });
});
