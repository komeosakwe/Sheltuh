import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { adminGetEvent } from "@/lib/server/handlers/admin-authoring";
import { adminGetTicketHolds, adminReleaseTicketHolds } from "@/lib/server/handlers/admin";
import { runCheckoutExpiry } from "@/lib/server/handlers/checkout-expiry";
import { getMyEvent } from "@/lib/server/handlers/events";
import { listFavourites, putFavourite } from "@/lib/server/handlers/favourites";
import { followOrganiser, listFollowingEvents } from "@/lib/server/handlers/follows";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import { cancelPendingOrder, createCheckout, getOrderPayment, stripeWebhook, TICKET_LOCKED_CODE } from "@/lib/server/handlers/orders";
import { createPromoCode } from "@/lib/server/handlers/promo-codes";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { getTrendingEvents } from "@/lib/server/handlers/trending";
import { resetTicketHoldsMissing } from "@/lib/server/ticket-holds";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent, seatStates } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// The new app on a database without 20261230000000_ga_ticket_holds.sql (left out, not dropped): the app may be
// deployed first, on the live site, and must behave exactly as before holds. Then the migration is applied under the
// running app, with checkouts under way. The tests run in order. (The other order, the previous app on a database
// with it, is in ga-ticket-holds.test.ts: its order insert and its 20-argument hold_seats.)

