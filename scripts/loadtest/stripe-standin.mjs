#!/usr/bin/env node
// A stateful stand-in for the parts of Stripe's v1 API that Sheltüh's checkout calls, for load tests only
// (docs/load-testing.md). Plain Node, no dependencies beyond the app's own `stripe` package (used only to sign
// webhooks exactly as Stripe does: Stripe.webhooks.generateTestHeaderString).
//
// Why not stripe/stripe-mock: it's stateless (a retrieve returns fixture data, not the session we made, so the
// amount and metadata are wrong) and it never sends webhooks, so a payment could never be confirmed.
//
// What it does:
// - The endpoints the app calls (grep `deps.stripe()` in lib/server): Checkout Sessions (create, retrieve,
//   expire), payment intents (create, retrieve, cancel), refunds (create, retrieve), plus read-only accounts,
//   external accounts and transfers lists. Objects live in memory.
// - Stripe's idempotency: the same Idempotency-Key and parameters replay the stored answer; other parameters
//   are a 400 idempotency_error; the same key while the first request is still running is a 409.
// - Latency (STANDIN_LATENCY_MS, default 300, plus up to STANDIN_JITTER_MS) on every API answer, and Stripe's
//   rate limiting: a token bucket per endpoint (STANDIN_RATE_LIMIT requests a second, default 25, as test
//   mode; 0 = off) and optionally one across all endpoints (STANDIN_GLOBAL_RATE_LIMIT, default off), answered
//   429 rate_limit as Stripe does (the SDK raises StripeRateLimitError).
// - The buyer's side: POST /_standin/pay with {"clientSecret"} (what the payment page was given) or
//   {"orderId"}, which pays the session (or the app's payment intent), then posts the signed webhooks
//   (checkout.session.completed and the payment intent's payment_intent.succeeded, as Stripe would) to
//   STANDIN_WEBHOOK_URL after STANDIN_WEBHOOK_DELAY_MS (default 1000). Refunds post charge.refunded; expiring
//   a session posts checkout.session.expired; cancelling a payment intent posts payment_intent.canceled.
//   Failed deliveries are retried with backoff, as Stripe does (sooner). STANDIN_WEBHOOK_DUPLICATE_RATE (0–1)
//   delivers that share of events twice, to prove the webhook is idempotent.
//   STANDIN_AUTO_PAY_MS pays every session that long after it's made, with no buyer calling /_standin/pay.
// - GET /_standin/stats (counters), POST /_standin/reset.
//
// Safety:
// - Only test-mode keys are accepted (Bearer sk_test_/rk_test_); a live key is refused with a 401 and a log
//   line that never quotes it. The app itself refuses to point a live key or a production deploy here
//   (lib/server/stripe-client.ts).
// - Webhooks are never sent to sheltuh.com.au (production): refused at start.
// - Bound to 127.0.0.1 unless STANDIN_BIND says otherwise; bound anywhere else, STANDIN_CONTROL_TOKEN is
//   required and /_standin/* need `Authorization: Bearer <token>`, and STANDIN_API_KEY is required (a random
//   `sk_test_…` of 32+ characters, the preview's STRIPE_SECRET_KEY) and /v1/* accept exactly that key and no
//   other. Set on loopback too, it's enforced there as well. Both are compared in constant time.
//
// Usage: STRIPE_WEBHOOK_SECRET=whsec_test_… node scripts/loadtest/stripe-standin.mjs
// (every setting is an environment variable; see CONFIG below).

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import Stripe from "stripe";

const env = process.env;
const num = (name, fallback) => {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.error(`${name} must be a non-negative number.`);
    process.exit(1);
  }
  return value;
};

