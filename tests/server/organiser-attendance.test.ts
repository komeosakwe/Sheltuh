import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { ATTENDANCE_SQL, getMyEventsSummary, getMyOverview } from "@/lib/server/handlers/organiser-summary";
import { createCheckout, stripeWebhook } from "@/lib/server/handlers/orders";
import { sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent } from "./helpers/fixtures";
import { member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";
import { accept, checkIn, codesOf, mintToken, offer, transferWorld, type TransferWorld } from "./helpers/ticket-transfers";

/** The Events tab's attendance counts (OrganiserEventSummary.attendance): tickets, checked in, transfers. */

let api: TestApi;
let reset: () => Promise<void>;
let world: TransferWorld;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  vi.spyOn(console, "info").mockImplementation(() => {});
  // Any warning logged along the way stays out of the output; none is what these tests are about.
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // Sending tickets is behind its switch (lib/ticket-transfers flag).
  vi.stubEnv("NEXT_PUBLIC_TICKET_TRANSFERS", "1");
  world = await transferWorld(api);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A paid order of `quantity` GA tickets: checkout, then its own signed webhook (a Stripe event id per order). */
async function paidOrder(quantity: number, email: string) {
  const res = await api.call(createCheckout, {
    params: { eventId: world.eventId },
    body: { lineItems: [{ ticketTypeId: "ga", quantity }], buyerEmail: email },
  });
  expect(res.status).toBe(201);
  const orderId = res.body.orderId as string;
  const paid = await api.send(
    stripeWebhook,
    stripeWebhookRequest({
      id: `evt_paid_${orderId}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: `cs_paid_${orderId}`,
          object: "checkout.session",
          client_reference_id: orderId,
          ...(await sessionAmount(api.db, orderId)),
          payment_status: "paid",
          payment_intent: `pi_${orderId}`,
          customer_details: { email },
        },
      },
    }),
  );
  expect(paid.status).toBe(200);
  await api.runDeferred();
  const [{ status }] = await api.db.query<{ status: string }>(`select status::text as status from public.orders where id = $1`, [orderId]);
  expect(status).toBe("paid");
  return { orderId, access: res.body.orderAccess as string };
}

const items = async (token = world.organiser.token) => {
  const res = await api.call(getMyEventsSummary, { token });
  expect(res.status).toBe(200);
  return Object.fromEntries((res.body.items as OrganiserEventSummary[]).map((i) => [i.eventId, i]));
};

describe("attendance on the Events tab", () => {
  it("counts tickets of paid orders, those checked in, and transfers accepted", async () => {
    const first = await paidOrder(3, "alex@example.com");
    const second = await paidOrder(2, "jo@example.com");
    // Sent but not accepted: not counted.
    await offer(api, second);
    // Accepted.
    const transferId = await offer(api, first);
    const token = await mintToken(api, transferId);
    expect((await accept(api, token, await member(api, { email: "sam@example.com" }))).status).toBe(200);
    // Every code of the first order at the door: the one passed on no longer gets in with the buyer's code.
    const results: string[] = [];
    for (const code of await codesOf(api, first.orderId)) results.push((await checkIn(api, world, code)).body.outcome);
    expect(results.filter((r) => r === "admitted")).toHaveLength(2);

    expect((await items())[world.eventId].attendance).toEqual({ tickets: 5, checkedIn: 2, transfers: 1 });
  });

  it("leaves out refunded orders, and is zero with no orders", async () => {
    const kept = await paidOrder(1, "alex@example.com");
    const refunded = await paidOrder(2, "jo@example.com");
    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [refunded.orderId]);
    const [code] = await codesOf(api, kept.orderId);
    expect((await checkIn(api, world, code)).body.outcome).toBe("admitted");
    const quiet = await publishedEvent(api, world.organiser, world.admin, {
      title: "Quiet",
      ticketTypes: [{ id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 5 }],
    });

    const byId = await items();
    expect(byId[world.eventId].attendance).toEqual({ tickets: 1, checkedIn: 1, transfers: 0 });
    expect(byId[quiet.eventId].attendance).toEqual({ tickets: 0, checkedIn: 0, transfers: 0 });
  });

  it("is absent on external events and the Overview, and never another organiser's", async () => {
    const external = await publishedEvent(api, world.organiser, world.admin, {
      title: "External",
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon-static",
      ticketTypes: [],
    });
    await paidOrder(2, "alex@example.com");
    const byId = await items();
    expect(byId[external.eventId]).not.toHaveProperty("attendance");

    const overview = await api.call(getMyOverview, { token: world.organiser.token });
    expect(overview.status).toBe(200);
    expect(JSON.stringify(overview.body)).not.toContain("attendance");

    const other = await approvedOrganiser(api, world.admin, { contactEmail: "other-org@example.com" });
    const theirs = await api.call(getMyEventsSummary, { token: other.token });
    expect(theirs.body.items).toEqual([]);
    // The query itself refuses an event that isn't the organiser's.
    expect(await api.db.query(ATTENDANCE_SQL, [[world.eventId], other.organiserId])).toEqual([]);
  });
});
