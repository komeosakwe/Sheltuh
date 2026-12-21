// k6: an on-sale rush on one event's general admission checkout (docs/load-testing.md).
//
// Each virtual user is one guest buyer (checkout needs no account) arriving in the first ARRIVAL_SECONDS:
//   1. POST /api/events/{EVENT_ID}/checkout with an Idempotency-Key, retried as our client does
//      (lib/checkout-attempt-runner.ts: in-progress 409 after Retry-After, a 503 once, then the buyer presses
//      again with the same key); some buyers double-click (the same key twice at once);
//   2. GET …/payment (the payment page: Stripe's session is read, its client secret handed over);
//   3. a few seconds on Stripe's form, then the Stripe stand-in "pays" (POST /_standin/pay with the client
//      secret) and posts the signed webhook to the app; some buyers abandon instead;
//   4. polls GET /api/orders/by-session/{orderId} every 2 s as the confirmation page does, until it's settled.
//
// It never talks to Stripe: run it only against a copy whose STRIPE_API_HOST points at the stand-in
// (scripts/loadtest/stripe-standin.mjs). Never production. Before any buyer starts, setup() proves it: one
// warm-up checkout must raise the stand-in's own count of sessions (GET /_standin/stats), or the run stops with
// nothing more sent (an app talking to real Stripe would make its session there instead). PAY_MODE=none (a small
// run against real Stripe test mode, no stand-in) skips that check but needs REAL_STRIPE_TEST_MODE=small and stays
// at or under 10 buyers a second (uniform arrival).
//
// Profiles: PROFILE=rush100 | rush500 | rush1000 | rush2000 (or BUYERS=n).
// Required: EVENT_ID. Optional: BASE_URL (http://127.0.0.1:3000), STANDIN_URL (http://127.0.0.1:12111),
// STANDIN_TOKEN, TICKET_TYPE_ID (ga), CAPACITY (300, for the oversell check), ARRIVAL_SECONDS (60),
// ARRIVAL (spike | uniform), PAY_THINK_MIN / PAY_THINK_MAX seconds on Stripe's form (3 / 12), ABANDON_RATE
// (0.05), DOUBLE_CLICK_RATE (0.05), SHARED_IPS (0: every buyer its own address; n: buyers share n
// addresses, as on venue wifi), PAYMENT_UI (web | payment_sheet), PAY_MODE (standin | none: stop at the
// payment page, for a small run against real Stripe test mode), VERCEL_BYPASS (a preview's protection bypass
// secret, sent as x-vercel-protection-bypass), SUMMARY_JSON (a path for the summary).
// PAYMENT_UI=payment_sheet: the app's checkout needs a signed-in member with a verified email buying for that
// email, so APP_ACCESS_TOKEN (their Supabase access token, sent as Authorization: Bearer) and APP_BUYER_EMAIL
// (their email) are required. One account has one open app checkout at a time and starts at most 5 an hour, so
// with one token only a handful of buyers get through: the rest are 429s (counted as busy) by design.

import { check, sleep } from "k6";
import exec from "k6/execution";
import http from "k6/http";
import { randomBytes } from "k6/crypto";
import { Counter, Trend } from "k6/metrics";