const CONFIG = {
  port: num("STANDIN_PORT", 12111),
  bind: env.STANDIN_BIND?.trim() || "127.0.0.1",
  latencyMs: num("STANDIN_LATENCY_MS", 300),
  jitterMs: num("STANDIN_JITTER_MS", 50),
  rateLimit: num("STANDIN_RATE_LIMIT", 25),
  globalRateLimit: num("STANDIN_GLOBAL_RATE_LIMIT", 0),
  webhookUrl: env.STANDIN_WEBHOOK_URL?.trim() || "http://127.0.0.1:3000/api/stripe/webhook",
  webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() ?? "",
  webhookDelayMs: num("STANDIN_WEBHOOK_DELAY_MS", 1000),
  webhookDuplicateRate: num("STANDIN_WEBHOOK_DUPLICATE_RATE", 0),
  webhookConcurrency: Math.max(1, num("STANDIN_WEBHOOK_CONCURRENCY", 50)),
  webhookTimeoutMs: num("STANDIN_WEBHOOK_TIMEOUT_MS", 30_000),
  autoPayMs: num("STANDIN_AUTO_PAY_MS", 0),
  controlToken: env.STANDIN_CONTROL_TOKEN?.trim() || "",
  // The one API key /v1/* accept when set (required beyond loopback): the app under test's STRIPE_SECRET_KEY.
  apiKey: env.STANDIN_API_KEY?.trim() || "",
  // A Vercel preview behind Deployment Protection: its bypass secret, sent with each webhook.
  webhookBypass: env.STANDIN_WEBHOOK_BYPASS?.trim() || "",
};

function refuse(message) {
  console.error(`Stripe stand-in refused to start: ${message}`);
  process.exit(1);
}
if (!CONFIG.webhookSecret) refuse("set STRIPE_WEBHOOK_SECRET (the same value the app under test has).");
let webhookHost;
try {
  webhookHost = new URL(CONFIG.webhookUrl).hostname.toLowerCase();
} catch {
  refuse("STANDIN_WEBHOOK_URL isn't a URL.");
}
if (/(^|\.)sheltuh\.com\.au$/.test(webhookHost)) refuse("STANDIN_WEBHOOK_URL points at production. Use a test copy.");
const loopback = CONFIG.bind === "127.0.0.1" || CONFIG.bind === "::1" || CONFIG.bind === "localhost";
if (!loopback && CONFIG.controlToken.length < 16) {
  refuse("bound beyond loopback, STANDIN_CONTROL_TOKEN (16+ characters) is required for /_standin/*.");
}
if (CONFIG.apiKey && !/^(sk|rk)_test_[A-Za-z0-9_]{24,}$/.test(CONFIG.apiKey)) {
  refuse("STANDIN_API_KEY must be a random test-mode key: sk_test_ (or rk_test_) and 24+ letters, digits or underscores.");
}
if (!loopback && !CONFIG.apiKey) {
  refuse(
    "bound beyond loopback, STANDIN_API_KEY is required: a random sk_test_… key (e.g. sk_test_standin_$(openssl rand -hex 24)), " +
      "the same value as the app's STRIPE_SECRET_KEY. /v1/* then accept that key only.",
  );
}

