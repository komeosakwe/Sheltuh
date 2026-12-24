import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectRefresh } from "@/lib/server/handlers/organisers";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { embeddedSession, OPS_ALERT_EMAIL, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Connected accounts' own events (docs/architecture.md, "Payment checks and
// alerts"): account.updated keeps a host's payout status right; nothing else
// from an account changes anything.

const CONNECT_SECRET = "whsec_test_connect_endpoint";
const HOST_ACCOUNT = "acct_test_1";

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  api.stripeConnectWebhookSecret = CONNECT_SECRET;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  await enablePayouts(api, organiser.organiserId);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const accountUpdated = (account: string | undefined, secret = CONNECT_SECRET, says = { charges_enabled: true, payouts_enabled: true }) =>
  api.send(
    stripeWebhook,
    stripeWebhookRequest(
      { type: "account.updated", ...(account ? { account } : {}), data: { object: { id: account ?? HOST_ACCOUNT, object: "account", ...says } } },
      secret,
    ),
  );

const alerts = () => api.sendEmail.mock.calls.map(([message]) => message).filter((message) => message.to === OPS_ALERT_EMAIL);

const payoutsEnabled = async () =>
  (await api.db.query<{ on: boolean }>(`select payouts_enabled as on from public.organisers where id = $1`, [organiser.organiserId]))[0].on;

describe("account.updated", () => {
  it("sets the host's payout status from the account as Stripe has it now, off and on again", async () => {
    // The event itself is older news (it says enabled): the account is read.
    api.stripe.accounts.retrieve.mockResolvedValueOnce({ id: HOST_ACCOUNT, charges_enabled: true, payouts_enabled: false });
    expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(200);
    expect(api.stripe.accounts.retrieve).toHaveBeenCalledWith(HOST_ACCOUNT);
    expect(await payoutsEnabled()).toBe(false);
    expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(200);
    expect(await payoutsEnabled()).toBe(true);
  });

  it("an account that isn't a host's: 200, Stripe isn't asked", async () => {
    expect((await accountUpdated("acct_someone_else")).status).toBe(200);
    expect(api.stripe.accounts.retrieve).not.toHaveBeenCalled();
    expect(await payoutsEnabled()).toBe(true);
  });

  it("Stripe can't be asked: 500 so it's delivered again, the status as it was", async () => {
    api.stripe.accounts.retrieve.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "down" }));
    expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(500);
    expect(await payoutsEnabled()).toBe(true);
  });

  describe("off, for a host selling paid tickets", () => {
    const off = () => api.stripe.accounts.retrieve.mockResolvedValue({ id: HOST_ACCOUNT, charges_enabled: true, payouts_enabled: false });

    it("tells the admins, once, naming the host and never their account", async () => {
      await publishedEvent(api, organiser, admin);
      off();
      expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(200);
      expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(200);
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0].subject).toContain("payouts were switched off");
      expect(alerts()[0].text).toMatch(/On-sale paid events: 1/);
      expect(alerts()[0].text).not.toContain(HOST_ACCOUNT);
    });

    it("the email fails: the host is still switched off, and Stripe's next delivery sends it", async () => {
      await publishedEvent(api, organiser, admin);
      off();
      api.sendEmail.mockRejectedValueOnce(new Error("smtp down"));
      expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(500);
      expect(await payoutsEnabled()).toBe(false);
      expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(200);
      expect(alerts()).toHaveLength(2); // the one that failed, then the one that went
    });

    it("found by the host opening Payouts instead: the same alert, and their page still answers", async () => {
      await publishedEvent(api, organiser, admin);
      off();
      expect((await api.call(connectRefresh, { token: organiser.token, method: "POST" })).status).toBe(200);
      await api.runDeferred();
      expect(alerts()).toHaveLength(1);
      await accountUpdated(HOST_ACCOUNT);
      expect(alerts()).toHaveLength(1);
    });

    it("nothing on sale (only free, ended or unpublished events): nobody is told", async () => {
      await publishedEvent(api, organiser, admin, {
        ticketTypes: [{ id: "free", name: "Free", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 5 }],
      });
      const over = await publishedEvent(api, organiser, admin);
      await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = $1`, [over.eventId]);
      off();
      expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(200);
      expect(await payoutsEnabled()).toBe(false);
      expect(alerts()).toEqual([]);
    });
  });

  it("the Connect signing secret counts only when it's set, and a wrong one never does", async () => {
    expect((await accountUpdated(HOST_ACCOUNT, "whsec_wrong")).status).toBe(400);
    api.stripeConnectWebhookSecret = undefined;
    expect((await accountUpdated(HOST_ACCOUNT)).status).toBe(400);
    expect(api.stripe.accounts.retrieve).not.toHaveBeenCalled();
  });
});

describe("any other event from a connected account's endpoint", () => {
  it("never settles an order, whichever secret signed it", async () => {
    const event = await publishedEvent(api, organiser, admin);
    api.stripe.checkout.sessions.create.mockResolvedValue(embeddedSession("cs_ours"));
    const { body } = await api.call(createCheckout, {
      params: { eventId: event.eventId },
      body: { lineItems: [{ ticketTypeId: "ga", quantity: 1 }], buyerEmail: "buyer@example.com" },
    });
    const orderId = body.orderId as string;
    const object = {
      id: "cs_theirs",
      object: "checkout.session",
      client_reference_id: orderId,
      payment_status: "paid",
      payment_intent: "pi_theirs",
      ...(await sessionAmount(api.db, orderId)),
    };
    const type = "checkout.session.completed";
    const deliveries = [
      stripeWebhookRequest({ type, account: HOST_ACCOUNT, data: { object } }),
      stripeWebhookRequest({ type, account: HOST_ACCOUNT, data: { object } }, CONNECT_SECRET),
    ];
    for (const request of deliveries) expect((await api.send(stripeWebhook, request)).status).toBe(200);
    const [order] = await api.db.query(`select status::text as status from public.orders where id = $1`, [orderId]);
    expect(order).toEqual({ status: "pending" });
  });
});

describe("an event of our own account signed for the connected accounts' endpoint", () => {
  it.each(["charge.refunded", "charge.dispute.created", "account.updated"])(
    "%s: 500 so Stripe sends it again, and the admins are told once",
    async (type) => {
      const request = () => stripeWebhookRequest({ type, data: { object: { id: "ch_1", object: "charge" } } }, CONNECT_SECRET);
      expect((await api.send(stripeWebhook, request())).status).toBe(500);
      expect((await api.send(stripeWebhook, request())).status).toBe(500);
      await api.runDeferred();
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0].text).toContain("STRIPE_CONNECT_WEBHOOK_SECRET");
      expect(alerts()[0].text).not.toContain(CONNECT_SECRET);
      expect(api.stripe.accounts.retrieve).not.toHaveBeenCalled();
    },
  );
});
