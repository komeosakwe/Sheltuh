import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminHostPlan, HostPlan } from "@/lib/api/types";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import { addDays, melbourneDateOf } from "@/lib/server/analytics-range";
import { proBillingFromEnv } from "@/lib/server/deps";
import { adminListOrganisers, adminSuspendOrganiser } from "@/lib/server/handlers/admin";
import {
  adminEndFreePro,
  adminGetHostPlan,
  adminGiveFreePro,
  getMyPlan,
  openBillingPortal,
  PRO_BILLING_LIMIT,
  startProCheckout,
} from "@/lib/server/handlers/host-plan";
import { getEventInsights } from "@/lib/server/handlers/insights";
import { stripeWebhook } from "@/lib/server/handlers/orders";
import { syncHostPlan } from "@/lib/server/pro-billing";
import type { EventRecord } from "@/lib/server/types";
import { type FakeSubscription, OPS_ALERT_EMAIL, SITE_URL, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The host's plan (docs/architecture.md, "Pro plan"): free access from an
 * admin, Pro by subscription, and Stripe's events about one, in any order and
 * any number of times.
 */

const PRICE = "price_test_pro";
const DAY = 24 * 60 * 60;

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let host: { token: string; userId: string; organiserId: string };
let event: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  admin = await signUpAdmin(api);
  host = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, host, admin);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const plan = async (token = host.token) => (await api.call(getMyPlan, { token })).body as HostPlan;
const insights = () => api.call(getEventInsights, { token: host.token, params: { eventId: event.eventId } });
const today = () => melbourneDateOf();
const inDays = (days: number) => addDays(today(), days);

const give = (body: unknown, token = admin.token, organiserId = host.organiserId) =>
  api.call(adminGiveFreePro, { token, params: { organiserId }, body });
const end = (body: unknown, token = admin.token, organiserId = host.organiserId) =>
  api.call(adminEndFreePro, { token, params: { organiserId }, body });

const FREE_PLAN = {
  plan: "free",
  access: null,
  subscription: null,
  billing: { available: false, canManage: false, priceCents: PRO_PRICE_CENTS },
};

async function log() {
  const res = await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved" } });
  const row = res.body.items.find((o: { organiserId: string }) => o.organiserId === host.organiserId);
  return row.recentEdits.filter((e: { changes: Record<string, unknown> }) => "proAccess" in e.changes);
}

describe("with nothing switched on", () => {
  it("every host is on Free, with nothing to buy or manage, and the reports are 402", async () => {
    expect(await plan()).toEqual(FREE_PLAN);
    const res = await insights();
    expect([res.status, res.body.code]).toEqual([402, "pro_required"]);
  });

  it("buying is a 404, and so is managing; Stripe is never asked", async () => {
    const checkout = await api.call(startProCheckout, { token: host.token, method: "POST" });
    expect([checkout.status, checkout.body.code]).toEqual([404, "billing_off"]);
    const portal = await api.call(openBillingPortal, { token: host.token, method: "POST" });
    expect([portal.status, portal.body.code]).toEqual([404, "no_billing_account"]);
    expect(api.stripe.customers.create).not.toHaveBeenCalled();
    expect(api.stripe.prices.retrieve).not.toHaveBeenCalled();
  });

  it("needs PRO_BILLING=1, a price id and a Stripe key whose payments count", () => {
    const on = { PRO_BILLING: "1", STRIPE_PRO_PRICE_ID: " price_123 ", STRIPE_SECRET_KEY: "sk_live_x", VERCEL_ENV: "production" };
    expect(proBillingFromEnv(on)).toEqual({ priceId: "price_123" });
    for (const off of [
      {},
      { ...on, PRO_BILLING: undefined },
      { ...on, PRO_BILLING: "true" },
      { ...on, STRIPE_PRO_PRICE_ID: undefined },
      { ...on, STRIPE_PRO_PRICE_ID: "prod_123" },
      { ...on, STRIPE_SECRET_KEY: undefined },
      { ...on, STRIPE_SECRET_KEY: "sk_test_x" },
    ]) {
      expect(proBillingFromEnv(off)).toBeUndefined();
    }
    expect(proBillingFromEnv({ ...on, STRIPE_SECRET_KEY: "sk_test_x", VERCEL_ENV: "preview" })).toEqual({ priceId: "price_123" });
  });
});