/** Whether `given` is exactly `expected`, compared in constant time (as far as the lengths allow). */
function sameSecret(given, expected) {
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
if (CONFIG.webhookDuplicateRate > 1) refuse("STANDIN_WEBHOOK_DUPLICATE_RATE is a share, 0 to 1.");

// ---------------------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------------------

let seq = 0;
const newId = (prefix) => `${prefix}_standin${(++seq).toString(36).padStart(8, "0")}${randomBytes(4).toString("hex")}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);

let sessions = new Map(); // id → session (API shape) + _private fields
let intents = new Map(); // id → payment intent
let charges = new Map(); // id → charge
let chargeByIntent = new Map(); // payment intent id → charge id
let refunds = new Map(); // id → refund
let byClientSecret = new Map(); // client secret → session or intent id
let byOrder = new Map(); // order id → [session or intent ids], newest last
let idempotency = new Map(); // key → {body, status, response} | {inflight: true, body}
let stats;

function resetStats() {
  stats = {
    startedAt: new Date().toISOString(),
    config: {
      ...CONFIG,
      webhookSecret: "(set)",
      controlToken: CONFIG.controlToken ? "(set)" : "",
      apiKey: CONFIG.apiKey ? "(set)" : "",
      webhookBypass: CONFIG.webhookBypass ? "(set)" : "",
    },
    requests: {}, // endpoint → {total, ok, clientError, rateLimited, serverError}
    rateLimited: 0,
    idempotentReplays: 0,
    idempotencyConflicts: 0,
    idempotencyMismatches: 0,
    liveKeyRefused: 0,
    wrongKeyRefused: 0,
    sessionsCreated: 0,
    intentsCreated: 0,
    paid: 0,
    payRefused: 0,
    sessionsExpired: 0,
    intentsCanceled: 0,
    refundsCreated: 0,
    refundsRefused: 0,
    webhooks: { queued: 0, delivered: 0, duplicatesSent: 0, retries: 0, failed: 0, byType: {}, byStatus: {}, latencyMs: [] },
  };
}
resetStats();

function resetState() {
  sessions = new Map();
  intents = new Map();
  charges = new Map();
  chargeByIntent = new Map();
  refunds = new Map();
  byClientSecret = new Map();
  byOrder = new Map();
  idempotency = new Map();
  resetStats();
}

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

/** Stripe's form encoding (`a[b][0][c]=v`) into nested objects; all-numeric keys become arrays. */
function decodeForm(body) {
  const root = {};
  for (const [rawKey, value] of new URLSearchParams(body)) {
    const path = rawKey.replace(/\]/g, "").split("[");
    let node = root;
    path.forEach((segment, i) => {
      if (i === path.length - 1) node[segment] = value;
      else node = node[segment] ??= {};
    });
  }
  const arrays = (value) => {
    if (!value || typeof value !== "object") return value;
    const entries = Object.entries(value).map(([k, v]) => [k, arrays(v)]);
    const numeric = entries.length > 0 && entries.every(([k], i) => k === String(i));
    return numeric ? entries.map(([, v]) => v) : Object.fromEntries(entries);
  };
  return arrays(root);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const publicView = (object) => Object.fromEntries(Object.entries(object).filter(([key]) => !key.startsWith("_")));
const stripeError = (status, type, message, code) => [status, { error: { type, message, ...(code ? { code } : {}) } }];
const notFound = (what) => stripeError(404, "invalid_request_error", `No such ${what}`, "resource_missing");

function remember(orderId, id) {
  if (!orderId) return;
  const list = byOrder.get(orderId) ?? [];
  list.push(id);
  byOrder.set(orderId, list);
}

/** Token buckets: `limit` requests a second, bursting to `limit`. */
const buckets = new Map();
function takeToken(key, limit) {
  if (!limit) return true;
  const now = Date.now();
  const bucket = buckets.get(key) ?? { tokens: limit, at: now };
  bucket.tokens = Math.min(limit, bucket.tokens + ((now - bucket.at) / 1000) * limit);
  bucket.at = now;
  buckets.set(key, bucket);
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

function count(endpoint, status) {
  const entry = (stats.requests[endpoint] ??= { total: 0, ok: 0, clientError: 0, rateLimited: 0, serverError: 0 });
  entry.total += 1;
  if (status === 429) entry.rateLimited += 1;
  else if (status >= 500) entry.serverError += 1;
  else if (status >= 400) entry.clientError += 1;
  else entry.ok += 1;
}

/** The session as of now: an open one past its expires_at has expired (and says so once, by webhook). */
function current(session) {
  if (session.status === "open" && session.expires_at <= nowSeconds()) {
    session.status = "expired";
    stats.sessionsExpired += 1;
    queueEvent("checkout.session.expired", publicView(session));
  }
  return session;
}

// ---------------------------------------------------------------------------------------------------------
// Webhooks: signed as Stripe signs them, delivered with retries and a concurrency cap.
// ---------------------------------------------------------------------------------------------------------

const deliveries = [];
let delivering = 0;

function queueEvent(type, object, delayMs = 0) {
  const event = {
    id: newId("evt"),
    object: "event",
    api_version: "2025-01-01",
    type,
    created: nowSeconds(),
    livemode: false,
    pending_webhooks: 1,
    data: { object: JSON.parse(JSON.stringify(object)) },
  };
  stats.webhooks.queued += 1;
  stats.webhooks.byType[type] = (stats.webhooks.byType[type] ?? 0) + 1;
  const copies = Math.random() < CONFIG.webhookDuplicateRate ? 2 : 1;
  if (copies === 2) stats.webhooks.duplicatesSent += 1;
  for (let i = 0; i < copies; i++) {
    setTimeout(() => {
      deliveries.push({ event, attempt: 1 });
      pump();
    }, delayMs + i * 250);
  }
}

function pump() {
  while (delivering < CONFIG.webhookConcurrency && deliveries.length > 0) {
    const job = deliveries.shift();
    delivering += 1;
    deliver(job).finally(() => {
      delivering -= 1;
      pump();
    });
  }
}

async function deliver(job) {
  const payload = JSON.stringify(job.event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: CONFIG.webhookSecret });
  const started = Date.now();
  let status = 0;
  try {
    const res = await fetch(CONFIG.webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature": signature,
        "user-agent": "Stripe/1.0 (+stand-in)",
        ...(CONFIG.webhookBypass ? { "x-vercel-protection-bypass": CONFIG.webhookBypass } : {}),
      },
      body: payload,
      signal: AbortSignal.timeout(CONFIG.webhookTimeoutMs),
    });
    status = res.status;
    await res.arrayBuffer();
  } catch {
    status = 0;
  }
  const latency = stats.webhooks.latencyMs;
  if (latency.length < 200_000) latency.push(Date.now() - started);
  stats.webhooks.byStatus[status] = (stats.webhooks.byStatus[status] ?? 0) + 1;
  if (status >= 200 && status < 300) {
    stats.webhooks.delivered += 1;
    return;
  }
  // Stripe retries for up to 3 days with backoff; here 1, 2, 4, 8 and 16 seconds.
  if (job.attempt >= 6) {
    stats.webhooks.failed += 1;
    console.error(`Webhook ${job.event.type} ${job.event.id} failed ${job.attempt} times (last status ${status}); given up.`);
    return;
  }
  stats.webhooks.retries += 1;
  setTimeout(() => {
    deliveries.push({ event: job.event, attempt: job.attempt + 1 });
    pump();
  }, 1000 * 2 ** (job.attempt - 1));
}

// ---------------------------------------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------------------------------------

function createSession(params) {
  if (params.mode !== "payment") return stripeError(400, "invalid_request_error", "mode must be payment");
  const lines = params.line_items;
  if (!Array.isArray(lines) || lines.length === 0) return stripeError(400, "invalid_request_error", "line_items is required");
  let amount = 0;
  let currency;
  for (const line of lines) {
    const unit = Number(line.price_data?.unit_amount);
    const qty = Number(line.quantity);
    if (!Number.isInteger(unit) || unit < 0 || !Number.isInteger(qty) || qty < 1) {
      return stripeError(400, "invalid_request_error", "Invalid line item");
    }
    currency ??= line.price_data?.currency;
    if (line.price_data?.currency !== currency) return stripeError(400, "invalid_request_error", "Line items must share a currency");
    amount += unit * qty;
  }
  const embedded = params.ui_mode === "embedded_page" || params.ui_mode === "embedded";
  if (embedded && (params.success_url !== undefined || params.cancel_url !== undefined)) {
    return stripeError(400, "invalid_request_error", "success_url and cancel_url can't be used with an embedded session");
  }
  if (embedded && typeof params.return_url !== "string") return stripeError(400, "invalid_request_error", "return_url is required");
  const now = nowSeconds();
  const expiresAt = params.expires_at === undefined ? now + 24 * 60 * 60 : Number(params.expires_at);
  if (!Number.isInteger(expiresAt) || expiresAt < now + 30 * 60 - 60 || expiresAt > now + 24 * 60 * 60) {
    return stripeError(400, "invalid_request_error", "expires_at must be 30 minutes to 24 hours from now", "parameter_invalid_integer");
  }
  const id = newId("cs_test");
  const clientSecret = embedded ? `${id}_secret_${randomBytes(12).toString("hex")}` : null;
  const session = {
    id,
    object: "checkout.session",
    mode: "payment",
    status: "open",
    payment_status: "unpaid",
    ui_mode: embedded ? "embedded_page" : "hosted",
    url: embedded ? null : `https://checkout.stripe.invalid/c/pay/${id}`,
    client_secret: clientSecret,
    created: now,
    expires_at: expiresAt,
    client_reference_id: params.client_reference_id ?? null,
    customer_email: params.customer_email ?? null,
    customer_details: null,
    amount_subtotal: amount,
    amount_total: amount,
    currency: currency ?? "aud",
    metadata: params.metadata ?? {},
    payment_intent: null,
    livemode: false,
    _paymentIntentData: params.payment_intent_data ?? {},
  };
  sessions.set(id, session);
  if (clientSecret) byClientSecret.set(clientSecret, id);
  remember(session.client_reference_id ?? session.metadata.orderId, id);
  stats.sessionsCreated += 1;
  if (CONFIG.autoPayMs > 0) setTimeout(() => pay(id), CONFIG.autoPayMs);
  return [200, publicView(session)];
}