const PROFILES = { rush100: 100, rush500: 500, rush1000: 1000, rush2000: 2000 };
const env = (name, fallback) => (__ENV[name] !== undefined && __ENV[name] !== "" ? __ENV[name] : fallback);
const BUYERS = Number(env("BUYERS", PROFILES[env("PROFILE", "rush100")] ?? 100));
const BASE_URL = env("BASE_URL", "http://127.0.0.1:3000").replace(/\/+$/, "");
const STANDIN_URL = env("STANDIN_URL", "http://127.0.0.1:12111").replace(/\/+$/, "");
const STANDIN_TOKEN = env("STANDIN_TOKEN", "");
const EVENT_ID = env("EVENT_ID", "");
const TICKET_TYPE_ID = env("TICKET_TYPE_ID", "ga");
const CAPACITY = Number(env("CAPACITY", 300));
const ARRIVAL_SECONDS = Number(env("ARRIVAL_SECONDS", 60));
const ARRIVAL = env("ARRIVAL", "spike");
const PAY_THINK_MIN = Number(env("PAY_THINK_MIN", 3));
const PAY_THINK_MAX = Number(env("PAY_THINK_MAX", 12));
const ABANDON_RATE = Number(env("ABANDON_RATE", 0.05));
const DOUBLE_CLICK_RATE = Number(env("DOUBLE_CLICK_RATE", 0.05));
const SHARED_IPS = Number(env("SHARED_IPS", 0));
const PAYMENT_UI = env("PAYMENT_UI", "web");
const PAY_MODE = env("PAY_MODE", "standin");
const VERCEL_BYPASS = env("VERCEL_BYPASS", "");
const APP_ACCESS_TOKEN = env("APP_ACCESS_TOKEN", "");
const APP_BUYER_EMAIL = env("APP_BUYER_EMAIL", "");
const REAL_STRIPE_TEST_MODE = env("REAL_STRIPE_TEST_MODE", "");
const appHeaders = (headers) => (VERCEL_BYPASS ? { ...headers, "x-vercel-protection-bypass": VERCEL_BYPASS } : headers);
// The confirmation page: every 2 s, a payment check after the 2nd pending answer, "still processing" after 12.
const POLL_INTERVAL_S = 2;
const UI_POLLS = 12;
const MEASURE_POLLS = 60; // keeps polling (2 minutes) after the page would give up, to measure late confirmations

if (!EVENT_ID) throw new Error("Set EVENT_ID (node scripts/loadtest/db.mjs seed prints one).");
if (PAY_MODE !== "standin" && PAY_MODE !== "none") throw new Error("PAY_MODE is standin or none.");
if (/sheltuh\.com\.au/i.test(BASE_URL)) throw new Error("Refusing to load-test production. Use a local or preview copy.");
if (PAYMENT_UI !== "web" && PAYMENT_UI !== "payment_sheet") throw new Error("PAYMENT_UI is web or payment_sheet.");
if (PAYMENT_UI === "payment_sheet" && (!APP_ACCESS_TOKEN || !APP_BUYER_EMAIL)) {
  throw new Error("PAYMENT_UI=payment_sheet needs APP_ACCESS_TOKEN and APP_BUYER_EMAIL (a signed-in test account with a verified email).");
}
if (PAY_MODE === "none") {
  // Real Stripe test mode: no stand-in to prove anything against, so an explicit, small run only.
  if (REAL_STRIPE_TEST_MODE !== "small") throw new Error("PAY_MODE=none talks to real Stripe test mode: set REAL_STRIPE_TEST_MODE=small to confirm.");
  if (ARRIVAL !== "uniform" || BUYERS / ARRIVAL_SECONDS > 10) {
    throw new Error("PAY_MODE=none: ARRIVAL=uniform and at most 10 buyers a second (BUYERS / ARRIVAL_SECONDS), under Stripe's test-mode limit.");
  }
}

export const options = {
  scenarios: {
    rush: {
      executor: "per-vu-iterations",
      vus: BUYERS,
      iterations: 1,
      maxDuration: `${ARRIVAL_SECONDS + 600}s`,
    },
  },
  thresholds: {
    // Never more tickets than the event has, never a duplicate order or ticket.
    paid_tickets: [`count<=${CAPACITY}`],
    duplicate_orders: ["count==0"],
    wrong_ticket_count: ["count==0"],
  },
  summaryTrendStats: ["min", "med", "p(90)", "p(95)", "p(99)", "max"],
  noConnectionReuse: false,
};

