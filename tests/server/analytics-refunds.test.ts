import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventAnalytics } from "@/lib/api/types";
import { calculateBookingFeeCents } from "@/lib/fees";
import {
  adminGetEventAnalytics,
  getAnalyticsOverview,
  getEventAnalytics,
  getEventAnalyticsCsv,
} from "@/lib/server/handlers/analytics";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { getMyEventsSummary } from "@/lib/server/handlers/organiser-summary";
import { createTrackingLink, listTrackingLinks } from "@/lib/server/handlers/tracking-links";
import { runHandler } from "@/lib/server/route";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, SITE_URL, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Refunds in the reports (docs/architecture.md, "Organiser analytics" →
 * Sales): a full refund takes the order out; a partial one leaves the order
 * and its tickets, and takes its share off the gross and the fees. Real
 * orders, refunded by Stripe's charge.refunded.
 */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

const TICKETS = [
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 10 },
  { id: "free", name: "Free list", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 },
];
const GA_FEE = calculateBookingFeeCents(3000);
const VIP_FEE = calculateBookingFeeCents(8000);
const GA_GROSS = 3000 + GA_FEE;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  await enablePayouts(api, organiser.organiserId);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  // The webhook logs each refund.
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

let counter = 0;

/** A paid order through the real checkout and webhook: its id and payment intent. */
async function paidOrder(lineItems: { ticketTypeId: string; quantity: number }[], extra: Record<string, unknown> = {}) {
  counter += 1;
  const session = `cs_refund_${counter}`;
  const paymentIntent = `pi_refund_${counter}`;
  api.stripe.checkout.sessions.create.mockResolvedValueOnce(embeddedSession(session));
  const res = await api.call(createCheckout, { params: { eventId: event.eventId }, body: { lineItems, ...extra } });
  expect(res.status).toBe(201);
  const orderId = api.stripe.checkout.sessions.create.mock.calls.at(-1)![0].client_reference_id as string;
  const paid = stripeWebhookRequest({
    type: "checkout.session.completed",
    data: {
      object: {
        id: session,
        object: "checkout.session",
        client_reference_id: orderId,
        ...(await sessionAmount(api.db, orderId)),
        payment_status: "paid",
        payment_intent: paymentIntent,
        customer_details: { email: `buyer${counter}@example.com` },
      },
    },
  });
  expect((await api.send(stripeWebhook, paid)).status).toBe(200);
  return { orderId, paymentIntent };
}

/** Stripe's charge.refunded: `amountRefunded` is the charge's total so far. */
async function refund(paymentIntent: string, amountRefunded: number, full = false) {
  const res = await api.send(
    stripeWebhook,
    stripeWebhookRequest({
      type: "charge.refunded",
      data: {
        object: { id: `ch_${paymentIntent}`, object: "charge", payment_intent: paymentIntent, amount_refunded: amountRefunded, refunded: full },
      },
    }),
  );
  expect(res.status).toBe(200);
}

async function report(): Promise<EventAnalytics> {
  const res = await api.call(getEventAnalytics, { token: organiser.token, params: { eventId: event.eventId } });
  expect(res.status).toBe(200);
  return res.body;
}

async function csvText(): Promise<string> {
  const res = await runHandler(
    getEventAnalyticsCsv,
    new Request(`${SITE_URL}/api/test.csv`, { headers: { authorization: `Bearer ${organiser.token}` } }),
    { eventId: event.eventId },
    api.deps,
  );
  expect(res.status).toBe(200);
  return res.text();
}

const cents = (grossCents: number, feesCents: number) => ({ grossCents, feesCents, netCents: grossCents - feesCents });