const TICKETS = [
  { id: "ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 4 },
  { id: "free", name: "Free list", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 4 },
];

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let member: { token: string; userId: string };
let event: EventRecord;
let warn: MockInstance;
let ips = 0;
let sessions = 0;

beforeAll(async () => {
  const testDb = await createTestDb({ without: "20261230000000_ga_ticket_holds.sql" });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_before_${++sessions}`));
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  member = await api.signUp({ email: "mia@example.com" });
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  await enablePayouts(api, organiser.organiserId);
});

beforeEach(() => {
  resetTicketHoldsMissing();
  vi.spyOn(console, "info").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function checkout(body: Record<string, unknown>, options: { eventId?: string; token?: string } = {}) {
  return api.call(createCheckout, {
    token: options.token,
    params: { eventId: options.eventId ?? event.eventId },
    body,
    headers: { "x-forwarded-for": `198.51.100.${(++ips % 250) + 1}` },
  });
}
const ga = (quantity: number) => ({ lineItems: [{ ticketTypeId: "ga", quantity }] });

const statusOf = async (orderId: string) =>
  (await api.db.query<{ status: string }>(`select status::text as status from public.orders where id = $1`, [orderId]))[0].status;

async function pay(orderId: string) {
  const [{ session }] = await api.db.query<{ session: string }>(
    `select stripe_checkout_session_id as session from public.orders where id = $1`,
    [orderId],
  );
  return api.send(
    stripeWebhook,
    stripeWebhookRequest({
      type: "checkout.session.completed",
      id: `evt_${session}`,
      data: {
        object: {
          id: session,
          object: "checkout.session",
          client_reference_id: orderId,
          ...(await sessionAmount(api.db, orderId)),
          payment_status: "paid",
          payment_intent: `pi_${session}`,
          customer_details: { email: "buyer@example.com" },
        },
      },
    }),
  );
}

const cancel = (orderId: string) => api.call(cancelPendingOrder, { params: { sessionId: orderId }, method: "POST" });
const payment = (orderId: string) => api.call(getOrderPayment, { params: { sessionId: orderId } });
const eventPage = async () => {
  const res = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
  expect(res.status).toBe(200);
  return (res.body.ticketTypes as { id: string; remaining?: number; soldOut?: boolean }[]).find((t) => t.id === "ga");
};

/** Every read that shows an event's tickets, each with the event in it. */
async function everyRead() {
  await api.call(putFavourite, { token: member.token, params: { eventId: event.eventId }, method: "PUT" });
  await api.call(followOrganiser, { token: member.token, params: { organiserId: organiser.organiserId }, method: "PUT" });
  const all = {
    page: await api.call(getPublicEventBySlug, { params: { slug: event.slug } }),
    list: await api.call(listPublicEvents),
    trending: await api.call(getTrendingEvents),
    organiser: await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } }),
    favourites: await api.call(listFavourites, { token: member.token }),
    following: await api.call(listFollowingEvents, { token: member.token }),
    host: await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } }),
    admin: await api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } }),
  };
  for (const [name, res] of Object.entries(all)) expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBe(200);
  for (const name of ["page", "list", "organiser", "favourites", "following"] as const) {
    expect(JSON.stringify(all[name].body), name).toContain(event.eventId);
  }
}

describe("before the migration is applied", () => {
  it("the table really is missing", async () => {
    expect(await api.db.query(`select to_regclass('private.ticket_holds') as t`)).toEqual([{ t: null }]);
  });

  it("every page that shows an event reads as before: what's unsold", async () => {
    await everyRead();
    expect(await eventPage()).toMatchObject({ remaining: 4, soldOut: false });
    // Said once, not on every read.
    expect(warn.mock.calls.filter(([m]) => String(m).startsWith("Ticket holds:"))).toHaveLength(1);
  });

  it("two buyers can both be paying for the last tickets, as before: the first to pay gets them, the other is refunded", async () => {
    const [a, b] = [await checkout(ga(3)), await checkout(ga(3))];
    for (const res of [a, b]) {
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      // Nothing about holds in the answer or on the payment page, so nothing is said to the buyer or released on Back.
      expect(res.body).not.toHaveProperty("ticketsHeld");
      const page = await payment(res.body.orderId);
      expect(page.body).toMatchObject({ status: "open" });
      expect(page.body).not.toHaveProperty("ticketsHeld");
    }
    expect(await eventPage()).toMatchObject({ remaining: 4 });

    expect((await pay(b.body.orderId)).status).toBe(200);
    expect((await payment(a.body.orderId)).body).toMatchObject({ status: "sold_out" });
    expect((await pay(a.body.orderId)).status).toBe(200);
    expect(await statusOf(b.body.orderId)).toBe("paid");
    expect(["refunded", "oversold_refund_required"]).toContain(await statusOf(a.body.orderId));
    expect(api.stripe.refunds.create).toHaveBeenCalledTimes(1);
    const late = await checkout(ga(2));
    expect([late.status, late.body.code, late.body.error]).toEqual([409, undefined, 'Only 1 of "GA" left.']);
  });

  it("the app's payment sheet, a promo code, a free booking and its emailed link, and Back all work", async () => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
    // The app's checkout is a signed-in member's.
    const fan = await api.signUp({ email: "fan@example.com" });
    const sheet = await checkout({ ...ga(1), paymentUi: "payment_sheet", buyerEmail: "fan@example.com", buyerName: "Zoë Smith" }, { token: fan.token });
    expect([sheet.status, sheet.body.ticketsHeld]).toEqual([201, undefined]);
    expect((await cancel(sheet.body.orderId)).body.status).toBe("released");

    const code = await api.call(createPromoCode, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { code: "EARLY50", percentOff: 50, maxUses: 1 },
    });
    expect(code.status).toBe(201);
    const discounted = await checkout({ ...ga(1), promoCode: "EARLY50" });
    expect(discounted.status, JSON.stringify(discounted.body)).toBe(201);
    expect((await checkout({ ...ga(1), promoCode: "EARLY50" })).status).toBe(409);
    expect((await cancel(discounted.body.orderId)).body.status).toBe("released");

    const free = { lineItems: [{ ticketTypeId: "free", quantity: 1 }] };
    const own = await checkout({ ...free, buyerEmail: "mia@example.com" }, { token: member.token });
    expect([200, 201]).toContain(own.status);
    const guest = await checkout({ ...free, buyerEmail: "fan@example.com" });
    expect(guest.status).toBe(202);
    await api.runDeferred();
    const link = api.sendEmail.mock.calls.map(([m]) => m.text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/)?.[1]).filter(Boolean).at(-1);
    expect((await api.call(confirmFreeOrder, { body: { token: link } })).status).toBe(200);
  });

  it("seats beside general admission tickets: the seats are held as before, the tickets aren't", async () => {
    const { event: seated, map } = await seatedEvent(api, organiser, admin);
    const res = await checkout(
      { ...ga(10), seats: { mapVersion: map.version, seatIds: ["A1"] } },
      { eventId: seated.eventId },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await seatStates(api, seated.eventId)).A1).toBe(`held:${res.body.orderId}`);
    expect((await payment(res.body.orderId)).body).not.toHaveProperty("ticketsHeld");
    expect((await checkout(ga(1), { eventId: seated.eventId })).status).toBe(201);
    expect((await pay(res.body.orderId)).status).toBe(200);
    expect(await statusOf(res.body.orderId)).toBe("paid");
  });

  it("the timer that ends overdue checkouts, the daily clean-up and the admin's button run", async () => {
    const overdue = await checkout(ga(1));
    await api.db.query(`update public.orders set created_at = now() - interval '25 minutes' where id = $1`, [overdue.body.orderId]);
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ released: 1, failed: 0, holdsHigh: 0 });
    expect(await statusOf(overdue.body.orderId)).toBe("failed");
    expect(await api.db.query(`select * from private.purge_operational_data()`)).toHaveLength(1);
    const release = (eventId: string) =>
      api.call(adminReleaseTicketHolds, {
        token: admin.token, params: { eventId }, method: "POST", body: { release: true, stopMinutes: 60 },
      });
    const state = (eventId: string) => api.call(adminGetTicketHolds, { token: admin.token, params: { eventId } });
    for (const ask of [release, state]) {
      const res = await ask(event.eventId);
      expect([res.status, res.body]).toEqual([200, { orders: 0, people: 0, stoppedUntil: null }]);
      expect((await ask("00000000-0000-4000-8000-000000000000")).status).toBe(404);
    }
  });

  it("an overdue order Stripe already has the payment for is left to the webhook, as before", async () => {
    const paid = await checkout(ga(1));
    await api.db.query(`update public.orders set created_at = now() - interval '16 minutes' where id = $1`, [paid.body.orderId]);
    api.stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error("Only open sessions can be expired"));
    api.stripe.checkout.sessions.retrieve.mockResolvedValueOnce({ status: "complete", payment_status: "paid" } as never);
    expect(await runCheckoutExpiry(api.deps)).toMatchObject({ complete: 1, failed: 0 });
    expect(await statusOf(paid.body.orderId)).toBe("pending");
    expect((await cancel(paid.body.orderId)).status).toBe(200);
  });

  it("a ticket type that opens after another still waits until that one is really sold", async () => {
    const staged = await publishedEvent(api, organiser, admin, {
      title: "Staged",
      ticketTypes: [{ ...TICKETS[0], id: "early", quantityAvailable: 1 }, { ...TICKETS[0], id: "second", opensAfterPrevious: true }],
    });
    const buy = (ticketTypeId: string) => checkout({ lineItems: [{ ticketTypeId, quantity: 1 }] }, { eventId: staged.eventId });
    const early = await buy("early");
    expect(early.status).toBe(201);
    expect((await buy("second")).body.code).toBe(TICKET_LOCKED_CODE);
    expect((await pay(early.body.orderId)).status).toBe(200);
    expect((await buy("second")).status).toBe(201);
  });
});

describe("the migration applied under the running app", () => {
  let underWay: string;

  it("a checkout started before it can still be paid, and holds start by themselves within half a minute", async () => {
    await api.db.query(`update public.ticket_types set quantity_available = 7 where event_id = $1 and id = 'ga'`, [event.eventId]);
    underWay = (await checkout(ga(2))).body.orderId; // 3 sold, 4 left.
    await applyMissing();

    // For up to half a minute the app still makes checkouts as before: the database takes them, holding nothing.
    const between = await checkout(ga(1));
    expect([between.status, between.body.ticketsHeld]).toEqual([201, undefined]);
    expect(await api.db.query(`select count(*)::int as n from private.ticket_holds`)).toEqual([{ n: 0 }]);
    expect((await cancel(between.body.orderId)).body.status).toBe("released");
    expect((await pay(underWay)).status).toBe(200);
    expect(await statusOf(underWay)).toBe("paid");

    const later = Date.now() + 31_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    const after = await checkout(ga(1));
    expect([after.status, after.body.ticketsHeld]).toEqual([201, true]);
    expect((await cancel(after.body.orderId)).body.status).toBe("released");
  });

  it("from then on the last tickets are held for whoever is paying", async () => {
    const first = await checkout(ga(2));
    expect([first.status, first.body.ticketsHeld]).toEqual([201, true]);
    expect((await payment(first.body.orderId)).body).toMatchObject({ status: "open", ticketsHeld: true });
    expect(await eventPage()).toMatchObject({ remaining: 0, soldOut: false });
    expect((await checkout(ga(1))).body.code).toBe("tickets_held");
    await everyRead();
    expect((await pay(first.body.orderId)).status).toBe(200);
    expect(await statusOf(first.body.orderId)).toBe("paid");
  });
});