describe("who can ask", () => {
  it("the plan: 401 signed out, 404 without an organiser", async () => {
    expect((await api.call(getMyPlan)).status).toBe(401);
    expect((await api.call(getMyPlan, { token: (await api.signUp()).token })).status).toBe(404);
  });

  it("free access is an admin's to see, give and end", async () => {
    const body = { until: inDays(30), reason: "Trial host" };
    for (const [token, status] of [[undefined, 401], [host.token, 403]] as const) {
      const params = { organiserId: host.organiserId };
      expect((await api.call(adminGetHostPlan, { token, params })).status).toBe(status);
      expect((await api.call(adminGiveFreePro, { token, params, body })).status).toBe(status);
      expect((await api.call(adminEndFreePro, { token, params, body })).status).toBe(status);
    }
    expect((await plan()).plan).toBe("free");
  });
});

describe("free access from an admin", () => {
  it("gives Pro up to the end of its last day in Melbourne, and is logged with the reason", async () => {
    const until = inDays(30);
    const res = await give({ until, reason: "Trial host" });
    expect(res.status).toBe(200);
    const body = res.body as AdminHostPlan;
    expect(body).toMatchObject({ plan: "pro", access: { source: "complimentary" }, freeAccess: { until, reason: "Trial host" } });
    expect(melbourneDateOf(body.access!.until!)).toBe(until);
    expect(melbourneDateOf(new Date(Date.parse(body.access!.until!) + 1))).toBe(addDays(until, 1));

    // The host sees that they have it and until when, never the admin's reason.
    const own = await plan();
    expect(own).toEqual({ ...FREE_PLAN, plan: "pro", access: body.access });
    expect((await insights()).status).toBe(200);
    expect(await log()).toEqual([
      expect.objectContaining({ kind: "profile_edit", byStaff: true, reason: "Trial host", changes: { proAccess: { old: null, new: until } } }),
    ]);
  });

  it("is replaced by the next, kept as a record, and the same again changes nothing", async () => {
    await give({ until: inDays(30), reason: "Trial host" });
    await give({ until: inDays(30), reason: "Trial host" });
    const res = await give({ until: inDays(60), reason: "Longer trial" });
    expect(res.body.freeAccess.until).toBe(inDays(60));
    const entries = await log();
    expect(entries.map((e: { changes: unknown }) => e.changes)).toEqual([
      { proAccess: { old: inDays(30), new: inDays(60) } },
      { proAccess: { old: null, new: inDays(30) } },
    ]);
    const rows = await api.db.query(
      `select until::text as until, granted_by, ended_by, ended_at is null as open from private.host_plan_comps order by created_at`,
    );
    expect(rows).toEqual([
      { until: inDays(30), granted_by: admin.userId, ended_by: admin.userId, open: false },
      { until: inDays(60), granted_by: admin.userId, ended_by: null, open: true },
    ]);
  });

  it("ends when an admin ends it, once, and by itself when its last day is over", async () => {
    await give({ until: inDays(30), reason: "Trial host" });
    const ended = await end({ reason: "Trial over" });
    expect(ended.body).toMatchObject({ plan: "free", access: null, freeAccess: null });
    expect((await insights()).status).toBe(402);
    expect((await end({ reason: "Trial over" })).status).toBe(200);
    expect(await log()).toHaveLength(2);

    await give({ until: inDays(1), reason: "Again" });
    await api.db.query(
      `update private.host_plan_comps set created_at = now() - interval '3 days', ends_at = now() - interval '1 second' where ended_at is null`,
    );
    expect((await plan()).plan).toBe("free");
    // A new one after it says it started from none.
    await give({ until: inDays(5), reason: "Third" });
    expect((await log())[0].changes).toEqual({ proAccess: { old: null, new: inDays(5) } });
  });

  it("two admins giving it at once leave one running", async () => {
    const results = await Promise.all([1, 2, 3].map((d) => give({ until: inDays(d), reason: `Trial ${d}` })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const [{ open }] = await api.db.query<{ open: number }>(`select count(*)::int as open from private.host_plan_comps where ended_at is null`);
    expect(open).toBe(1);
  });

  it("refuses a bad date or reason, an unknown organiser and one that isn't approved", async () => {
    for (const until of [undefined, "", "2027-02-30", "31/03/2027", inDays(-1), inDays(732)]) {
      const res = await give({ until, reason: "Trial" });
      expect([until, res.status, Object.keys(res.body.fieldErrors)]).toEqual([until, 400, ["until"]]);
    }
    const both = await give({ until: "soon", reason: "  " });
    expect(Object.keys(both.body.fieldErrors).sort()).toEqual(["reason", "until"]);
    expect((await end({})).body.fieldErrors).toHaveProperty("reason");
    for (const id of [crypto.randomUUID(), "not-an-id"]) {
      expect((await give({ until: today(), reason: "Trial" }, admin.token, id)).status).toBe(404);
      expect((await end({ reason: "Over" }, admin.token, id)).status).toBe(404);
      expect((await api.call(adminGetHostPlan, { token: admin.token, params: { organiserId: id } })).status).toBe(404);
    }
    await api.call(adminSuspendOrganiser, { token: admin.token, params: { organiserId: host.organiserId }, body: { reason: "Broke the rules" } });
    expect((await give({ until: today(), reason: "Trial" })).status).toBe(409);
  });

  it("a suspended host's can still be ended, and gives them no reports", async () => {
    await give({ until: inDays(30), reason: "Trial host" });
    await api.call(adminSuspendOrganiser, { token: admin.token, params: { organiserId: host.organiserId }, body: { reason: "Broke the rules" } });
    expect((await insights()).status).toBe(403);
    expect((await end({ reason: "Suspended" })).body.freeAccess).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

const now = () => Math.floor(Date.now() / 1000);
const checkout = (token = host.token) => api.call(startProCheckout, { token, method: "POST" });

/** Checkout pages that were closed in Stripe. */
const closedPages = new Set<string>();

/** Billing on, with Stripe's hosted pages. As Stripe: a key used before gets its first answer again, as it was then. */
function sellPro() {
  api.proBilling = { priceId: PRICE };
  closedPages.clear();
  const urlOf = (id: string) => `https://checkout.stripe.test/${id.replace(/^cs_(pro_)?/, "")}`;
  const answers = new Map<string, { id: string }>();
  api.stripe.checkout.sessions.create.mockImplementation(async (params: Record<string, unknown>, options: { idempotencyKey: string }) => {
    const id = `cs_pro_${answers.size + 1}`;
    const answer = answers.get(options.idempotencyKey) ?? { id, object: "checkout.session", mode: params.mode, status: "open", url: urlOf(id) };
    answers.set(options.idempotencyKey, answer);
    return answer;
  });
  api.stripe.checkout.sessions.retrieve.mockImplementation(async (id: string) =>
    closedPages.has(id) ? { id, status: "expired", url: null } : { id, status: "open", url: urlOf(id) },
  );
}

/** The host's customer, made by opening the checkout. */
async function customerOf(token = host.token, organiserId = host.organiserId) {
  sellPro();
  expect((await checkout(token)).status).toBe(200);
  const [row] = await api.db.query<{ id: string }>(`select stripe_customer_id as id from private.host_plans where organiser_id = $1`, [organiserId]);
  return row.id;
}

function subscribe(customer: string, overrides: Partial<FakeSubscription> = {}): FakeSubscription {
  const subscription: FakeSubscription = {
    id: `sub_${api.stripe.planSubscriptions.length + 1}`,
    object: "subscription",
    customer,
    status: "active",
    created: now(),
    cancel_at: null,
    cancel_at_period_end: false,
    ended_at: null,
    metadata: { purpose: "host_plan", organiserId: host.organiserId },
    items: { data: [{ current_period_end: now() + 30 * DAY }] },
    ...overrides,
  };
  api.stripe.planSubscriptions.push(subscription);
  return subscription;
}

/** An event as Stripe sends it, carrying the subscription as it was when it happened. */
/** The checkout pages the host's customer has open in Stripe. */
function openPages(...pages: { id: string; url: string; metadata: Record<string, string> }[]) {
  api.stripe.checkout.sessions.list.mockResolvedValue({ data: pages.map((page) => ({ mode: "subscription", expires_at: now() + 3000, ...page })) });
}
const closed = () => api.stripe.checkout.sessions.expire.mock.calls.map(([id]) => id);

const send = (type: "created" | "updated" | "deleted", object: FakeSubscription, id = `evt_sub_${type}`) =>
  api.send(stripeWebhook, stripeWebhookRequest({ id, type: `customer.subscription.${type}`, data: { object } }));

describe("subscribing", () => {
  it("opens Stripe's page on the platform's own account, with nothing that could be taken for an order", async () => {
    sellPro();
    expect((await plan()).billing).toEqual({ available: true, canManage: false, priceCents: PRO_PRICE_CENTS });
    const res = await checkout();
    expect([res.status, res.body]).toEqual([200, { url: "https://checkout.stripe.test/1" }]);

    const [params, options] = api.stripe.checkout.sessions.create.mock.calls[0];
    expect(params).toMatchObject({
      mode: "subscription",
      line_items: [{ price: PRICE, quantity: 1 }],
      success_url: `${SITE_URL}/dashboard/pro?checkout=done`,
      cancel_url: `${SITE_URL}/dashboard/pro?checkout=cancelled`,
      subscription_data: { metadata: { purpose: "host_plan", organiserId: host.organiserId } },
    });
    expect(params).not.toHaveProperty("client_reference_id");
    expect(params.metadata).not.toHaveProperty("orderId");
    for (const connect of ["application_fee_percent", "transfer_data", "on_behalf_of"]) {
      expect(params.subscription_data).not.toHaveProperty(connect);
    }
    expect(options).not.toHaveProperty("stripeAccount");
    // Nothing is given for opening the page.
    expect((await plan()).plan).toBe("free");
  });

  it("two clicks at once share a customer and a checkout, and a page still open is given again", async () => {
    sellPro();
    await Promise.all([checkout(), checkout()]);
    expect(api.stripe.planCustomers.size).toBe(1);
    const keys = api.stripe.checkout.sessions.create.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(new Set(keys.map((k: string) => k.replace(/-\d+$/, ""))).size).toBe(1);

    api.stripe.checkout.sessions.create.mockClear();
    openPages(
      { id: "cs_old_price", url: "https://checkout.stripe.test/old-price", metadata: { priceId: "price_old" } },
      { id: "cs_open", url: "https://checkout.stripe.test/open", metadata: { priceId: PRICE } },
    );
    expect((await checkout()).body.url).toBe("https://checkout.stripe.test/open");
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    // The one at another price can't be paid any more.
    expect(closed()).toEqual(["cs_old_price"]);
  });

  it("a page closes within the hour, and says A$; two clicks in a minute ask Stripe for exactly the same", async () => {
    sellPro();
    vi.useFakeTimers({ now: Date.parse("2027-02-01T03:00:05Z"), toFake: ["Date"] });
    try {
      await checkout();
      vi.setSystemTime(Date.parse("2027-02-01T03:00:55Z"));
      await checkout();
    } finally {
      vi.useRealTimers();
    }
    const [first, second] = api.stripe.checkout.sessions.create.mock.calls;
    expect(first[0]).toMatchObject({ currency: "aud", expires_at: Date.parse("2027-02-01T04:00:00Z") / 1000 });
    expect(second).toEqual(first);
  });

  it("a page closed and asked for again within the minute is a new one, not the closed one", async () => {
    sellPro();
    vi.useFakeTimers({ now: Date.parse("2027-02-01T03:00:05Z"), toFake: ["Date"] });
    try {
      const url = async () => (await checkout()).body.url;
      expect(await url()).toBe("https://checkout.stripe.test/1");
      expect(await url()).toBe("https://checkout.stripe.test/1");
      closedPages.add("cs_pro_1");
      expect(await Promise.all([url(), url()])).toEqual(["https://checkout.stripe.test/2", "https://checkout.stripe.test/2"]);
      closedPages.add("cs_pro_2");
      expect(await url()).toBe("https://checkout.stripe.test/3");
    } finally {
      vi.useRealTimers();
    }
  });

  it("free access and suspension close the pages that were open", async () => {
    await customerOf();
    openPages({ id: "cs_open", url: "https://checkout.stripe.test/open", metadata: { priceId: PRICE } });
    await give({ until: inDays(30), reason: "Trial host" });
    expect(closed()).toEqual([]);
    await api.runDeferred();
    expect(closed()).toEqual(["cs_open"]);

    await end({ reason: "Over" });
    // Stripe refusing to close one (it was just paid) changes nothing for the admin.
    const { default: Stripe } = await import("stripe");
    api.stripe.checkout.sessions.expire.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({ message: "Not open", type: "invalid_request_error" }),
    );
    const params = { organiserId: host.organiserId };
    expect((await api.call(adminSuspendOrganiser, { token: admin.token, params, body: { reason: "Broke the rules" } })).status).toBe(200);
    await api.runDeferred();
    expect(closed()).toEqual(["cs_open", "cs_open"]);
  });

  it("asks Stripe nothing when a host who never went to checkout is suspended or given free access", async () => {
    await give({ until: inDays(30), reason: "Trial host" });
    await api.call(adminSuspendOrganiser, { token: admin.token, params: { organiserId: host.organiserId }, body: { reason: "Broke the rules" } });
    await api.runDeferred();
    expect(api.stripe.checkout.sessions.list).not.toHaveBeenCalled();
  });

  it("free access given while the page was being made: the page is closed and not handed over", async () => {
    sellPro();
    api.stripe.checkout.sessions.create.mockImplementationOnce(async () => {
      await give({ until: inDays(30), reason: "Trial host" });
      openPages({ id: "cs_late", url: "https://checkout.stripe.test/late", metadata: { priceId: PRICE } });
      return { id: "cs_late", url: "https://checkout.stripe.test/late" };
    });
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "has_free_access"]);
    expect(closed()).toEqual(["cs_late"]);
  });

  it("a host who changed their name or email since isn't stuck on the same customer request", async () => {
    sellPro();
    const { default: Stripe } = await import("stripe");
    // Made in Stripe, but the answer was lost.
    api.stripe.customers.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "lost" }));
    expect((await checkout()).status).toBe(502);
    await api.db.query(`update public.organisers set display_name = 'New name' where id = $1`, [host.organiserId]);
    expect((await checkout()).status).toBe(200);
    const [first, second] = api.stripe.customers.create.mock.calls.map(([params, options]) => ({ name: params.name, key: options?.idempotencyKey }));
    expect(second.name).toBe("New name");
    expect(second.key).not.toBe(first.key);
  });

  it("never sells at a price other than the one shown", async () => {
    sellPro();
    const right = await api.stripe.prices.retrieve(PRICE);
    for (const wrong of [
      { unit_amount: PRO_PRICE_CENTS + 100 },
      { currency: "usd" },
      { active: false },
      { tax_behavior: "exclusive" },
      { recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } },
      { recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } },
    ]) {
      api.stripe.prices.retrieve.mockResolvedValueOnce({ ...right, ...wrong });
      const res = await checkout();
      expect([res.status, res.body.code]).toEqual([502, "billing_unavailable"]);
    }
    expect(api.stripe.customers.create).not.toHaveBeenCalled();
  });

  it("is refused for a host who has a subscription, even one only Stripe knows about yet", async () => {
    const customer = await customerOf();
    subscribe(customer);
    const first = await checkout();
    expect([first.status, first.body.code]).toEqual([409, "already_subscribed"]);
    // Reading Stripe gave them Pro already, before any event.
    expect((await plan()).plan).toBe("pro");
    expect((await plan()).billing).toMatchObject({ available: false, canManage: true });
  });

  it("is refused while Pro is free, and to a host who isn't approved", async () => {
    sellPro();
    await give({ until: inDays(30), reason: "Trial host" });
    expect((await plan()).billing.available).toBe(false);
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([409, "has_free_access"]);
    await api.db.query(`update public.organisers set status = 'pending' where id = $1`, [host.organiserId]);
    expect((await checkout()).status).toBe(403);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("replaces a customer deleted in Stripe, and says so when Stripe can't be reached", async () => {
    const customer = await customerOf();
    api.stripe.planCustomers.set(customer, { id: customer, deleted: true });
    expect((await checkout()).status).toBe(200);
    const [row] = await api.db.query<{ id: string }>(`select stripe_customer_id as id from private.host_plans`);
    expect(row.id).not.toBe(customer);

    const { default: Stripe } = await import("stripe");
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "down" }));
    const res = await checkout();
    expect([res.status, res.body.code]).toEqual([502, "billing_unavailable"]);
  });

  it("is limited per account", async () => {
    sellPro();
    await api.db.query(`select private.take_rate_limit($1, $2, 1, '10 minutes')`, [host.userId, PRO_BILLING_LIMIT.bucket]);
    await api.db.query(`update private.rate_limits set hits = $1`, [PRO_BILLING_LIMIT.hits]);
    expect((await checkout()).status).toBe(429);
  });
});