describe("a partial refund", () => {
  it("comes off gross, and its share off the fees; the order and its tickets still count", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect((await report()).totals).toMatchObject(cents(2 * GA_GROSS, 2 * GA_FEE));

    // Half of what they paid: one ticket's price and its booking fee.
    await refund(paymentIntent, GA_GROSS);

    const body = await report();
    expect(body.totals).toMatchObject({ orders: 1, ticketsSold: 2, ...cents(GA_GROSS, GA_FEE) });
    expect(body.byDay).toEqual([expect.objectContaining({ orders: 1, ticketsSold: 2, ...cents(GA_GROSS, GA_FEE) })]);
  });

  it("is taken off the ticket types in that order only, and the rows still add up", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await paidOrder([
      { ticketTypeId: "vip", quantity: 1 },
      { ticketTypeId: "ga", quantity: 1 },
    ]);
    await refund(paymentIntent, GA_GROSS);

    const { byTicketType, totals } = await report();
    const row = (id: string) => byTicketType.find((t) => t.ticketTypeId === id);
    expect(row("ga")).toMatchObject({ ticketsSold: 3, faceValueCents: 9000, ...cents(2 * GA_GROSS, 2 * GA_FEE) });
    expect(row("vip")).toMatchObject({ ticketsSold: 1, ...cents(8000, VIP_FEE) });
    for (const key of ["grossCents", "feesCents", "netCents"] as const) {
      expect(byTicketType.reduce((sum, t) => sum + t[key], 0)).toBe(totals[key]);
    }
  });

  it("an amount that doesn't divide evenly: gross is exact to the cent, nothing goes below zero", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    await refund(paymentIntent, 1001);
    let body = await report();
    const fees = Math.round((GA_FEE * (GA_GROSS - 1001)) / GA_GROSS);
    expect(body.totals).toMatchObject(cents(GA_GROSS - 1001, fees));

    // Refunded again, all but a cent: Stripe's amount is cumulative.
    await refund(paymentIntent, GA_GROSS - 1);
    body = await report();
    expect(body.totals).toMatchObject({ orders: 1, ticketsSold: 1, ...cents(1, 0) });
    expect(body.byTicketType[0]).toMatchObject(cents(1, 0));
  });

  it("with Support Sheltüh in the order: the refund is shared across the whole payment, as Stripe shares it", async () => {
    const { orderId, paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    // Support is paused in checkout: an order from before that.
    const support = 540;
    await api.db.query(`update public.orders set support_cents = $2, total_cents = total_cents + $2 where id = $1`, [orderId, support]);
    await refund(paymentIntent, (2 * GA_GROSS + support) / 2);
    expect((await report()).totals).toMatchObject(cents(GA_GROSS, GA_FEE));
  });

  it("tickets whose fee the host pays: gross is the price, and the fee's share comes back too", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "vip", quantity: 1 }]);
    expect((await report()).totals).toMatchObject(cents(8000, VIP_FEE));
    await refund(paymentIntent, 4000);
    const body = await report();
    expect(body.totals).toMatchObject({ orders: 1, ticketsSold: 1, ...cents(4000, VIP_FEE / 2) });
    expect(body.byTicketType[1]).toMatchObject({ name: "VIP", ...cents(4000, VIP_FEE / 2) });
  });

  it("group tickets: money is per group, and everyone in both groups still counts", async () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
    event = await publishedEvent(api, organiser, admin, {
      ticketTypes: [{ id: "grp", name: "Group of 4", priceCents: 12000, feePolicy: "buyer-pays", quantityAvailable: 12, admits: 4 }],
    });
    const fee = calculateBookingFeeCents(12000);
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "grp", quantity: 2 }]);
    await refund(paymentIntent, 12000 + fee);
    const body = await report();
    expect(body.totals).toMatchObject({ orders: 1, ticketsSold: 8, ...cents(12000 + fee, fee) });
    expect(body.byTicketType[0]).toMatchObject({ ticketsSold: 8, faceValueCents: 24000, ...cents(12000 + fee, fee) });
  });

  // Only the amount is known, so these two are shared in proportion like any other: close, not exact
  // (docs/architecture.md, "Organiser analytics" → Sales).
  it.each([
    ["Support Sheltüh only: the host really kept everything", 540],
    ["the tickets only: the host really kept nothing", 2 * GA_GROSS],
  ])("a refund of %s", async (_, amount) => {
    const { orderId, paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await api.db.query(`update public.orders set support_cents = 540, total_cents = total_cents + 540 where id = $1`, [orderId]);
    const total = 2 * GA_GROSS + 540;
    await refund(paymentIntent, amount);
    const kept = (full: number) => Math.round((full * (total - amount)) / total);
    const body = await report();
    expect(body.totals).toMatchObject({ orders: 1, ticketsSold: 2, ...cents(kept(2 * GA_GROSS), kept(2 * GA_FEE)) });
    expect(body.partialRefunds).toEqual({ orders: 1, refundedCents: amount });
  });

  it("is counted for the report's note, with the orders in the range only", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await paidOrder([{ ticketTypeId: "ga", quantity: 1 }]);
    expect((await report()).partialRefunds).toEqual({ orders: 0, refundedCents: 0 });
    expect(await csvText()).not.toContain("Partly refunded orders");
    await refund(paymentIntent, 1000);
    expect((await report()).partialRefunds).toEqual({ orders: 1, refundedCents: 1000 });
    expect(await csvText()).toContain(`"Partly refunded orders","1"\r\n"Refunded on them (AUD)","10.00"\r\n`);
    // A full refund isn't a partial one: the order is out of the report altogether.
    await refund(paymentIntent, 2 * GA_GROSS, true);
    expect((await report()).partialRefunds).toEqual({ orders: 0, refundedCents: 0 });
  });

  it("every view of the same money agrees: the CSV, admin, tracking links, the overview and the Events tab", async () => {
    const link = await api.call(createTrackingLink, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { label: "Instagram bio" },
    });
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }], { trackingCode: link.body.code });
    await refund(paymentIntent, GA_GROSS);
    const money = cents(GA_GROSS, GA_FEE);

    const body = await report();
    expect(body.trackingLinks).toEqual([expect.objectContaining({ orders: 1, ticketsSold: 2, ...money })]);
    expect(await csvText()).toContain(`"Total","0","1","2","32.30","2.30","30.00"\r\n`);

    const asAdmin = await api.call(adminGetEventAnalytics, { token: admin.token, params: { eventId: event.eventId } });
    expect(asAdmin.body.totals).toEqual(body.totals);

    const listed = await api.call(listTrackingLinks, { token: organiser.token, params: { eventId: event.eventId } });
    expect(listed.body.items[0]).toMatchObject({ orders: 1, grossCents: money.grossCents });

    const overview = await api.call(getAnalyticsOverview, { token: organiser.token });
    expect(overview.body.totals).toMatchObject({ orders: 1, ...money });
    expect(overview.body.events[0].totals).toMatchObject({ orders: 1, ...money });

    const tab = await api.call(getMyEventsSummary, { token: organiser.token });
    expect(tab.body.items[0]).toMatchObject({ grossCents: money.grossCents, netCents: money.netCents });
  });
});

