import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import { adminListOrganisers } from "@/lib/server/handlers/admin";
import { getEventAnalytics } from "@/lib/server/handlers/analytics";
import {
  adminEndFreePro,
  adminGetHostPlan,
  adminGiveFreePro,
  getMyPlan,
  openBillingPortal,
  startProCheckout,
} from "@/lib/server/handlers/host-plan";
import { compareEvents, getEventInsights } from "@/lib/server/handlers/insights";
import { stripeWebhook } from "@/lib/server/handlers/orders";
import { OPS_ALERT_EMAIL, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The app on a database that doesn't have 20261229000000_host_plans.sql yet: every host is on Free, and nothing breaks. */

const MIGRATION = "20261229000000_host_plans.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string };
let host: { token: string; organiserId: string };
let eventIds: string[];

beforeAll(async () => {
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const testDb = await createTestDb({ without: MIGRATION });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  host = await approvedOrganiser(api, admin);
  eventIds = [(await publishedEvent(api, host, admin)).eventId, (await publishedEvent(api, host, admin)).eventId];
}, 120_000);

afterAll(() => {
  vi.restoreAllMocks();
});

const params = () => ({ organiserId: host.organiserId });
const giveBody = () => ({ until: new Date(Date.now() + 86_400_000 * 5).toISOString().slice(0, 10), reason: "Trial host" });

describe("before the migration", () => {
  it("a host is on Free with nothing to buy, and what they have today still works", async () => {
    const plan = await api.call(getMyPlan, { token: host.token });
    expect([plan.status, plan.body]).toEqual([
      200,
      { plan: "free", access: null, subscription: null, billing: { available: false, canManage: false, priceCents: PRO_PRICE_CENTS } },
    ]);
    const one = await api.call(getEventInsights, { token: host.token, params: { eventId: eventIds[0] } });
    expect([one.status, one.body.code]).toEqual([402, "pro_required"]);
    const both = await api.call(compareEvents, { token: host.token, query: { events: eventIds.join(",") } });
    expect([both.status, both.body.code]).toEqual([402, "pro_required"]);
    expect((await api.call(getEventAnalytics, { token: host.token, params: { eventId: eventIds[0] } })).status).toBe(200);
    expect((await api.call(adminListOrganisers, { token: admin.token, query: { status: "approved" } })).status).toBe(200);
  });

  it("an admin sees that, and can't give or end free access yet", async () => {
    const seen = await api.call(adminGetHostPlan, { token: admin.token, params: params() });
    expect([seen.status, seen.body.plan, seen.body.freeAccess]).toEqual([200, "free", null]);
    for (const res of [
      await api.call(adminGiveFreePro, { token: admin.token, params: params(), body: giveBody() }),
      await api.call(adminEndFreePro, { token: admin.token, params: params(), body: { reason: "Over" } }),
    ]) {
      expect([res.status, res.body.code]).toEqual([503, "pro_unavailable"]);
    }
  });

  it("nothing can be sold, even with billing turned on too early", async () => {
    api.proBilling = { priceId: "price_test_pro" };
    const res = await api.call(startProCheckout, { token: host.token, method: "POST" });
    expect([res.status, res.body.code]).toEqual([503, "billing_unavailable"]);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect((await api.call(openBillingPortal, { token: host.token, method: "POST" })).status).toBe(404);
    api.proBilling = undefined;
  });

  it("Stripe's events are answered as they are now", async () => {
    const subscription = { id: "sub_1", object: "subscription", customer: "cus_1", status: "active", metadata: {} };
    const event = await api.send(stripeWebhook, stripeWebhookRequest({ type: "customer.subscription.created", data: { object: subscription } }));
    expect([event.status, event.body]).toEqual([200, { received: true }]);
    const dispute = { id: "du_1", object: "dispute", amount: 3230, currency: "aud", payment_intent: "pi_1", reason: "fraudulent", status: "needs_response" };
    expect((await api.send(stripeWebhook, stripeWebhookRequest({ type: "charge.dispute.created", data: { object: dispute } }))).status).toBe(200);
    expect(api.sendEmail.mock.calls.map(([m]) => [m.to, m.subject])).toEqual([[OPS_ALERT_EMAIL, expect.stringContaining("A payment was disputed")]]);
    expect(api.stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  });

  it("works as soon as it's applied, with the app already running", async () => {
    await applyMissing();
    expect((await api.call(adminGiveFreePro, { token: admin.token, params: params(), body: giveBody() })).status).toBe(200);
    expect((await api.call(getMyPlan, { token: host.token })).body.plan).toBe("pro");
    expect((await api.call(getEventInsights, { token: host.token, params: { eventId: eventIds[0] } })).status).toBe(200);
  });
});