// Outcomes: every buyer ends in exactly one.
const outcome = {
  paid: new Counter("outcome_paid"),
  soldOutAtCheckout: new Counter("outcome_sold_out_at_checkout"),
  soldOutAtPayment: new Counter("outcome_sold_out_at_payment"),
  chargedThenRefunded: new Counter("outcome_charged_then_refunded"),
  abandoned: new Counter("outcome_abandoned"),
  stoppedAtPayment: new Counter("outcome_stopped_at_payment"),
  busy: new Counter("outcome_gave_up_busy"),
  failed: new Counter("outcome_failed"),
  confirmTimeout: new Counter("outcome_confirm_timeout"),
  error: new Counter("outcome_error"),
};
const busy429 = new Counter("busy_429");
const busy503 = new Counter("busy_503");
const http5xx = new Counter("http_5xx");
const inProgressRetries = new Counter("in_progress_retries");
const paidTickets = new Counter("paid_tickets");
const duplicateOrders = new Counter("duplicate_orders");
const wrongTicketCount = new Counter("wrong_ticket_count");
const replays = new Counter("idempotent_replays");
const doubleClicks = new Counter("double_clicks");
const confirmedAfterUiGaveUp = new Counter("confirmed_after_page_gave_up");
const checkoutMs = new Trend("checkout_start_ms", true);
const paymentPageMs = new Trend("payment_page_ms", true);
const confirmAfterPayMs = new Trend("confirm_after_pay_ms", true);
const timeToTicketMs = new Trend("time_to_ticket_ms", true);

