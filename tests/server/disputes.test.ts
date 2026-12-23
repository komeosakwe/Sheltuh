import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { stripeWebhook } from "@/lib/server/handlers/orders";
import { adminListPaymentExceptions, adminResolvePaymentException } from "@/lib/server/handlers/payment-exceptions";
import type { AdminPaymentException } from "@/lib/api/types";
import { orderReference } from "@/lib/server/order-reference";
import { OPS_ALERT_EMAIL, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Card disputes: the admins are emailed once when one opens and once when it's
// decided; the order isn't changed and nothing is refunded.

let api: TestApi;
let reset: () => Promise<void>;
let orderId: string;
let adminToken: string;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const admin = await signUpAdmin(api);
  adminToken = admin.token;
  const organiser = await approvedOrganiser(api, admin);
  await enablePayouts(api, organiser.organiserId);
  const event = await publishedEvent(api, organiser, admin);
  orderId = await insertOrder(api, event, "buyer@example.com");
  await api.db.query(`update public.orders set stripe_payment_intent_id = 'pi_disputed' where id = $1`, [orderId]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function dispute(
  type: "created" | "closed",
  overrides: Record<string, unknown> = {},
  id = `evt_dispute_${type}`,
  ageSeconds = type === "created" ? 0 : 60,
) {
  return api.send(
    stripeWebhook,
    stripeWebhookRequest({
      id,
      type: `charge.dispute.${type}`,
      created: Math.floor(Date.now() / 1000) + ageSeconds,
      data: {
        object: {
          id: "du_1",
          object: "dispute",
          amount: 3230,
          currency: "aud",
          payment_intent: "pi_disputed",
          reason: "fraudulent",
          status: "needs_response",
          evidence_details: { due_by: Date.parse("2027-01-08T12:59:00Z") / 1000 },
          ...overrides,
        },
      },
    }),
  );
}

const emails = () => api.sendEmail.mock.calls.map(([message]) => message);

async function unchanged() {
  const [row] = await api.db.query<{ status: string }>(`select status::text as status from public.orders where id = $1`, [orderId]);
  expect(row.status).toBe("paid");
  expect(api.stripe.refunds.create).not.toHaveBeenCalled();
}

describe("charge.dispute.*", () => {
  it("opened: one email to the admins with the order, amount and date to answer by; repeats send nothing", async () => {
    expect((await dispute("created")).status).toBe(200);
    expect((await dispute("created")).status).toBe(200);
    expect(emails()).toHaveLength(1);
    const [message] = emails();
    expect(message.to).toBe(OPS_ALERT_EMAIL);
    expect(message.subject).toContain("A payment was disputed");
    expect(message.text).toContain(orderReference(orderId));
    expect(message.text).toContain("32.30 AUD");
    expect(message.text).toContain("Reason: fraudulent");
    expect(message.text).toMatch(/Answer by: .*8 Jan/);
    for (const part of [message.text, message.html]) expect(part).not.toContain(orderId);
    await unchanged();
  });

  it("decided: one more email, saying whether it was won or lost", async () => {
    await dispute("created");
    expect((await dispute("closed", { status: "lost" })).status).toBe(200);
    expect(emails().at(-1)!.subject).toContain("A dispute was lost");
    expect((await dispute("closed", { status: "won" }, "evt_dispute_won")).status).toBe(200);
    expect(emails().at(-1)!.subject).toContain("closed in our favour");
    expect(emails()).toHaveLength(3);
    await unchanged();
  });

  it("won, with no order for the payment: says to look for a buyer left without tickets, not that there's nothing to do", async () => {
    await dispute("closed", { status: "won", payment_intent: "pi_unknown" });
    expect(emails()[0].text).not.toContain("Nothing to do");
    expect(emails()[0].text).toContain("open payment exception");
    expect(emails()[0].text).toMatch(/resend .*payment event.*or refund/i);
    await dispute("closed", { status: "won" }, "evt_dispute_matched");
    expect(emails()[1].text).toContain("Nothing to do");
  });

  it("remembers what it sent for as long as the counters are kept", async () => {
    await dispute("created");
    const age = (interval: string) =>
      api.db.query(`update private.platform_rate_limits set window_started_at = window_started_at - $1::interval`, [interval]);
    await age("23 hours");
    await api.db.query(`select private.purge_operational_data()`);
    await dispute("created");
    expect(emails()).toHaveLength(1);
    // The daily purge forgets it after a day, and so does the window: neither outlives the other.
    await age("2 hours");
    await dispute("created");
    expect(emails()).toHaveLength(2);
  });

  it("the email fails: 500, so Stripe sends it again, and then it goes", async () => {
    api.sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    expect((await dispute("created")).status).toBe(500);
    expect((await dispute("created")).status).toBe(200);
    expect(emails()).toHaveLength(2);
  });

  it("a payment with no order here is still alerted about; with nobody to email it's acknowledged and logged", async () => {
    expect((await dispute("created", { payment_intent: "pi_unknown" })).status).toBe(200);
    expect(emails()[0].text).toContain("not one we have on record");
    api.opsAlertEmail = undefined;
    expect((await dispute("created", {}, "evt_dispute_quiet")).status).toBe(200);
    expect(emails()).toHaveLength(1);
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toContain("OPS_ALERT_EMAIL isn't set");
  });
});

describe("on record (payment_dispute exceptions)", () => {
  const list = async (status: "open" | "resolved") =>
    (await api.call(adminListPaymentExceptions, { token: adminToken, query: { status } })).body
      .items as AdminPaymentException[];

  it("open while it's undecided, with Stripe's codes only; resolved by itself when won; a late or repeated event changes nothing", async () => {
    await dispute("created");
    await dispute("created", {}, "evt_dispute_again");
    expect(await list("open")).toEqual([
      expect.objectContaining({
        kind: "payment_dispute",
        urgent: true,
        orderReference: orderReference(orderId),
        paymentIntentId: "pi_disputed",
        details: { disputeStatus: "needs_response", disputeReason: "fraudulent", disputeAmountCents: 3230, currency: "aud", orderStatus: "paid" },
      }),
    ]);
    await dispute("closed", { status: "won" });
    await dispute("created", {}, "evt_dispute_late", -60);
    expect(await list("open")).toEqual([]);
    expect(await list("resolved")).toEqual([expect.objectContaining({ resolution: "auto", details: expect.objectContaining({ disputeStatus: "won" }) })]);
    const jobs = await api.db.query(`select 1 from private.email_outbox where kind = 'ops_alert'`);
    expect(jobs).toEqual([]);
    await unchanged();
  });

  it("won before we heard it was opened: the earlier event, delivered late, doesn't open it", async () => {
    await dispute("closed", { status: "won" });
    await dispute("created");
    expect(await list("open")).toEqual([]);
    expect(await list("resolved")).toHaveLength(1);
  });

  it("lost: stays open until an admin resolves it, and then stays resolved", async () => {
    await dispute("created");
    await dispute("closed", { status: "lost" });
    const [open] = await list("open");
    expect(open.details.disputeStatus).toBe("lost");
    const resolved = await api.call(adminResolvePaymentException, {
      token: adminToken,
      params: { exceptionId: open.exceptionId },
      body: { note: "Settled with the organiser." },
    });
    expect(resolved.status).toBe(200);
    await dispute("closed", { status: "lost" }, "evt_dispute_lost_again", 120);
    expect(await list("open")).toEqual([]);
  });

  it("before the migration: the email still goes and the webhook is acknowledged", async () => {
    await api.db.query(`alter function private.record_payment_dispute(text, text, text, text, timestamptz, boolean, jsonb) rename to not_there_yet`);
    try {
      expect((await dispute("created")).status).toBe(200);
      expect(emails()).toHaveLength(1);
      expect(await list("open")).toEqual([]);
    } finally {
      await api.db.query(`alter function private.not_there_yet(text, text, text, text, timestamptz, boolean, jsonb) rename to record_payment_dispute`);
    }
  });
});
