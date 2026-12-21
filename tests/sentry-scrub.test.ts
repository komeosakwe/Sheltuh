import type { Breadcrumb, Event } from "@sentry/nextjs";
import { describe, expect, it, vi } from "vitest";
import { DATA_COLLECTION, sentryOptions, serverSentrySettings, startWithoutTracing } from "@/lib/sentry/options";
import { blankSpan, maskBreadcrumbAttribute, redactText, scrubBreadcrumb, scrubEvent, stripUrl } from "@/lib/sentry/scrub";

const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwiZW1haWwiOiJmYW5AZXhhbXBsZS5jb20ifQ.c2lnbmF0dXJlLXNpZ25hdHVyZQ";
const LINK_TOKEN = "Zk3pQ9vX2mL7wR4tY8uI1oP6aS5dF0gHjKlZxCvBnM";
const ORDER_ID = "ord_7c1f2e0a9b8d4c3e";

/** Every string anywhere in a value, to check nothing sensitive survived wherever it ended up. */
function allText(value: unknown): string {
  return JSON.stringify(value);
}

function expectClean(value: unknown) {
  const text = allText(value);
  expect(text).not.toMatch(/fan@example\.com|mia\.b@example\.org/);
  expect(text).not.toContain(JWT);
  expect(text).not.toContain(LINK_TOKEN);
  expect(text).not.toContain(ORDER_ID);
  expect(text).not.toMatch(/sk_live_|whsec_|sb_secret_|pi_3Abc_secret_/);
  expect(text).not.toMatch(/"card":|4242 4242|"password"/);
}