function uuidv4() {
  const b = new Uint8Array(randomBytes(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A documentation-range (198.18.0.0/15, for benchmarks) address per buyer, or per group of buyers. */
function buyerIp(n) {
  const i = SHARED_IPS > 0 ? n % SHARED_IPS : n;
  return `198.${18 + ((i >> 16) & 1)}.${(i >> 8) & 255}.${i & 255}`;
}

/** The buyer's identity in the checkout: their own guest email, or (PAYMENT_UI=payment_sheet) the signed-in account's. */
function buyerEmail(n) {
  return PAYMENT_UI === "payment_sheet" ? APP_BUYER_EMAIL : `buyer-${n}@example.com`;
}

/** The app's checkout request headers (with the account's token for the payment sheet). */
function checkoutHeaders(ip, key) {
  return appHeaders({
    "content-type": "application/json",
    "idempotency-key": key,
    "x-forwarded-for": ip,
    ...(PAYMENT_UI === "payment_sheet" ? { authorization: `Bearer ${APP_ACCESS_TOKEN}` } : {}),
  });
}

function standinHeaders() {
  return { "content-type": "application/json", ...(STANDIN_TOKEN ? { authorization: `Bearer ${STANDIN_TOKEN}` } : {}) };
}

/** Sessions plus payment intents the stand-in has made since its last reset. */
function standinMade() {
  const res = http.get(`${STANDIN_URL}/_standin/stats`, { headers: standinHeaders(), tags: { name: "standin_stats" } });
  if (res.status !== 200) throw new Error(`The stand-in's stats didn't answer (HTTP ${res.status}) at ${STANDIN_URL}: refused.`);
  const stats = json(res);
  return (Number(stats.sessionsCreated) || 0) + (Number(stats.intentsCreated) || 0);
}

/**
 * The positive check, once before any buyer: a warm-up checkout must make its session (or payment intent) on
 * this stand-in. Otherwise the app's Stripe client points elsewhere (real Stripe, above all) and the run stops
 * here, nothing more sent. The warm-up order is cancelled (Back), so it holds nothing.
 */
export function setup() {
  if (PAY_MODE === "none") return;
  const before = standinMade();
  const body = JSON.stringify({
    lineItems: [{ ticketTypeId: TICKET_TYPE_ID, quantity: 1 }],
    buyerEmail: PAYMENT_UI === "payment_sheet" ? APP_BUYER_EMAIL : "warmup@example.com",
    buyerName: "Warm Up",
    ...(PAYMENT_UI === "payment_sheet" ? { paymentUi: "payment_sheet" } : {}),
  });
  const headers = checkoutHeaders("198.19.255.253", uuidv4());
  const res = http.post(`${BASE_URL}/api/events/${EVENT_ID}/checkout`, body, { headers, tags: { name: "warmup" } });
  const after = standinMade();
  if (res.status !== 201 || after <= before) {
    throw new Error(
      `Warm-up checkout: HTTP ${res.status}, stand-in sessions ${before} -> ${after}. REFUSED: the app didn't make its ` +
        `Stripe session on the stand-in at ${STANDIN_URL} (its STRIPE_API_HOST may point elsewhere). No buyer was started.`,
    );
  }
  const orderId = json(res).orderId;
  if (orderId) http.post(`${BASE_URL}/api/orders/by-session/${orderId}/cancel`, null, { headers, tags: { name: "warmup" } });
}

/** 1 ticket 40%, 2 40%, 3 10%, 4 10%: about 1.9 a buyer. */
function quantity() {
  const r = Math.random();
  return r < 0.4 ? 1 : r < 0.8 ? 2 : r < 0.9 ? 3 : 4;
}

/** Arrival in the first ARRIVAL_SECONDS: "spike" front-loads it (most buyers in the first few seconds). */
function arrivalDelay() {
  const u = Math.random();
  return ARRIVAL === "uniform" ? u * ARRIVAL_SECONDS : u * u * u * ARRIVAL_SECONDS;
}

function json(res) {
  try {
    return res.json() ?? {};
  } catch {
    return {};
  }
}

function track(res) {
  if (res.status === 429) busy429.add(1);
  if (res.status === 503) busy503.add(1);
  if (res.status >= 500) http5xx.add(1);
}

const SOLD_OUT = /sold out|left\.|aren't that many/i;

/** One checkout request (or a double click: two at once), with our client's retries. */
function startCheckout(headers, body, doubleClick) {
  let transientRetried = false;
  let presses = 1;
  let waitedMs = 0;
  let inProgress = 0;
  for (;;) {
    let res;
    let inBatch = false;
    if (doubleClick && presses === 1) {
      inBatch = true;
      const req = { method: "POST", url: `${BASE_URL}/api/events/${EVENT_ID}/checkout`, body, params: { headers, tags: { name: "checkout" } } };
      const both = http.batch([req, req]);
      doubleClicks.add(1);
      both.forEach(track);
      for (const r of both) {
        if (r.headers["Idempotent-Replayed"] === "true") replays.add(1);
        if (r.status === 409 && json(r).code === "checkout_in_progress") inProgressRetries.add(1);
      }
      const made = both.filter((r) => r.status === 201 || r.status === 200).map((r) => json(r).orderId);
      if (made.length === 2 && made[0] !== made[1]) duplicateOrders.add(1);
      // The page shares one request between clicks, so either answer is the buyer's; prefer a success.
      res = both.find((r) => r.status === 201 || r.status === 200) ?? both[0];
      doubleClick = false;
    } else {
      res = http.post(`${BASE_URL}/api/events/${EVENT_ID}/checkout`, body, { headers, tags: { name: "checkout" } });
      track(res);
    }
    const data = json(res);
    if (res.status === 201 || res.status === 200) {
      if (!inBatch && res.headers["Idempotent-Replayed"] === "true") replays.add(1);
      return { ok: true, orderId: data.orderId };
    }
    if (res.status === 409 && data.code === "checkout_in_progress" && inProgress < 20 && waitedMs < 35_000) {
      inProgress += 1;
      inProgressRetries.add(1);
      const wait = Math.min((Number(data.retryAfterSeconds) || 1) * 1000, 5000, 35_000 - waitedMs);
      waitedMs += wait;
      sleep(wait / 1000);
      continue;
    }
    if ((res.status === 0 || res.status === 503) && !transientRetried) {
      transientRetried = true;
      sleep(1);
      continue;
    }
    // The page shows the error; a buyer presses again (same key: a 5xx keeps it), twice at most.
    if ((res.status === 0 || res.status >= 500) && presses < 3) {
      presses += 1;
      transientRetried = false;
      sleep(3);
      continue;
    }
    if (res.status === 409 && !data.code && SOLD_OUT.test(String(data.error ?? ""))) return { ok: false, outcome: "soldOutAtCheckout" };
    if (res.status === 429 || res.status === 503 || res.status === 0) return { ok: false, outcome: "busy" };
    return { ok: false, outcome: "error", status: res.status, code: data.code };
  }
}

/** The payment page's read, reloaded by the buyer (up to 3 times) when it's busy. */
function paymentPage(orderId, headers) {
  for (let attempt = 1; ; attempt++) {
    const res = http.get(`${BASE_URL}/api/orders/by-session/${orderId}/payment`, { headers, tags: { name: "payment_page" } });
    track(res);
    if (res.status === 200) return json(res);
    if (attempt >= 3) return { status: "busy", http: res.status };
    sleep(2);
  }
}

export default function buyer() {
  const n = exec.vu.idInTest;
  const ip = buyerIp(n);
  const qty = quantity();
  sleep(arrivalDelay());

  const started = Date.now();
  const headers = checkoutHeaders(ip, uuidv4());
  const body = JSON.stringify({
    lineItems: [{ ticketTypeId: TICKET_TYPE_ID, quantity: qty }],
    buyerEmail: buyerEmail(n),
    buyerName: `Load Buyer ${n}`,
    ...(PAYMENT_UI === "payment_sheet" ? { paymentUi: "payment_sheet" } : {}),
  });
  const made = startCheckout(headers, body, Math.random() < DOUBLE_CLICK_RATE);
  checkoutMs.add(Date.now() - started);
  if (!made.ok) {
    outcome[made.outcome].add(1);
    if (made.outcome === "error") console.warn(`buyer ${n}: checkout ${made.status} ${made.code ?? ""}`);
    return;
  }
  const orderId = made.orderId;
  const readHeaders = appHeaders({ "x-forwarded-for": ip });

  const pageStarted = Date.now();
  const page = paymentPage(orderId, readHeaders);
  paymentPageMs.add(Date.now() - pageStarted);
  if (page.status === "sold_out") return outcome.soldOutAtPayment.add(1);
  if (page.status === "busy") return outcome.busy.add(1);
  if (page.status !== "open" || !page.clientSecret) {
    console.warn(`buyer ${n}: payment page ${page.status} ${page.reason ?? ""}`);
    return outcome.error.add(1);
  }

  // PAY_MODE=none (real Stripe test mode): nothing can pay Stripe's real form from here.
  if (PAY_MODE === "none") return outcome.stoppedAtPayment.add(1);
  // On Stripe's form.
  const think = PAY_THINK_MIN + Math.random() * Math.max(0, PAY_THINK_MAX - PAY_THINK_MIN);
  sleep(think);
  if (Math.random() < ABANDON_RATE) return outcome.abandoned.add(1);
  const paid = http.post(`${STANDIN_URL}/_standin/pay`, JSON.stringify({ clientSecret: page.clientSecret, email: buyerEmail(n) }), {
    headers: standinHeaders(),
    tags: { name: "standin_pay" },
  });
  if (paid.status !== 200) {
    console.warn(`buyer ${n}: stand-in refused the payment (${paid.status})`);
    return outcome.error.add(1);
  }
  const paidAt = Date.now();

  // The confirmation page.
  for (let poll = 1; poll <= MEASURE_POLLS; poll++) {
    sleep(POLL_INTERVAL_S);
    const res = http.get(`${BASE_URL}/api/orders/by-session/${orderId}`, { headers: readHeaders, tags: { name: "confirmation" } });
    track(res);
    if (res.status !== 200) continue;
    const order = json(res);
    if (order.status === "pending") {
      if (poll === 2) paymentPage(orderId, readHeaders); // the page's one payment check
      continue;
    }
    if (order.status === "paid") {
      const tickets = Array.isArray(order.tickets) ? order.tickets.length : 0;
      paidTickets.add(tickets);
      if (tickets !== qty) wrongTicketCount.add(1);
      confirmAfterPayMs.add(Date.now() - paidAt);
      // The buyer's own wait: everything but the time they spent on Stripe's form.
      timeToTicketMs.add(Date.now() - started - think * 1000);
      if (poll > UI_POLLS) confirmedAfterUiGaveUp.add(1);
      check(order, { "paid order has its tickets": () => tickets === qty });
      return outcome.paid.add(1);
    }
    if (order.status === "oversold_refund_required" || order.status === "refunded") return outcome.chargedThenRefunded.add(1);
    return outcome.failed.add(1);
  }
  outcome.confirmTimeout.add(1);
}

function count(data, name) {
  return data.metrics[name]?.values?.count ?? 0;
}
function trend(data, name) {
  const v = data.metrics[name]?.values;
  return v ? { p50: Math.round(v.med), p95: Math.round(v["p(95)"]), p99: Math.round(v["p(99)"]), max: Math.round(v.max) } : null;
}

// The stand-in's own counters (rate-limited calls per endpoint, webhooks) and the database checks are read by
// scripts/loadtest/run.sh after the run, not here.
export function handleSummary(data) {
  const durationS = data.state.testRunDurationMs / 1000;
  const summary = {
    buyers: BUYERS,
    capacity: CAPACITY,
    arrival: `${ARRIVAL} over ${ARRIVAL_SECONDS}s`,
    runSeconds: Math.round(durationS),
    outcomes: {
      paid: count(data, "outcome_paid"),
      soldOutAtCheckout: count(data, "outcome_sold_out_at_checkout"),
      soldOutAtPayment: count(data, "outcome_sold_out_at_payment"),
      chargedThenRefunded: count(data, "outcome_charged_then_refunded"),
      abandoned: count(data, "outcome_abandoned"),
      stoppedAtPayment: count(data, "outcome_stopped_at_payment"),
      gaveUpBusy: count(data, "outcome_gave_up_busy"),
      failed: count(data, "outcome_failed"),
      confirmTimeout: count(data, "outcome_confirm_timeout"),
      error: count(data, "outcome_error"),
    },
    paidTickets: count(data, "paid_tickets"),
    oversell: Math.max(0, count(data, "paid_tickets") - CAPACITY),
    duplicateOrders: count(data, "duplicate_orders"),
    wrongTicketCount: count(data, "wrong_ticket_count"),
    busy: { http429: count(data, "busy_429"), http503: count(data, "busy_503"), http5xx: count(data, "http_5xx") },
    doubleClicks: count(data, "double_clicks"),
    inProgressAnswers: count(data, "in_progress_retries"),
    idempotentReplays: count(data, "idempotent_replays"),
    confirmedAfterPageGaveUp: count(data, "confirmed_after_page_gave_up"),
    httpRequests: count(data, "http_reqs"),
    httpRequestsPerSecond: Math.round((count(data, "http_reqs") / durationS) * 10) / 10,
    ms: {
      checkoutStart: trend(data, "checkout_start_ms"),
      paymentPage: trend(data, "payment_page_ms"),
      confirmAfterPay: trend(data, "confirm_after_pay_ms"),
      timeToTicket: trend(data, "time_to_ticket_ms"),
    },
  };
  const text = `\n${JSON.stringify(summary, null, 2)}\n`;
  const out = { stdout: text };
  if (__ENV.SUMMARY_JSON) out[__ENV.SUMMARY_JSON] = JSON.stringify({ summary, k6: data.metrics }, null, 2);
  return out;
}