describe("Stripe's events", () => {
  it("give Pro, whatever order they come in and however often", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    const asCreated = { ...structuredClone(subscription), status: "incomplete" };
    expect((await send("updated", subscription)).status).toBe(200);
    // `created`, sent before it was paid, arrives last and twice.
    await send("created", asCreated);
    await send("created", asCreated);
    expect(await plan()).toMatchObject({
      plan: "pro",
      access: { source: "subscription", until: null },
      subscription: { state: "active", renewsAt: expect.any(String), endsAt: null },
    });
    expect((await insights()).status).toBe(200);
  });

  it("an old `updated` after the cancellation doesn't bring it back", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    const asActive = structuredClone(subscription);
    await send("created", asActive);
    Object.assign(subscription, { status: "canceled", ended_at: now() });
    await send("deleted", structuredClone(subscription));
    await send("updated", asActive);
    expect(await plan()).toMatchObject({ plan: "free", access: null, subscription: { state: "ended" }, billing: { available: true } });
    expect((await insights()).status).toBe(402);
  });

  it("the end of an old subscription doesn't take away the new one", async () => {
    const customer = await customerOf();
    const old = subscribe(customer, { status: "canceled", created: now() - 90 * DAY, ended_at: now() - DAY });
    subscribe(customer);
    await send("deleted", old);
    expect((await plan()).plan).toBe("pro");
  });

  it("a read of Stripe that finishes late can't overwrite a newer one", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    const stale = await api.stripe.subscriptions.list({ customer, status: "all" });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    api.stripe.subscriptions.list.mockImplementationOnce(async () => {
      await held;
      return stale;
    });
    const slow = syncHostPlan(api.deps, customer);
    await vi.waitFor(() => expect(api.stripe.subscriptions.list).toHaveBeenLastCalledWith(expect.objectContaining({ customer, limit: 100 }), expect.anything()));
    Object.assign(subscription, { status: "canceled", ended_at: now() });
    await send("deleted", subscription);
    release();
    await slow;
    expect((await plan()).plan).toBe("free");
  });

  it("a cancelled one lasts until the day it was paid to", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer, { cancel_at_period_end: true });
    await send("updated", subscription);
    const until = new Date(subscription.items.data[0].current_period_end * 1000).toISOString();
    expect(await plan()).toMatchObject({
      plan: "pro",
      access: { source: "subscription", until },
      subscription: { state: "cancelling", renewsAt: null, endsAt: until },
    });
  });

  it("a failed payment keeps Pro for 14 days from when it was first seen", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer, { status: "past_due" });
    await send("updated", subscription);
    const first = await plan();
    expect(first).toMatchObject({ plan: "pro", subscription: { state: "payment_failed" }, billing: { available: false, canManage: true } });
    expect(Math.round((Date.parse(first.access!.until!) - Date.now()) / 1000 / DAY)).toBe(14);

    const age = (interval: string) => api.db.query(`update private.host_plans set past_due_since = now() - $1::text::interval`, [interval]);
    // Stripe's retries send more events: the days still count from the first.
    await age("13 days 23 hours");
    await send("updated", subscription);
    expect((await plan()).plan).toBe("pro");
    await age("14 days 1 minute");
    await send("updated", subscription);
    expect(await plan()).toMatchObject({ plan: "free", access: null, subscription: { state: "payment_failed" } });

    // Paid in the end; a later failure starts its own 14 days.
    subscription.status = "active";
    await send("updated", subscription);
    expect((await plan()).access).toEqual({ source: "subscription", until: null });
    subscription.status = "past_due";
    await send("updated", subscription);
    expect((await plan()).plan).toBe("pro");
  });

  it("only a paid-for status counts", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    for (const [status, expected] of [
      ["trialing", "pro"],
      ["incomplete", "free"],
      ["incomplete_expired", "free"],
      ["unpaid", "free"],
      ["paused", "free"],
      ["something_new", "free"],
    ]) {
      subscription.status = status;
      expect((await send("updated", subscription)).status).toBe(200);
      expect([status, (await plan()).plan]).toEqual([status, expected]);
    }
  });

  describe("that never came", () => {
    const age = (sql: string) => api.db.query(`update private.host_plans set ${sql}`);

    it("a cancelled subscription ends by itself a day after its last", async () => {
      const customer = await customerOf();
      await send("updated", subscribe(customer, { cancel_at_period_end: true }));
      await age("ends_at = now() - interval '23 hours'");
      expect(await plan()).toMatchObject({ plan: "pro", subscription: { state: "cancelling" }, billing: { available: false } });
      await age("ends_at = now() - interval '25 hours'");
      expect(await plan()).toMatchObject({ plan: "free", subscription: { state: "ended" }, billing: { available: true, canManage: true } });
      expect((await insights()).status).toBe(402);
    });

    it("an active one counts for 3 days past its renewal", async () => {
      const customer = await customerOf();
      await send("updated", subscribe(customer));
      await age("current_period_end = now() - interval '71 hours'");
      expect((await plan()).plan).toBe("pro");
      await age("current_period_end = now() - interval '73 hours'");
      expect(await plan()).toMatchObject({ plan: "free", subscription: { state: "ended" }, billing: { available: true } });
      // It had renewed: asking for a new one finds that out, and gives Pro back.
      const res = await checkout();
      expect([res.status, res.body.code]).toEqual([409, "already_subscribed"]);
      expect(await plan()).toMatchObject({ plan: "pro", subscription: { state: "active" }, billing: { available: false } });
    });

    it("a renewal nobody heard of is told to the admins once a day, without holding up the host", async () => {
      const customer = await customerOf();
      await send("updated", subscribe(customer));
      await age("current_period_end = now() - interval '71 hours'");
      await plan();
      // A cancelled one running out is no surprise.
      await age("current_period_end = now() - interval '5 days', ends_at = now() - interval '5 days'");
      await plan();
      await api.runDeferred();
      expect(api.sendEmail).not.toHaveBeenCalled();

      await age("ends_at = null");
      expect((await plan()).plan).toBe("free");
      expect(api.sendEmail).not.toHaveBeenCalled();
      await insights();
      await plan();
      await api.runDeferred();
      expect(api.sendEmail.mock.calls.map(([m]) => [m.to, m.subject])).toEqual([[OPS_ALERT_EMAIL, expect.stringContaining("Pro renewal")]]);
      expect(api.sendEmail.mock.calls[0][0].text).toContain(host.organiserId);

      // An alert that can't be sent changes nothing for the host.
      await api.db.query(`delete from private.platform_rate_limits`);
      api.sendEmail.mockRejectedValueOnce(new Error("SMTP is down"));
      expect((await plan()).plan).toBe("free");
      await api.runDeferred();
    });

    it("whatever the copy says, one that's over in Stripe doesn't stop a new one", async () => {
      const customer = await customerOf();
      const subscription = subscribe(customer);
      for (const status of ["active", "past_due", "unpaid", "paused"]) {
        subscription.status = status;
        await send("updated", subscription);
        if (status === "past_due") await age("past_due_since = now() - interval '15 days'");
        Object.assign(subscription, { status: "canceled", ended_at: now() });
        if (status !== "active") expect([status, (await plan()).billing.available]).toEqual([status, true]);
        expect([status, (await checkout()).status]).toEqual([status, 200]);
        expect((await plan()).subscription).toMatchObject({ state: "ended" });
        subscription.ended_at = null;
      }
    });

    it("one still unpaid in Stripe isn't doubled: the host is sent to fix their card", async () => {
      const customer = await customerOf();
      await send("updated", subscribe(customer, { status: "unpaid" }));
      const res = await checkout();
      expect([res.status, res.body.code]).toEqual([409, "already_subscribed"]);
      expect(res.body.error).toContain("Update your card");
      expect(api.stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    });

    it("opening the billing page puts the copy right, and works when it can't be", async () => {
      const customer = await customerOf();
      const subscription = subscribe(customer);
      await send("updated", subscription);
      Object.assign(subscription, { status: "canceled", ended_at: now() });
      const portal = () => api.call(openBillingPortal, { token: host.token, method: "POST" });
      api.stripe.subscriptions.list.mockRejectedValueOnce(new Error("Stripe is down"));
      expect((await portal()).status).toBe(200);
      expect((await plan()).plan).toBe("pro");
      expect((await portal()).status).toBe(200);
      expect((await plan()).plan).toBe("free");
    });
  });

  it("a customer deleted in Stripe has no subscription, and can start again as a new one", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    await send("created", subscription);
    api.stripe.planCustomers.set(customer, { id: customer, deleted: true });
    expect((await send("deleted", { ...subscription, status: "canceled" })).status).toBe(200);
    expect(await plan()).toMatchObject({ plan: "free", subscription: null, billing: { available: true, canManage: false } });
    const portal = await api.call(openBillingPortal, { token: host.token, method: "POST" });
    expect([portal.status, portal.body.code]).toEqual([404, "no_billing_account"]);

    expect((await checkout()).status).toBe(200);
    const [row] = await api.db.query<{ id: string }>(`select stripe_customer_id as id from private.host_plans`);
    expect(row.id).not.toBe(customer);
    await send("created", subscribe(row.id));
    expect((await plan()).plan).toBe("pro");
    // A last word about the old customer changes nothing.
    expect((await send("deleted", subscription)).status).toBe(200);
    expect((await plan()).plan).toBe("pro");
  });

  it("any other error about the customer isn't taken for that", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    await send("created", subscription);
    const { default: Stripe } = await import("stripe");
    api.stripe.subscriptions.list.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "down" }));
    expect((await send("updated", subscription)).status).toBe(500);
    expect((await plan()).plan).toBe("pro");
  });

  it("a failure to read Stripe is a 500, so the event comes again", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    api.stripe.subscriptions.list.mockRejectedValueOnce(new Error("Stripe is down"));
    expect((await send("created", subscription)).status).toBe(500);
    expect((await plan()).plan).toBe("free");
    expect((await send("created", subscription)).status).toBe(200);
    expect((await plan()).plan).toBe("pro");
  });

  it("still count once Pro is off sale, and never for a customer that's no host's", async () => {
    const customer = await customerOf();
    const subscription = subscribe(customer);
    await send("created", subscription);
    api.proBilling = undefined;
    expect(await plan()).toMatchObject({ plan: "pro", billing: { available: false, canManage: true } });
    Object.assign(subscription, { status: "canceled", ended_at: now() });
    await send("deleted", subscription);
    expect((await plan()).plan).toBe("free");

    api.stripe.subscriptions.list.mockClear();
    expect((await send("created", { ...subscription, customer: "cus_someone_else" })).status).toBe(200);
    expect(api.stripe.subscriptions.list).not.toHaveBeenCalled();
  });

  it("a test subscription gives nothing on the live site", async () => {
    const customer = await customerOf();
    await send("created", subscribe(customer));
    expect((await plan()).plan).toBe("pro");
    api.stripeKeyMode = "live";
    expect((await plan()).plan).toBe("free");
  });

  it("one host's never gives another Pro", async () => {
    const other = await approvedOrganiser(api, admin);
    await send("created", subscribe(await customerOf()));
    expect((await plan(other.token)).plan).toBe("free");
  });

  it("two running at once are reported to the admins", async () => {
    const customer = await customerOf();
    subscribe(customer);
    await send("created", subscribe(customer));
    await api.runDeferred();
    expect(api.sendEmail.mock.calls.map(([m]) => [m.to, m.subject])).toEqual([
      [OPS_ALERT_EMAIL, expect.stringContaining("two Pro subscriptions")],
    ]);
  });
});