function createIntent(params) {
  const amount = Number(params.amount);
  if (!Number.isInteger(amount) || amount < 50) return stripeError(400, "invalid_request_error", "amount must be at least 50", "amount_too_small");
  if (typeof params.currency !== "string") return stripeError(400, "invalid_request_error", "currency is required");
  const id = newId("pi");
  const clientSecret = `${id}_secret_${randomBytes(12).toString("hex")}`;
  const intent = {
    id,
    object: "payment_intent",
    amount,
    amount_received: 0,
    currency: params.currency,
    status: "requires_payment_method",
    client_secret: clientSecret,
    metadata: params.metadata ?? {},
    payment_method_types: params.payment_method_types ?? ["card"],
    application_fee_amount: params.application_fee_amount === undefined ? null : Number(params.application_fee_amount),
    transfer_data: params.transfer_data?.destination ? { destination: params.transfer_data.destination } : null,
    transfer_group: params.transfer_group ?? null,
    latest_charge: null,
    created: nowSeconds(),
    livemode: false,
  };
  intents.set(id, intent);
  byClientSecret.set(clientSecret, id);
  remember(intent.metadata.orderId, id);
  stats.intentsCreated += 1;
  if (CONFIG.autoPayMs > 0) setTimeout(() => pay(id), CONFIG.autoPayMs);
  return [200, intent];
}