describe("the CSV's door and waitlist", () => {
  /** The rows from `heading` to the next blank line. */
  const section = (text: string, heading: string) => {
    const lines = text.split("\r\n");
    const start = lines.findIndex((l) => l.startsWith(`"${heading}"`));
    if (start < 0) return null;
    return lines.slice(start, lines.findIndex((l, i) => i > start && l === ""));
  };
  const endedYesterday = () =>
    api.db.query(`update public.events set starts_at = now() - interval '26 hours', ends_at = now() - interval '1 day' where id = $1`, [
      event.eventId,
    ]);

  it("says Not scanned yet before the event ends, as the page does", async () => {
    await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    expect(section(await csvText(), "At the door (all time)")?.slice(1, 5)).toEqual([
      `"GA","2","Not scanned yet"`,
      `"VIP","0","Not scanned yet"`,
      `"Free list","0","Not scanned yet"`,
      `"Total","2","Not scanned yet"`,
    ]);
  });

  it("says Not scanned for an event that's over with nothing scanned, then the plain counts", async () => {
    const { orderId } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await endedYesterday();
    expect(section(await csvText(), "At the door (all time)")?.slice(1, 5)).toEqual([
      `"GA","2","Not scanned"`,
      `"VIP","0","Not scanned"`,
      `"Free list","0","Not scanned"`,
      `"Total","2","Not scanned"`,
    ]);

    await api.db.query(
      `update public.tickets set checked_in_at = now() where code = (select min(code) from public.tickets where order_id = $1)`,
      [orderId],
    );
    expect(section(await csvText(), "At the door (all time)")?.slice(1, 5)).toEqual([
      `"GA","2","1"`,
      `"VIP","0","0"`,
      `"Free list","0","0"`,
      `"Total","2","1"`,
    ]);
    expect((await report()).attendance?.byTicketType[0]).toMatchObject({ name: "GA", checkedIn: 1, ticketsSold: 2 });
  });

  it("nothing sold: no door section; the waitlist count as on the page", async () => {
    const text = await csvText();
    expect(section(text, "At the door (all time)")).toBeNull();
    expect((await report()).waitlistCount).toBe(0);
    expect(text).toContain(`"People on the waitlist now","0"`);
  });
});

describe("a full refund, and none", () => {
  it("a full refund takes the whole order out", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await refund(paymentIntent, 2 * GA_GROSS, true);
    const body = await report();
    expect(body.totals).toMatchObject({ orders: 0, ticketsSold: 0, ...cents(0, 0) });
    expect(body.attendance).toBeNull();
  });

  it("a partial refund followed by the rest is a full refund", async () => {
    const { paymentIntent } = await paidOrder([{ ticketTypeId: "ga", quantity: 2 }]);
    await refund(paymentIntent, GA_GROSS);
    await refund(paymentIntent, 2 * GA_GROSS, true);
    expect((await report()).totals).toMatchObject({ orders: 0, ticketsSold: 0, ...cents(0, 0) });
  });

  it("an order with no refund is untouched, free tickets in it included", async () => {
    await paidOrder([
      { ticketTypeId: "ga", quantity: 1 },
      { ticketTypeId: "free", quantity: 2 },
    ]);
    expect((await report()).totals).toMatchObject({ orders: 1, ticketsSold: 3, ...cents(GA_GROSS, GA_FEE) });
  });
});
