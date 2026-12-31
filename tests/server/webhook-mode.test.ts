import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { stripeSecretKeyMode, testPaymentsAllowed, webhookModeAction } from "@/lib/server/stripe-keys";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, OPS_ALERT_EMAIL, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// A Stripe event settles an order only when its mode (livemode) is the
// server's own. A live one is never dropped: Stripe is asked to send it again.

let api: TestApi;
let reset: () => Promise<void>;
let event: EventRecord;
let orderId: string;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const admin = await signUpAdmin(api);
  event = await publishedEvent(api, await approvedOrganiser(api, admin), admin);
  api.stripe.checkout.sessions.create.mockResolvedValue(embeddedSession("cs_mode_1"));
  const res = await api.call(createCheckout, {
    params: { eventId: event.eventId },
    body: { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerEmail: "buyer@example.com" },
  });
  orderId = res.body.orderId;
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function deliver(livemode: { event?: boolean; session?: boolean }, extra: Record<string, unknown> = {}) {
  return api.send(
    stripeWebhook,
    stripeWebhookRequest({
      id: "evt_mode_1",
      type: "checkout.session.completed",
      ...(livemode.event === undefined ? {} : { livemode: livemode.event }),
      ...extra,
      data: {
        object: {
          id: "cs_mode_1",
          object: "checkout.session",
          client_reference_id: orderId,
          payment_status: "paid",
          payment_intent: "pi_mode_1",
          ...(livemode.session === undefined ? {} : { livemode: livemode.session }),
          ...(await sessionAmount(api.db, orderId)),
        },
      },
    }),
  );
}

async function state() {
  const [row] = await api.db.query<{ status: string; tickets: number }>(
    `select o.status::text as status, (select count(*)::int from public.tickets t where t.order_id = o.id) as tickets
       from public.orders o where o.id = $1`,
    [orderId],
  );
  return row;
}

const alerts = () => api.sendEmail.mock.calls.map(([m]) => m).filter((m) => m.to === OPS_ALERT_EMAIL);

describe("the webhook and Stripe's mode", () => {
  it("fulfils a live payment on a live key, and a test one on a test key", async () => {
    api.stripeKeyMode = "live";
    api.testPaymentsAllowed = false;
    expect((await deliver({ event: true, session: true })).status).toBe(200);
    expect(await state()).toEqual({ status: "paid", tickets: 1 });
  });

  it("fulfils a test payment where the key is a test one and test payments are allowed", async () => {
    expect((await deliver({ event: false, session: false })).status).toBe(200);
    expect(await state()).toEqual({ status: "paid", tickets: 1 });
  });

  it("issues nothing for a test payment on a live key, and alerts once", async () => {
    api.stripeKeyMode = "live";
    api.testPaymentsAllowed = false;
    for (let i = 0; i < 2; i += 1) {
      expect((await deliver({ event: false, session: false })).status).toBe(200);
      await api.runDeferred();
    }
    expect(await state()).toEqual({ status: "pending", tickets: 0 });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].subject).toContain("Test payment events are being ignored");
    expect(alerts()[0].text).toContain("Delete the test-mode webhook endpoint, or point it only at a site with its own database");
    expect(JSON.stringify(alerts()[0])).not.toContain(orderId);
  });

  it("issues nothing when only the session says it's a test one", async () => {
    api.stripeKeyMode = "live";
    expect((await deliver({ event: true, session: false })).status).toBe(200);
    expect(await state()).toEqual({ status: "pending", tickets: 0 });
  });

  it("issues nothing for a test payment in production, even with a test key", async () => {
    api.testPaymentsAllowed = false;
    expect((await deliver({ event: false, session: false })).status).toBe(200);
    expect(await state()).toEqual({ status: "pending", tickets: 0 });
  });

  it("never drops a live payment: 500 until the key is live, then the redelivery is fulfilled", async () => {
    api.stripeKeyMode = "test";
    expect((await deliver({ event: true, session: true })).status).toBe(500);
    expect((await deliver({ event: true, session: true })).status).toBe(500);
    await api.runDeferred();
    expect(await state()).toEqual({ status: "pending", tickets: 0 });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].subject).toContain("Live payment events can't be processed");

    api.stripeKeyMode = "live";
    expect((await deliver({ event: true, session: true })).status).toBe(200);
    expect(await state()).toEqual({ status: "paid", tickets: 1 });
  });

  it("tries the alert again when its email couldn't be sent", async () => {
    api.stripeKeyMode = "test";
    api.sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await deliver({ event: true });
    await api.runDeferred();
    await deliver({ event: true });
    await api.runDeferred();
    expect(alerts()).toHaveLength(2);
  });

  it("says nothing about a connected account's test events, which Stripe sends to a live endpoint", async () => {
    api.stripeKeyMode = "live";
    expect((await deliver({ event: false }, { account: "acct_other" })).status).toBe(200);
    await api.runDeferred();
    expect(alerts()).toHaveLength(0);
    expect((await state()).status).toBe("pending");
  });
});

describe("the key's mode", () => {
  it("reads secret and restricted keys, and never guesses", () => {
    expect(stripeSecretKeyMode("sk_live_" + "x")).toBe("live");
    expect(stripeSecretKeyMode(" rk_test_" + "x\n")).toBe("test");
    expect(stripeSecretKeyMode("something else")).toBeUndefined();
    expect(stripeSecretKeyMode(undefined)).toBeUndefined();
  });

  it("allows test payments anywhere but production, unless switched on there", () => {
    expect(testPaymentsAllowed({})).toBe(true);
    expect(testPaymentsAllowed({ VERCEL_ENV: "preview" })).toBe(true);
    expect(testPaymentsAllowed({ VERCEL_ENV: "production" })).toBe(false);
    expect(testPaymentsAllowed({ VERCEL_ENV: "production", STRIPE_ALLOW_TEST_MODE: "1" })).toBe(true);
  });

  it("an unknown key mode never holds up a live payment", () => {
    expect(webhookModeAction({ livemode: true }, undefined, false)).toBe("ok");
    expect(webhookModeAction({ livemode: false }, undefined, false)).toBe("ignore");
  });
});