/** The buyer completes Stripe's form: a succeeded payment intent and its charge, then the webhooks. */
function pay(id, email) {
  const now = nowSeconds();
  if (id.startsWith("cs_")) {
    const session = sessions.get(id);
    if (!session) return [404, { error: "no_such_session" }];
    current(session);
    if (session.status !== "open") {
      stats.payRefused += 1;
      return [409, { error: "session_not_open", status: session.status }];
    }
    const pid = session._paymentIntentData;
    const intent = {
      id: newId("pi"),
      object: "payment_intent",
      amount: session.amount_total,
      amount_received: session.amount_total,
      currency: session.currency,
      status: "succeeded",
      client_secret: null,
      metadata: pid.metadata ?? {},
      application_fee_amount: pid.application_fee_amount === undefined ? null : Number(pid.application_fee_amount),
      transfer_data: pid.transfer_data?.destination ? { destination: pid.transfer_data.destination } : null,
      transfer_group: pid.transfer_group ?? null,
      latest_charge: null,
      created: now,
      livemode: false,
    };
    const charge = makeCharge(intent);
    intents.set(intent.id, intent);
    session.status = "complete";
    session.payment_status = "paid";
    session.payment_intent = intent.id;
    session.customer_details = { email: email ?? session.customer_email ?? "buyer@example.com" };
    stats.paid += 1;
    queueEvent("checkout.session.completed", publicView(session), CONFIG.webhookDelayMs);
    queueEvent("payment_intent.succeeded", intent, CONFIG.webhookDelayMs);
    return [200, { paid: true, sessionId: session.id, paymentIntent: intent.id, chargeId: charge.id, amount: session.amount_total }];
  }
  const intent = intents.get(id);
  if (!intent) return [404, { error: "no_such_payment_intent" }];
  if (intent.status !== "requires_payment_method") {
    stats.payRefused += 1;
    return [409, { error: "payment_intent_not_payable", status: intent.status }];
  }
  intent.status = "succeeded";
  intent.amount_received = intent.amount;
  const charge = makeCharge(intent);
  stats.paid += 1;
  queueEvent("payment_intent.succeeded", intent, CONFIG.webhookDelayMs);
  return [200, { paid: true, paymentIntent: intent.id, chargeId: charge.id, amount: intent.amount }];
}

