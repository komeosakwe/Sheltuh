import type { Breadcrumb, Event } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { DEFAULT_TRACES_SAMPLE_RATE, parseSampleRate, sentryOptions, serverSentrySettings } from "@/lib/sentry/options";
import { redactText, scrubBreadcrumb, scrubEvent, stripUrl } from "@/lib/sentry/scrub";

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

  it("keeps the trace ids and the error's type, and doesn't change the original", () => {
    const event = scrubEvent(raw);
    expect(event.contexts?.trace).toEqual(raw.contexts?.trace);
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

  it("scrubs a transaction's name and its spans' descriptions and data", () => {
    const event = scrubEvent({
      type: "transaction",
      transaction: `GET /checkout/success?session_id=${ORDER_ID}`,
      spans: [
        {
          span_id: "a",
          trace_id: "b",
          start_timestamp: 0,
          status: "ok",
          description: `POST https://api.stripe.com/v1/payment_intents?customer_email=fan@example.com`,
          data: { "http.query": `?token=${LINK_TOKEN}`, "db.statement": "select 1 where email = $1" },
        },
      ],
    } as Event);
    expect(event.transaction).toBe("GET /checkout/success");
    expect(event.spans?.[0].description).toBe("POST https://api.stripe.com/v1/payment_intents");
    expectClean(event);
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
    expect(sentryOptions({ dsn: undefined, environment: undefined, tracesSampleRate: undefined })).toBeUndefined();
    expect(sentryOptions({ dsn: "   ", environment: "production", tracesSampleRate: "1" })).toBeUndefined();
  });

  it("with a DSN: no default PII, the scrubber on every event, transaction and breadcrumb, no local variables, a low trace rate", () => {
    const options = sentryOptions({ dsn: " https://k@o1.ingest.sentry.io/2 ", environment: undefined, tracesSampleRate: undefined });
    expect(options).toMatchObject({
      dsn: "https://k@o1.ingest.sentry.io/2",
      environment: "production",
      sendDefaultPii: false,
      includeLocalVariables: false,
      tracesSampleRate: DEFAULT_TRACES_SAMPLE_RATE,
      beforeSend: scrubEvent,
      beforeSendTransaction: scrubEvent,
      beforeBreadcrumb: scrubBreadcrumb,
    });
    expect(DEFAULT_TRACES_SAMPLE_RATE).toBe(0.05);
    // No session replay is ever configured.
    expect(Object.keys(options!).filter((key) => /replay/i.test(key))).toEqual([]);
  });

  it("takes the trace rate from the environment, only from 0 to 1", () => {
    expect(parseSampleRate("0.2")).toBe(0.2);
    expect(parseSampleRate("0")).toBe(0);
    expect(parseSampleRate("1")).toBe(1);
    expect(parseSampleRate("2")).toBe(0.05);
    expect(parseSampleRate("-0.1")).toBe(0.05);
    expect(parseSampleRate("lots")).toBe(0.05);
    expect(parseSampleRate("")).toBe(0.05);
  });

  it("reads the server's settings from SENTRY_*, the environment falling back to VERCEL_ENV", () => {
    expect(serverSentrySettings({ SENTRY_DSN: "d", VERCEL_ENV: "preview", SENTRY_TRACES_SAMPLE_RATE: "0.1" })).toEqual({
      dsn: "d",
      environment: "preview",
      tracesSampleRate: "0.1",
    });
    expect(serverSentrySettings({ SENTRY_DSN: "d", SENTRY_ENVIRONMENT: "staging", VERCEL_ENV: "production" }).environment).toBe(
      "staging",
    );
    expect(serverSentrySettings({}).dsn).toBeUndefined();
  });
});