describe("managing and cancelling", () => {
  it("a suspended host, and any host once Pro is off sale, still reaches Stripe's page", async () => {
    const customer = await customerOf();
    await send("created", subscribe(customer));
    await api.call(adminSuspendOrganiser, { token: admin.token, params: { organiserId: host.organiserId }, body: { reason: "Broke the rules" } });
    api.proBilling = undefined;
    expect((await plan()).billing.canManage).toBe(true);
    const res = await api.call(openBillingPortal, { token: host.token, method: "POST" });
    expect([res.status, res.body]).toEqual([200, { url: `https://billing.stripe.test/${customer}` }]);
    expect(api.stripe.billingPortal.sessions.create.mock.calls[0][0]).toEqual({ customer, return_url: `${SITE_URL}/dashboard/pro` });
    // But not the reports.
    expect((await insights()).status).toBe(403);
  });

  it("is the caller's own: 401 signed out, 404 with none", async () => {
    await customerOf();
    expect((await api.call(openBillingPortal, { method: "POST" })).status).toBe(401);
    const other = await approvedOrganiser(api, admin);
    expect((await api.call(openBillingPortal, { token: other.token, method: "POST" })).status).toBe(404);
  });
});

describe("Pro's payments and ticket orders", () => {
  const webhook = (type: string, object: Record<string, unknown>) =>
    api.send(stripeWebhook, stripeWebhookRequest({ id: `evt_${type}`, type, created: now(), data: { object } }));
  const orders = () => api.db.query(`select id, status::text as status, amount_refunded_cents from public.orders order by id`);
  const exceptions = () => api.db.query(`select 1 from private.payment_exceptions`);

  it("its checkout, payment and refund touch no order and raise nothing", async () => {
    const orderId = await insertOrder(api, event, "buyer@example.com", "pending");
    const customer = await customerOf();
    const before = await orders();
    api.stripe.payments.set("pi_plan", { amount: PRO_PRICE_CENTS });
    // Even one that names an order: it's a subscription's.
    const session = { id: "cs_pro_1", object: "checkout.session", mode: "subscription", customer, payment_status: "paid", client_reference_id: orderId };
    for (const type of ["checkout.session.completed", "checkout.session.expired"]) expect((await webhook(type, session)).status).toBe(200);
    expect((await webhook("payment_intent.succeeded", { id: "pi_plan", object: "payment_intent", customer, metadata: {} })).status).toBe(200);
    const charge = { id: "ch_plan", object: "charge", payment_intent: "pi_plan", customer, amount: 1900, amount_refunded: 1900, refunded: true, metadata: {} };
    expect((await webhook("charge.refunded", charge)).status).toBe(200);
    expect((await webhook("refund.failed", { id: "re_plan", object: "refund", payment_intent: "pi_plan", status: "failed", amount: 1900 })).status).toBe(200);
    expect(await orders()).toEqual(before);
    expect(await exceptions()).toEqual([]);
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
  });

  const dispute = (type: string, status: string) =>
    webhook(type, { id: "du_plan", object: "dispute", amount: 1900, currency: "aud", payment_intent: "pi_plan", reason: "fraudulent", status });
  const subjects = () => api.sendEmail.mock.calls.map(([m]) => m.subject);

  it("a disputed one is reported as a host's, not as an order that can't be found", async () => {
    const customer = await customerOf();
    api.stripe.payments.intents.set("pi_plan", { ...api.stripe.payments.set("pi_plan", { amount: 1900 }), customer });
    expect((await dispute("charge.dispute.created", "needs_response")).status).toBe(200);
    expect(subjects()).toEqual([expect.stringContaining("Pro payment was disputed")]);
    const { text } = api.sendEmail.mock.calls[0][0];
    expect(text).toContain("not a ticket order");
    expect(text).not.toMatch(/buyer|tickets still work/i);
    expect((await dispute("charge.dispute.closed", "lost")).status).toBe(200);
    expect(api.sendEmail.mock.calls[1][0].text).not.toMatch(/buyer|organiser's share/i);
    expect(await exceptions()).toEqual([]);
  });

  it("any other unknown payment's dispute is reported as before, also when Stripe can't say whose it was", async () => {
    await dispute("charge.dispute.created", "needs_response");
    expect(api.stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
    expect(subjects()).toEqual([expect.stringContaining("A payment was disputed")]);
    await customerOf();
    await api.db.query(`delete from private.platform_rate_limits`);
    await dispute("charge.dispute.created", "needs_response");
    expect(subjects()[1]).toContain("A payment was disputed");
  });
});