function makeCharge(intent) {
  const charge = {
    id: newId("ch"),
    object: "charge",
    status: "succeeded",
    paid: true,
    amount: intent.amount,
    amount_captured: intent.amount,
    amount_refunded: 0,
    refunded: false,
    disputed: false,
    currency: intent.currency,
    payment_intent: intent.id,
    transfer_data: intent.transfer_data,
    on_behalf_of: null,
    application_fee_amount: intent.application_fee_amount,
    metadata: intent.metadata,
    transfer_group: intent.transfer_group,
    created: nowSeconds(),
    livemode: false,
  };
  charges.set(charge.id, charge);
  chargeByIntent.set(intent.id, charge.id);
  intent.latest_charge = charge.id;
  return charge;
}

function createRefund(params) {
  const chargeId = params.charge ?? chargeByIntent.get(params.payment_intent);
  const charge = chargeId && charges.get(chargeId);
  if (!charge) {
    stats.refundsRefused += 1;
    return notFound("payment_intent");
  }
  const remaining = charge.amount - charge.amount_refunded;
  if (remaining <= 0) {
    stats.refundsRefused += 1;
    return stripeError(400, "invalid_request_error", "Charge has already been refunded.", "charge_already_refunded");
  }
  const amount = params.amount === undefined ? remaining : Number(params.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > remaining) {
    stats.refundsRefused += 1;
    return stripeError(400, "invalid_request_error", "Refund amount is invalid.", "amount_too_large");
  }
  const refund = {
    id: newId("re"),
    object: "refund",
    amount,
    currency: charge.currency,
    status: "succeeded",
    charge: charge.id,
    payment_intent: charge.payment_intent,
    metadata: params.metadata ?? {},
    reason: params.reason ?? null,
    created: nowSeconds(),
  };
  refunds.set(refund.id, refund);
  charge.amount_refunded += amount;
  charge.refunded = charge.amount_refunded >= charge.amount;
  stats.refundsCreated += 1;
  queueEvent("charge.refunded", charge, CONFIG.webhookDelayMs);
  return [200, refund];
}

/** One API request: [status, body]. */
function route(method, path, query, params) {
  let m;
  if (method === "POST" && path === "/v1/checkout/sessions") return createSession(params);
  if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)$/)) && method === "GET") {
    const session = sessions.get(m[1]);
    return session ? [200, publicView(current(session))] : notFound("checkout.session");
  }
  if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/)) && method === "POST") {
    const session = sessions.get(m[1]);
    if (!session) return notFound("checkout.session");
    current(session);
    if (session.status !== "open") {
      return stripeError(400, "invalid_request_error", `Only Checkout Sessions with a status in [open] can be expired. This one is ${session.status}.`);
    }
    session.status = "expired";
    stats.sessionsExpired += 1;
    queueEvent("checkout.session.expired", publicView(session), CONFIG.webhookDelayMs);
    return [200, publicView(session)];
  }
  if (method === "POST" && path === "/v1/payment_intents") return createIntent(params);
  if ((m = path.match(/^\/v1\/payment_intents\/([^/]+)$/)) && method === "GET") {
    const intent = intents.get(m[1]);
    if (!intent) return notFound("payment_intent");
    const charge = intent.latest_charge && charges.get(intent.latest_charge);
    return [200, query.getAll("expand[]").includes("latest_charge") && charge ? { ...intent, latest_charge: charge } : intent];
  }
  if ((m = path.match(/^\/v1\/payment_intents\/([^/]+)\/cancel$/)) && method === "POST") {
    const intent = intents.get(m[1]);
    if (!intent) return notFound("payment_intent");
    if (intent.status !== "requires_payment_method") {
      return stripeError(400, "invalid_request_error", `You cannot cancel this PaymentIntent because it has a status of ${intent.status}.`, "payment_intent_unexpected_state");
    }
    intent.status = "canceled";
    intent.cancellation_reason = params.cancellation_reason ?? null;
    stats.intentsCanceled += 1;
    queueEvent("payment_intent.canceled", intent, CONFIG.webhookDelayMs);
    return [200, intent];
  }
  if (method === "POST" && path === "/v1/refunds") return createRefund(params);
  if ((m = path.match(/^\/v1\/refunds\/([^/]+)$/)) && method === "GET") {
    const refund = refunds.get(m[1]);
    return refund ? [200, refund] : notFound("refund");
  }
  if ((m = path.match(/^\/v1\/accounts\/([^/]+)$/)) && method === "GET") {
    return [200, { id: m[1], object: "account", charges_enabled: true, payouts_enabled: true, details_submitted: true, requirements: { currently_due: [], disabled_reason: null } }];
  }
  if ((m = path.match(/^\/v1\/accounts\/([^/]+)\/external_accounts$/)) && method === "GET") {
    return [200, { object: "list", data: [], has_more: false, url: path }];
  }
  if (method === "GET" && path === "/v1/transfers") return [200, { object: "list", data: [], has_more: false, url: path }];
  return stripeError(404, "invalid_request_error", `Unrecognized request URL (${method}: ${path}). The stand-in implements only what the checkout calls.`);
}