describe("redactText", () => {
  it.each([
    ["an email address", "Couldn't send to fan@example.com: 550", "Couldn't send to [email]: 550"],
    ["an address cut short", "recipient fan@", "recipient [email]"],
    ["a bearer token", "Authorization: Bearer abc.def-ghi", "Authorization: Bearer [redacted]"],
    ["a JWT on its own", `value ${JWT}`, "value [jwt]"],
    ["a payment intent client secret as Stripe writes it", "pi_3MtwBwLkdIwHu7ix28a3tqPa_secret_YrKJUKribcBjcG8HVhfZluoGH", "[secret]"],
    ["a Stripe secret key", "key sk_live_51Habcdefghijkl", "key [key]"],
    ["a webhook secret", "whsec_abcdefghijklmnop", "[key]"],
    ["a Supabase secret key", "sb_secret_abcdefghijkl", "[key]"],
    ["a payment intent's client secret", "pi_3Abc_xyz_secret_Def123", "[secret]"],
    ["an order id", `order ${ORDER_ID} failed`, "order ord_[redacted] failed"],
    ["a token in a query string", "GET /api/waitlist/confirm?token=abc123&x=1", "GET /api/waitlist/confirm?token=[redacted]&x=1"],
    ["a token in a fragment", "/holder-messages/stop#token=abc123", "/holder-messages/stop#token=[redacted]"],
    ["an email in a query string", "/search?email=fan%40example.com&q=jazz", "/search?email=[redacted]&q=jazz"],
    ["an escaped email anywhere", "/search?q=fan%40example.com", "/search?q=[email]"],
    ["an order id parameter", "/verify?order=ord_x&x=1", "/verify?order=[redacted]&x=1"],
    ["a `;` parameter", "/a;session=abc", "/a;session=[redacted]"],
    ["a token in a URL inside a parameter", "/auth/callback?next=/verify?token=abc", "/auth/callback?next=/verify?token=[redacted]"],
    ["a token after a `;`", "/a?x=1;token=abc", "/a?x=1;token=[redacted]"],
    ["a long opaque string", `link ${LINK_TOKEN}`, "link [redacted]"],
  ])("replaces %s", (_name, input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it("leaves ordinary text alone", () => {
    expect(redactText("Cannot read properties of undefined (reading 'map')")).toBe(
      "Cannot read properties of undefined (reading 'map')",
    );
  });

  it("bounds the work on a huge string", () => {
    expect(redactText("x ".repeat(100_000)).length).toBeLessThanOrEqual(8_192);
  });

  it("keeps a parameter whose name isn't sensitive", () => {
    expect(redactText("/search?q=jazz&page=2")).toBe("/search?q=jazz&page=2");
  });

  // Inputs that made the earlier patterns backtrack super-linearly: each must take well under 50 ms.
  it.each([
    ["`;token` repeated (no `=`)", ";token".repeat(1366)],
    ["a long run without an @", "a".repeat(8_192)],
    ["a long run of local-part characters, then an @", `${"a.".repeat(4_000)}@`],
    ["`?a` repeated", "?a".repeat(4_096)],
    ["`&email` repeated", "&email".repeat(1_365)],
    ["`%40` with nothing around it", "%4".repeat(4_096)],
    ["dashes between letters", "a-".repeat(4_096)],
    ["a word run then dashes", `a${"-".repeat(8_190)}`],
    ["`_secret` repeated", "_secret".repeat(1_170)],
  ])("runs in linear time: %s", (_name, input) => {
    redactText(input); // warm up the patterns
    const started = performance.now();
    redactText(input);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("stripUrl", () => {
  it("drops the query string and fragment", () => {
    expect(stripUrl("https://sheltuh.com.au/checkout/success?session_id=ord_abc#x")).toBe("https://sheltuh.com.au/checkout/success");
    expect(stripUrl("https://sheltuh.com.au/tickets/accept#token=secret")).toBe("https://sheltuh.com.au/tickets/accept");
  });

  it("redacts an id in the path", () => {
    expect(stripUrl(`https://sheltuh.com.au/api/orders/${ORDER_ID}/tickets`)).toBe(
      "https://sheltuh.com.au/api/orders/ord_[redacted]/tickets",
    );
  });
});

describe("scrubEvent", () => {
  const raw: Event = {
    message: "Failed for fan@example.com",
    user: { id: "4f1c…", email: "fan@example.com", ip_address: "203.0.113.9" },
    request: {
      method: "POST",
      url: `https://sheltuh.com.au/api/orders?session_id=${ORDER_ID}#token=${LINK_TOKEN}`,
      query_string: `session_id=${ORDER_ID}`,
      cookies: { "sb-access-token": JWT },
      data: { email: "fan@example.com", password: "hunter2", card: "4242 4242 4242 4242" },
      env: { REMOTE_ADDR: "203.0.113.9" },
      headers: {
        Authorization: `Bearer ${JWT}`,
        Cookie: `sb=${JWT}`,
        Referer: `https://sheltuh.com.au/waitlist/confirm#token=${LINK_TOKEN}`,
        "X-Forwarded-For": "203.0.113.9",
        "User-Agent": "Mozilla/5.0",
        "Content-Type": "application/json",
      },
    },
    exception: { values: [{ type: "Error", value: `SMTP 550 mia.b@example.org rejected; key sk_live_abcdefghijk` }] },
    breadcrumbs: [
      { category: "console", message: "signed in as fan@example.com", data: { arguments: [{ email: "fan@example.com" }] } },
      { category: "fetch", data: { method: "GET", url: `/api/orders/by-session/${ORDER_ID}?token=${LINK_TOKEN}`, status_code: 500 } },
      { category: "navigation", data: { from: "/checkout/pay?x=1", to: `/tickets/accept#token=${LINK_TOKEN}` } },
    ],
    tags: { route: `/api/orders/${ORDER_ID}` },
    extra: { body: { email: "fan@example.com" }, clientSecret: "pi_3Abc_xyz_secret_Def123" },
    contexts: {
      trace: { trace_id: "0123456789abcdef0123456789abcdef", span_id: "0123456789abcdef" },
      request: { path: `/api/x?email=fan@example.com` },
    },
  };

  it("removes the body, cookies, query string, environment, user and every header but a few harmless ones", () => {
    const event = scrubEvent(raw);
    expect(event.user).toBeUndefined();
    expect(event.request).toEqual({
      method: "POST",
      url: "https://sheltuh.com.au/api/orders",
      headers: { "User-Agent": "Mozilla/5.0", "Content-Type": "application/json" },
    });
  });

  it("leaves no email address, token, key, order id or request body anywhere", () => {
    expectClean(scrubEvent(raw));
  });

  it("keeps the trace ids (and nothing else of the trace context) and the error's type, and doesn't change the original", () => {
    const event = scrubEvent({
      ...raw,
      contexts: {
        ...raw.contexts,
        trace: {
          trace_id: "0123456789abcdef0123456789abcdef",
          span_id: "0123456789abcdef",
          data: { "http.target": "/verify?email=fan@example.com", "http.request.header.x_order_access": LINK_TOKEN },
          op: "http.server",
        },
      },
    });
    expect(event.contexts?.trace).toEqual({ trace_id: "0123456789abcdef0123456789abcdef", span_id: "0123456789abcdef" });
    expect(event.exception?.values?.[0].type).toBe("Error");
    expect(raw.request?.data).toBeDefined();
  });

  it("drops a console breadcrumb's arguments and cuts breadcrumb URLs to their path", () => {
    const [consoleCrumb, fetchCrumb, navigation] = scrubEvent(raw).breadcrumbs as Breadcrumb[];
    expect(consoleCrumb.data?.arguments).toBeUndefined();
    expect(consoleCrumb.message).toBe("signed in as [email]");
    expect(fetchCrumb.data).toEqual({ method: "GET", url: "/api/orders/by-session/ord_[redacted]", status_code: 500 });
    expect(navigation.data).toEqual({ from: "/checkout/pay", to: "/tickets/accept" });
  });

  it("cuts an error's transaction name to its path", () => {
    const event = scrubEvent({ ...raw, transaction: `GET /checkout/success?session_id=${ORDER_ID}` });
    expect(event.transaction).toBe("GET /checkout/success");
  });
});

describe("blankSpan (beforeSendSpan)", () => {
  it("leaves a span its ids and timing only: no name, attributes or links", () => {
    const span = {
      trace_id: "0123456789abcdef0123456789abcdef",
      span_id: "0123456789abcdef",
      parent_span_id: "fedcba9876543210",
      name: "GET /verify?email=fan@example.com",
      start_timestamp: 1,
      end_timestamp: 2,
      status: "ok" as const,
      is_segment: true,
      attributes: { "http.target": "/verify?email=fan@example.com", "x-order-access": LINK_TOKEN },
      links: [{ context: { traceId: "a", spanId: "b" }, attributes: { email: "fan@example.com" } }],
    };
    expect(blankSpan(span)).toEqual({
      trace_id: span.trace_id,
      span_id: span.span_id,
      parent_span_id: span.parent_span_id,
      name: "span",
      start_timestamp: 1,
      end_timestamp: 2,
      status: "ok",
      is_segment: true,
      attributes: {},
    });
  });
});

describe("maskBreadcrumbAttribute (click breadcrumbs)", () => {
  it.each(["aria-label", "title", "alt", "name", "id", "placeholder", "data-member"])("masks %s", (key) => {
    expect(maskBreadcrumbAttribute(key, "Remove Mia Rose")).toBe("[masked]");
  });

  it.each(["type", "class", "data-sentry-component", "data-sentry-element"])("keeps %s (code, not data)", (key) => {
    expect(maskBreadcrumbAttribute(key, "submit")).toBe("submit");
  });
});

describe("scrubBreadcrumb (beforeBreadcrumb)", () => {
  it("cleans a breadcrumb before it's even kept", () => {
    expectClean(
      scrubBreadcrumb({
        category: "xhr",
        message: `Bearer ${JWT}`,
        data: { url: `https://x.supabase.co/auth/v1/verify?token=${LINK_TOKEN}&email=fan@example.com` },
      }),
    );
  });
});

describe("sentryOptions", () => {
  it("is undefined (Sentry stays off) without a DSN", () => {
    expect(sentryOptions({ dsn: undefined, environment: undefined })).toBeUndefined();
    expect(sentryOptions({ dsn: "   ", environment: "production" })).toBeUndefined();
  });

  it("with a DSN: errors only (no tracing, no propagation), nothing collected, the scrubber on every event and breadcrumb", () => {
    const options = sentryOptions({ dsn: " https://k@o1.ingest.sentry.io/2 ", environment: undefined });
    expect(options).toMatchObject({
      dsn: "https://k@o1.ingest.sentry.io/2",
      environment: "production",
      tracePropagationTargets: [],
      beforeSendSpan: blankSpan,
      includeLocalVariables: false,
      beforeSend: scrubEvent,
      beforeBreadcrumb: scrubBreadcrumb,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        stackFrameVariables: false,
        queues: false,
      },
    });
    expect(options!.dataCollection).toBe(DATA_COLLECTION);
    // Tracing is switched on only by a rate or a sampler: neither is ever set. sendDefaultPii no longer exists.
    for (const key of ["tracesSampleRate", "tracesSampler", "sendDefaultPii", "beforeSendTransaction"]) {
      expect(options).not.toHaveProperty(key);
    }
    // ignoreSpans matches any named span.
    expect(options!.ignoreSpans.some((pattern) => pattern.test("GET /verify"))).toBe(true);
    // No session replay is ever configured.
    expect(Object.keys(options!).filter((key) => /replay/i.test(key))).toEqual([]);
  });

  it("reads the server's settings from SENTRY_*, the environment falling back to VERCEL_ENV, and never a trace rate", () => {
    expect(serverSentrySettings({ SENTRY_DSN: "d", VERCEL_ENV: "preview", SENTRY_TRACES_SAMPLE_RATE: "0.1" })).toEqual({
      dsn: "d",
      environment: "preview",
    });
    expect(serverSentrySettings({ SENTRY_DSN: "d", SENTRY_ENVIRONMENT: "staging", VERCEL_ENV: "production" }).environment).toBe(
      "staging",
    );
    expect(serverSentrySettings({}).dsn).toBeUndefined();
  });
});

describe("startWithoutTracing", () => {
  it("removes SENTRY_TRACES_SAMPLE_RATE before the SDK reads it (naming it, not its value) and strips any rate from the client", () => {
    const env: Record<string, string | undefined> = { SENTRY_TRACES_SAMPLE_RATE: "1", SENTRY_DSN: "d" };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const clientOptions: Record<string, unknown> = { tracesSampleRate: 1, tracesSampler: () => 1, dsn: "d" };
    let seenRate: string | undefined = "unread";
    const client = startWithoutTracing(
      () => {
        seenRate = env.SENTRY_TRACES_SAMPLE_RATE;
        return { getOptions: () => clientOptions } as never;
      },
      {},
      env,
    );
    expect(client).toBeDefined();
    expect(seenRate).toBeUndefined();
    expect(env).toEqual({ SENTRY_DSN: "d" });
    expect(clientOptions).toEqual({ dsn: "d" });
    expect(warn).toHaveBeenCalledWith("SENTRY_TRACES_SAMPLE_RATE is ignored: error tracking sends errors only, never traces.");
    warn.mockRestore();
  });

  it("warns about nothing when the variable isn't set, and copes with no client", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(startWithoutTracing(() => undefined, {}, {})).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