/** The endpoint's name for rate limits and stats: ids replaced. */
function endpointOf(method, path) {
  return `${method} ${path.replace(/\/(cs_test|cs_live|pi|re|ch|acct|evt)_[A-Za-z0-9]+/g, "/:id")}`;
}

// ---------------------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------------------

function send(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "request-id": `req_${randomBytes(7).toString("hex")}`, ...headers });
  res.end(payload);
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function control(req, res, path, body) {
  if (CONFIG.controlToken && !sameSecret(req.headers.authorization ?? "", `Bearer ${CONFIG.controlToken}`)) {
    return send(res, 401, { error: "control token required" });
  }
  if (req.method === "GET" && path === "/_standin/stats") {
    const latency = stats.webhooks.latencyMs;
    return send(res, 200, {
      ...stats,
      objects: { sessions: sessions.size, paymentIntents: intents.size, charges: charges.size, refunds: refunds.size },
      webhooks: {
        ...stats.webhooks,
        latencyMs: undefined,
        inFlight: delivering,
        backlog: deliveries.length,
        responseMs: { p50: percentile(latency, 50), p95: percentile(latency, 95), p99: percentile(latency, 99), max: percentile(latency, 100) },
      },
    });
  }
  if (req.method === "POST" && path === "/_standin/reset") {
    resetState();
    return send(res, 200, { reset: true });
  }
  if (req.method === "POST" && path === "/_standin/pay") {
    let input;
    try {
      input = JSON.parse(body || "{}");
    } catch {
      return send(res, 400, { error: "JSON body expected" });
    }
    let id;
    if (typeof input.clientSecret === "string") id = byClientSecret.get(input.clientSecret);
    else if (typeof input.orderId === "string") id = byOrder.get(input.orderId)?.at(-1);
    else if (typeof input.id === "string") id = input.id;
    if (!id) return send(res, 404, { error: "no such checkout" });
    const [status, out] = pay(id, typeof input.email === "string" ? input.email : undefined);
    return send(res, status, out);
  }
  return send(res, 404, { error: "unknown control route" });
}

const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    handle(req, res, Buffer.concat(chunks).toString("utf8")).catch((err) => {
      console.error("Stand-in error:", err instanceof Error ? err.message : err);
      if (!res.headersSent) send(res, 500, { error: { type: "api_error", message: "stand-in failure" } });
    });
  });
});

async function handle(req, res, body) {
  const url = new URL(req.url ?? "/", "http://standin");
  const path = url.pathname;
  const method = req.method ?? "GET";
  if (path.startsWith("/_standin/")) return control(req, res, path, body);
  if (method === "GET" && path === "/healthz") return send(res, 200, { ok: true });

  const endpoint = endpointOf(method, path);
  const auth = req.headers.authorization ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) {
    count(endpoint, 401);
    if (/^(sk|rk)_live_/.test(key)) {
      stats.liveKeyRefused += 1;
      console.error("A LIVE Stripe key was sent to the stand-in: refused. Check the app's STRIPE_SECRET_KEY (the key isn't logged).");
    }
    return send(res, 401, { error: { type: "invalid_request_error", message: "The stand-in only accepts test-mode keys (sk_test_…, rk_test_…)." } });
  }
  // STANDIN_API_KEY set (always, beyond loopback): that exact key and no other.
  if (CONFIG.apiKey && !sameSecret(key, CONFIG.apiKey)) {
    stats.wrongKeyRefused += 1;
    count(endpoint, 401);
    return send(res, 401, { error: { type: "invalid_request_error", message: "Invalid API key for this stand-in (STANDIN_API_KEY)." } });
  }

  // Stripe's rate limiting answers at once, before any work.
  if (!takeToken(`endpoint:${endpoint}`, CONFIG.rateLimit) || !takeToken("global", CONFIG.globalRateLimit)) {
    stats.rateLimited += 1;
    count(endpoint, 429);
    await sleep(Math.min(CONFIG.latencyMs, 50));
    const [status, out] = stripeError(429, "invalid_request_error", "Request rate limit exceeded. (stand-in)", "rate_limit");
    return send(res, status, out);
  }

  const idemKey = method === "POST" ? (req.headers["idempotency-key"] ?? null) : null;
  const storeKey = idemKey ? `${key.slice(0, 8)}:${idemKey}` : null;
  if (storeKey) {
    const previous = idempotency.get(storeKey);
    if (previous?.inflight) {
      stats.idempotencyConflicts += 1;
      count(endpoint, 409);
      const [status, out] = stripeError(409, "idempotency_error", "There is currently another in-progress request using this Stripe idempotency key. Try again later.");
      return send(res, status, out);
    }
    if (previous) {
      await sleep(CONFIG.latencyMs);
      if (previous.body !== `${path}\n${body}`) {
        stats.idempotencyMismatches += 1;
        count(endpoint, 400);
        const [status, out] = stripeError(400, "idempotency_error", "Keys for idempotent requests can only be used with the same parameters they were first used with.");
        return send(res, status, out);
      }
      stats.idempotentReplays += 1;
      count(endpoint, previous.status);
      return send(res, previous.status, previous.response, { "idempotent-replayed": "true" });
    }
    idempotency.set(storeKey, { inflight: true });
  }

  await sleep(CONFIG.latencyMs + (CONFIG.jitterMs ? Math.random() * CONFIG.jitterMs : 0));
  let status;
  let out;
  try {
    [status, out] = route(method, path, url.searchParams, decodeForm(body));
  } catch (err) {
    [status, out] = stripeError(500, "api_error", err instanceof Error ? err.message : "stand-in failure");
  }
  // Stripe stores the outcome of anything it processed (not a 429 or a 5xx that it didn't).
  if (storeKey) {
    if (status < 500) idempotency.set(storeKey, { body: `${path}\n${body}`, status, response: out });
    else idempotency.delete(storeKey);
  }
  count(endpoint, status);
  return send(res, status, out);
}

// Sessions past expires_at say so (checkout.session.expired) even if nobody reads them.
setInterval(() => {
  for (const session of sessions.values()) current(session);
}, 30_000).unref();

server.keepAliveTimeout = 65_000;
server.listen(CONFIG.port, CONFIG.bind, () => {
  console.log(
    `Stripe stand-in on http://${CONFIG.bind}:${CONFIG.port} · latency ${CONFIG.latencyMs}ms (+${CONFIG.jitterMs}) · ` +
      `rate limit ${CONFIG.rateLimit || "off"}/s per endpoint, ${CONFIG.globalRateLimit || "off"}/s overall · ` +
      `webhooks → ${CONFIG.webhookUrl} after ${CONFIG.webhookDelayMs}ms` +
      ` · API key ${CONFIG.apiKey ? "STANDIN_API_KEY only" : "any sk_test_ (loopback only)"}` +
      (CONFIG.webhookDuplicateRate ? ` (${Math.round(CONFIG.webhookDuplicateRate * 100)}% sent twice)` : "") +
      (CONFIG.autoPayMs ? ` · auto-pay after ${CONFIG.autoPayMs}ms` : ""),
  );
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
