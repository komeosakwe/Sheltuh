import postgres from "postgres";
import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PROMO_CODES_PER_EVENT, type PromoCode, type TicketTypeSales } from "@/lib/api/types";
import { calculateBookingFeeCents } from "@/lib/fees";
import { PROMO_CODE_INVALID } from "@/lib/promo-codes";
import { runCheckoutExpiry } from "@/lib/server/handlers/checkout-expiry";
import { getEventOrders } from "@/lib/server/handlers/event-orders";
import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import { getEventAnalytics } from "@/lib/server/handlers/analytics";
import { cancelPendingOrder, createCheckout, getOrderPayment, stripeWebhook } from "@/lib/server/handlers/orders";
import {
  createPromoCode,
  deletePromoCode,
  listPromoCodes,
  lookUpPromoCode,
  updatePromoCode,
} from "@/lib/server/handlers/promo-codes";
import { CHECKOUT_LIMITS } from "@/lib/server/checkout-attempts";
import { runOrderTransfers } from "@/lib/server/order-transfers";
import { CLIENT_LIMITS_UNAVAILABLE } from "@/lib/server/client-limits";
import { PROMO_CODE_LIMIT, PROMO_LOOKUP_LIMIT, WRONG_CODE_ALERT } from "@/lib/server/promo-codes";
import { runHandler } from "@/lib/server/route";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, NO_CLIENT_IP, OPS_ALERT_EMAIL, SITE_URL, sessionAmount, stripeWebhookRequest, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { seatedEvent } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// Promo codes (docs/architecture.md, "Promo codes"; lib/server/promo-codes.ts,
// lib/server/handlers/promo-codes.ts, supabase/migrations/20261228000000_promo_codes.sql).

const EMAIL = "fan@example.com";
const TICKETS = [
  { id: "ga", name: "GA", priceCents: 2400, feePolicy: "buyer-pays", quantityAvailable: 100 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
  { id: "crew", name: "Crew of 4", priceCents: 8000, feePolicy: "buyer-pays", quantityAvailable: 40, admits: 4 },
  { id: "rsvp", name: "RSVP", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 20 },
];

const EXTERNAL = {
  title: "Elsewhere",
  ticketingMode: "external",
  externalTicketUrl: "https://events.humanitix.com/neon-static",
  ticketTypes: [],
};

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

async function setUp() {
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  await enablePayouts(api, organiser.organiserId);
  let n = 0;
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_${++n}`));
}

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  vi.stubEnv("NEXT_PUBLIC_SUPPORT_SHELTUH", "1");
  vi.stubEnv("APP_PAYMENT_SHEET", "1");
  vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
  await setUp();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Body = Record<string, unknown>;
const as = (token: string | undefined, eventId = event.eventId) => ({ token, params: { eventId } });
const create = (body: Body, eventId = event.eventId, token: string | undefined = organiser.token) =>
  api.call(createPromoCode, { ...as(token, eventId), body });
const list = async () => (await api.call(listPromoCodes, as(organiser.token))).body.items as PromoCode[];
const only = async () => (await list())[0];
const patch = (promoCodeId: string, body: Body, token: string | undefined = organiser.token) =>
  api.call(updatePromoCode, { token, params: { eventId: event.eventId, promoCodeId }, method: "PATCH", body });
const remove = (promoCodeId: string, token: string | undefined = organiser.token, eventId = event.eventId) =>
  api.call(deletePromoCode, { token, params: { eventId, promoCodeId }, method: "DELETE" });

async function made(body: Body, eventId = event.eventId): Promise<PromoCode> {
  const res = await create(body, eventId);
  if (res.status !== 201) throw new Error(`createPromoCode: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

const lookUp = (code: unknown, { ip, eventId = event.eventId }: { ip?: string; eventId?: string } = {}) =>
  api.call(lookUpPromoCode, { params: { eventId }, body: { code }, headers: ip ? { "x-forwarded-for": ip } : {} });

const line = (ticketTypeId: string, quantity = 1) => ({ ticketTypeId, quantity });
const basket = (promoCode?: unknown, lineItems: unknown[] = [line("ga")], extra: Body = {}) => ({
  lineItems,
  buyerEmail: EMAIL,
  ...(promoCode === undefined ? {} : { promoCode }),
  ...extra,
});

function checkout(body: Body, options: { key?: string; token?: string; ip?: string; eventId?: string } = {}) {
  return api.call(createCheckout, {
    ...as(options.token, options.eventId),
    body,
    headers: {
      ...(options.key ? { "idempotency-key": options.key } : {}),
      ...(options.ip ? { "x-forwarded-for": options.ip } : {}),
    },
  });
}

async function bought(body: Body, options: Parameters<typeof checkout>[1] = {}): Promise<string> {
  const res = await checkout(body, options);
  if (res.status !== 201) throw new Error(`createCheckout: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.orderId ?? new URL(res.body.url).searchParams.get("session_id")!;
}

interface OrderRow {
  id: string;
  status: string;
  line_items: { ticketTypeId: string; unitPriceCents: number; quantity: number; promo?: { codeId: string; code: string; fullPriceCents: number } }[];
  subtotal_cents: number;
  buyer_fee_cents: number;
  total_cents: number;
  application_fee_cents: number;
  support_cents: number;
  promo_code_id: string | null;
}
const orders = () => api.db.query<OrderRow>(`select * from public.orders order by created_at, id`);
const order = async (id: string) => (await api.db.query<OrderRow>(`select * from public.orders where id = $1`, [id]))[0];

async function sessionEvent(type: string, orderId: string, extra: Body = {}) {
  const [row] = await api.db.query<{ sid: string }>(
    `select stripe_checkout_session_id as sid from public.orders where id = $1`,
    [orderId],
  );
  return api.send(
    stripeWebhook,
    stripeWebhookRequest({
      type,
      data: {
        object: {
          id: row.sid,
          object: "checkout.session",
          client_reference_id: orderId,
          mode: "payment",
          ...(await sessionAmount(api.db, orderId)),
          metadata: { orderId },
          ...extra,
        },
      },
    }),
  );
}

const pay = (orderId: string) =>
  sessionEvent("checkout.session.completed", orderId, {
    status: "complete",
    payment_status: "paid",
    payment_intent: `pi_${orderId}`,
    customer_details: { email: EMAIL },
  });

const refund = (orderId: string, cents: number, whole: boolean) =>
  api.send(
    stripeWebhook,
    stripeWebhookRequest({
      type: "charge.refunded",
      data: {
        object: { id: `ch_${orderId}`, object: "charge", payment_intent: `pi_${orderId}`, amount_refunded: cents, refunded: whole },
      },
    }),
  );

const invalid = {
  error: PROMO_CODE_INVALID,
  fieldErrors: { promoCode: PROMO_CODE_INVALID },
  code: "promo_code_invalid",
};
const expectInvalid = (res: { status: number; body: unknown; headers: Headers }) => {
  expect([res.status, res.body, res.headers.get("cache-control")]).toEqual([409, invalid, "private, no-store"]);
};

const uuid = () => crypto.randomUUID();
const tokens = () =>
  api.sendEmail.mock.calls.flatMap(([message]) => message.text.match(/\/checkout\/confirm#token=([A-Za-z0-9_-]+)/)?.[1] ?? []);
const confirm = (token: string) => api.call(confirmFreeOrder, { body: { token } });

/** A guest's free booking: its emailed link's token. */
async function guestLink(body: Body): Promise<string> {
  const before = tokens().length;
  const res = await checkout(body);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await api.runDeferred();
  expect(tokens()).toHaveLength(before + 1);
  return tokens()[before];
}

// ---------------------------------------------------------------------------
// The host's routes
// ---------------------------------------------------------------------------

describe("who can manage an event's codes", () => {
  it("401 signed out, 403 without an approved organiser, 404 for someone else's event or code", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20 });
    const member = await api.signUp();
    const other = await approvedOrganiser(api, admin);
    const expected: [string | undefined, number][] = [
      [undefined, 401],
      [member.token, 403],
      [other.token, 404],
      [admin.token, 403],
    ];
    for (const [token, status] of expected) {
      const results = [
        await api.call(listPromoCodes, as(token)),
        await create({ code: "OTHER", percentOff: 10 }, event.eventId, token ?? ""),
        await patch(promoCodeId, { active: false }, token ?? ""),
        await remove(promoCodeId, token ?? ""),
      ];
      expect(results.map((r) => r.status)).toEqual([status, status, status, status]);
    }
    // The code of another event of the organiser's own.
    const second = await publishedEvent(api, organiser, admin, { title: "Second", ticketTypes: TICKETS });
    expect((await remove(promoCodeId, organiser.token, second.eventId)).status).toBe(204);
    const params = { eventId: second.eventId, promoCodeId };
    expect((await api.call(updatePromoCode, { token: organiser.token, params, method: "PATCH", body: { active: false } })).status).toBe(404);
    expect((await patch("not-a-uuid", {})).status).toBe(404);
    expect((await patch(uuid(), {})).status).toBe(404);
    expect((await remove("not-a-uuid")).status).toBe(404);
    expect(await list()).toMatchObject([{ promoCodeId, status: "active" }]);
  });

  it("a suspended organiser is 403", async () => {
    await api.db.query(`update public.organisers set status = 'rejected' where id = $1`, [organiser.organiserId]);
    expect((await api.call(listPromoCodes, as(organiser.token))).status).toBe(403);
  });
});

describe("making a code", () => {
  it("201 with the whole code, upper-cased; listed newest first", async () => {
    const res = await create({ code: " early20 ", percentOff: 20 });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({
      promoCodeId: expect.any(String),
      code: "EARLY20",
      percentOff: 20,
      amountOffCents: null,
      ticketTypeIds: null,
      maxUses: null,
      endsOn: null,
      status: "active",
      uses: 0,
      orders: 0,
      grossCents: 0,
      createdAt: expect.any(String),
    });
    const second = await made({
      code: "TENOFF",
      amountOffCents: 1000,
      percentOff: null,
      ticketTypeIds: ["ga", "vip", "ga"],
      maxUses: 50,
      endsOn: "2027-03-01",
    });
    expect(second).toMatchObject({
      percentOff: null,
      amountOffCents: 1000,
      ticketTypeIds: ["ga", "vip"],
      maxUses: 50,
      endsOn: "2027-03-01",
    });
    expect(await list()).toEqual([second, res.body]);
  });

  it.each<[string, Body, string]>([
    ["no code", { code: "  " }, "code"],
    ["a code that isn't text", { code: 123 }, "code"],
    ["a code with a space", { code: "EARLY 20" }, "code"],
    ["a code of 2 characters", { code: "AB" }, "code"],
    ["no discount", { percentOff: undefined }, "percentOff"],
    ["both discounts", { amountOffCents: 100 }, "percentOff"],
    ["0%", { percentOff: 0 }, "percentOff"],
    ["101%", { percentOff: 101 }, "percentOff"],
    ["a part of a percent", { percentOff: 12.5 }, "percentOff"],
    ["a percentage as text", { percentOff: "20" }, "percentOff"],
    ["no dollars", { percentOff: undefined, amountOffCents: 0 }, "amountOffCents"],
    ["more than A$10,000", { percentOff: undefined, amountOffCents: 1_000_001 }, "amountOffCents"],
    ["no tickets chosen", { ticketTypeIds: [] }, "ticketTypeIds"],
    ["tickets that aren't a list", { ticketTypeIds: "ga" }, "ticketTypeIds"],
    ["another event's ticket", { ticketTypeIds: ["ga", "nope"] }, "ticketTypeIds"],
    ["a free ticket", { ticketTypeIds: ["rsvp"] }, "ticketTypeIds"],
    ["a limit of 0", { maxUses: 0 }, "maxUses"],
    ["a limit past the most", { maxUses: 100_001 }, "maxUses"],
    ["a date that doesn't exist", { endsOn: "2027-02-30" }, "endsOn"],
    ["a date in the past", { endsOn: "2020-01-01" }, "endsOn"],
    ["a group ticket made free", { percentOff: 100, ticketTypeIds: ["crew"] }, "percentOff"],
  ])("400 for %s", async (_name, change, field) => {
    const res = await create({ code: "EARLY20", percentOff: 20, ...change });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors)).toEqual([field]);
    expect(await list()).toEqual([]);
  });

  it("400 for a discount that makes nothing cheaper, or an event with no paid tickets", async () => {
    const cheap = await publishedEvent(api, organiser, admin, {
      title: "Cheap",
      ticketTypes: [{ id: "one", name: "One", priceCents: 100, feePolicy: "buyer-pays", quantityAvailable: 5 }],
    });
    expect((await create({ code: "HALF", percentOff: 50 }, cheap.eventId)).body.fieldErrors).toHaveProperty("percentOff");
    expect((await create({ code: "CENTS", amountOffCents: 50 }, cheap.eventId)).body.fieldErrors).toHaveProperty("amountOffCents");
    expect((await create({ code: "FREE", percentOff: 100 }, cheap.eventId)).status).toBe(201);
    const free = await publishedEvent(api, organiser, admin, { title: "Free", ticketTypes: [TICKETS[3]] });
    expect((await create({ code: "FREE", percentOff: 100 }, free.eventId)).body.fieldErrors).toHaveProperty("ticketTypeIds");
  });

  it("409 for the same code in any case, but another event can have it; 409 past the most codes", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    const again = await create({ code: "early20", percentOff: 50 });
    expect([again.status, Object.keys(again.body.fieldErrors)]).toEqual([409, ["code"]]);
    const other = await publishedEvent(api, organiser, admin, { title: "Other", ticketTypes: TICKETS });
    await made({ code: "EARLY20", percentOff: 50 }, other.eventId);
    for (let i = 1; i < MAX_PROMO_CODES_PER_EVENT; i++) await made({ code: `CODE${i}`, percentOff: 20 });
    const over = await create({ code: "ONEMORE", percentOff: 20 });
    expect([over.status, over.body.fieldErrors]).toEqual([409, undefined]);
    expect(await list()).toHaveLength(MAX_PROMO_CODES_PER_EVENT);
  });

  it("works on a draft; 409 with reserved seating or external ticketing", async () => {
    const draft = await draftEvent(api, organiser, { title: "Draft", ticketTypes: TICKETS });
    expect((await create({ code: "EARLY20", percentOff: 20 }, draft.eventId)).status).toBe(201);
    const { event: seated } = await seatedEvent(api, organiser, admin, { overrides: { title: "Seated" } });
    expect((await create({ code: "EARLY20", percentOff: 20 }, seated.eventId)).status).toBe(409);
    const elsewhere = await publishedEvent(api, organiser, admin, EXTERNAL);
    expect((await create({ code: "EARLY20", percentOff: 20 }, elsewhere.eventId)).status).toBe(409);
  });
});

describe("changing and deleting a code", () => {
  it("on/off, limit and last day; a field left out is unchanged, null clears it; nothing else changes", async () => {
    const code = await made({ code: "EARLY20", percentOff: 20, maxUses: 5, endsOn: "2027-03-01" });
    expect((await patch(code.promoCodeId, { active: false })).body).toEqual({ ...code, status: "off" });
    expect((await patch(code.promoCodeId, { maxUses: 9 })).body).toEqual({ ...code, status: "off", maxUses: 9 });
    expect((await patch(code.promoCodeId, { active: true, maxUses: null, endsOn: null })).body).toEqual({
      ...code,
      maxUses: null,
      endsOn: null,
    });
    // The code, its discount and its tickets are fixed: sent anyway, they're ignored.
    const fixed = await patch(code.promoCodeId, { code: "OTHER", percentOff: 90, ticketTypeIds: ["vip"] });
    expect(fixed.body).toEqual({ ...code, maxUses: null, endsOn: null });
  });

  it("400 for a bad field, changing nothing", async () => {
    const code = await made({ code: "EARLY20", percentOff: 20 });
    for (const [body, field] of [
      [{ active: "no" }, "active"],
      [{ active: null }, "active"],
      [{ active: false, maxUses: 0 }, "maxUses"],
      [{ active: false, endsOn: "2020-01-01" }, "endsOn"],
    ] as const) {
      const res = await patch(code.promoCodeId, body);
      expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, [field]]);
    }
    expect(await only()).toEqual(code);
  });

  it("deleted while unused, again without complaint; 409 once any order has used it, whatever became of the order", async () => {
    const unused = await made({ code: "UNUSED", percentOff: 20 });
    expect((await remove(unused.promoCodeId)).status).toBe(204);
    expect((await remove(unused.promoCodeId)).status).toBe(204);
    const used = await made({ code: "USED", percentOff: 20 });
    const orderId = await bought(basket("USED"));
    await api.call(cancelPendingOrder, { params: { sessionId: orderId }, method: "POST" });
    expect((await order(orderId)).status).toBe("failed");
    const res = await remove(used.promoCodeId);
    expect([res.status, res.body.code]).toEqual([409, "promo_code_used"]);
    expect(await list()).toHaveLength(1);
  });
});

describe("a code's numbers and status", () => {
  it("paid orders and takings (support left out); a part refund keeps the use, a full one gives it back", async () => {
    await made({ code: "EARLY20", percentOff: 20, maxUses: 2 });
    const first = await bought(basket("EARLY20", [line("ga", 2)], { supportCents: 500 }));
    expect(await only()).toMatchObject({ uses: 1, orders: 0, grossCents: 0, status: "active" });
    await pay(first);
    expect(await only()).toMatchObject({ uses: 1, orders: 1, grossCents: 4170 });
    const second = await bought(basket("EARLY20", [line("vip")]));
    await pay(second);
    expect(await only()).toMatchObject({ uses: 2, orders: 2, grossCents: 4170 + 6400, status: "used_up" });
    await refund(second, 100, false);
    expect(await only()).toMatchObject({ uses: 2, orders: 2, status: "used_up" });
    expectInvalid(await checkout(basket("EARLY20")));
    await refund(second, 6400, true);
    expect(await only()).toMatchObject({ uses: 1, orders: 1, grossCents: 4170, status: "active" });
    expect((await checkout(basket("EARLY20"))).status).toBe(201);
  });

  it("the last day ends at midnight in the event's own zone", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20, endsOn: "2027-01-10" });
    const at = async (zone: string, instant: string) => {
      await api.db.query(`update public.events set time_zone = $2, state = $3 where id = $1`, [
        event.eventId,
        zone,
        zone === "Australia/Perth" ? "WA" : "VIC",
      ]);
      const [row] = await api.db.query<{ state: string }>(
        `select private.promo_code_state($1, null, $2::text::timestamptz) as state`,
        [promoCodeId, instant],
      );
      return row.state;
    };
    // Melbourne is UTC+11 in January, Perth UTC+8.
    expect(await at("Australia/Melbourne", "2027-01-10T12:59:59Z")).toBe("active");
    expect(await at("Australia/Melbourne", "2027-01-10T13:00:00Z")).toBe("ended");
    expect(await at("Australia/Perth", "2027-01-10T15:59:59Z")).toBe("active");
    expect(await at("Australia/Perth", "2027-01-10T16:00:00Z")).toBe("ended");
  });

  it("off before ended before used up", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    await bought(basket("EARLY20"));
    expect((await only()).status).toBe("used_up");
    await api.db.query(`update private.event_promo_codes set ends_on = '2020-01-01'`);
    expect((await only()).status).toBe("ended");
    await patch(promoCodeId, { active: false });
    expect((await only()).status).toBe("off");
  });
});

// ---------------------------------------------------------------------------
// The lookup
// ---------------------------------------------------------------------------

describe("when the per-client limits can't be applied (no client IP, or no secret)", () => {
  const unavailable = { code: "client_limits_unavailable", error: CLIENT_LIMITS_UNAVAILABLE };
  const noSecret = () => ({
    ...api.deps,
    stripeWebhookSecret: () => {
      throw new Error("Missing required environment variable: STRIPE_WEBHOOK_SECRET");
    },
  });
  const post = (body: Body) =>
    new Request(`${SITE_URL}/api/test`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
      body: JSON.stringify(body),
    });

  it("a lookup is refused (503) before the code is looked at, logged without the code", async () => {
    await made({ code: "SPRING", percentOff: 20 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const noIp = await api.call(lookUpPromoCode, { params: { eventId: event.eventId }, body: { code: "SPRING" }, headers: NO_CLIENT_IP });
    expect([noIp.status, noIp.body]).toEqual([503, unavailable]);
    expect(warn).toHaveBeenCalledWith("A promo code lookup without a client IP header: refused, as its per-client limit can't be applied.");
    const res = await runHandler(lookUpPromoCode, post({ code: "SPRING" }), { eventId: event.eventId }, noSecret());
    expect([res.status, await res.json()]).toEqual([503, unavailable]);
    expect(error).toHaveBeenCalledWith("RATE_LIMIT_SECRET isn't set (nor STRIPE_WEBHOOK_SECRET): a promo code lookup was refused.");
    expect(JSON.stringify([warn.mock.calls, error.mock.calls])).not.toMatch(/spring/i);
    expect(await api.db.query(`select 1 from private.client_rate_limits`)).toEqual([]);
    // With a client IP and the secret, the same lookup works.
    expect((await lookUp("SPRING")).status).toBe(200);
  });

  it("a checkout with a code is refused (503), free or paid; a free booking without a code still goes ahead", async () => {
    await made({ code: "FREEBIE", percentOff: 100 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const free = await api.call(createCheckout, {
      params: { eventId: event.eventId },
      body: basket("FREEBIE"),
      headers: NO_CLIENT_IP,
    });
    expect([free.status, free.body]).toEqual([503, unavailable]);
    const res = await runHandler(createCheckout, post(basket("FREEBIE")), { eventId: event.eventId }, noSecret());
    expect([res.status, await res.json()]).toEqual([503, unavailable]);
    expect(await orders()).toEqual([]);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    // No code: a free booking isn't limited per client this way, so it goes ahead without a client IP.
    const rsvp = await api.call(createCheckout, {
      params: { eventId: event.eventId },
      body: basket(undefined, [line("rsvp")]),
      headers: NO_CLIENT_IP,
    });
    expect(rsvp.status).toBe(202);
  });
});

describe("looking a code up", () => {
  it("the prices of the tickets it makes cheaper, and nothing else about it", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    const res = await lookUp(" early20 ");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({
      code: "EARLY20",
      prices: [
        { ticketTypeId: "ga", priceCents: 1920 },
        { ticketTypeId: "vip", priceCents: 6400 },
        { ticketTypeId: "crew", priceCents: 6400 },
      ],
    });
    await made({ code: "FREEBIE", percentOff: 100 });
    // Not the group ticket: a code can't make it free.
    expect((await lookUp("FREEBIE")).body.prices).toEqual([
      { ticketTypeId: "ga", priceCents: 0 },
      { ticketTypeId: "vip", priceCents: 0 },
    ]);
    await made({ code: "VIPONLY", amountOffCents: 1000, ticketTypeIds: ["vip"] });
    expect((await lookUp("VIPONLY")).body.prices).toEqual([{ ticketTypeId: "vip", priceCents: 7000 }]);
  });

  it("one identical answer for every code that can't be used", async () => {
    const other = await publishedEvent(api, organiser, admin, { title: "Other", ticketTypes: TICKETS });
    await made({ code: "ELSEWHERE", percentOff: 20 }, other.eventId);
    const off = await made({ code: "OFF", percentOff: 20 });
    await patch(off.promoCodeId, { active: false });
    await made({ code: "ENDED", percentOff: 20, endsOn: "2027-01-01" });
    await api.db.query(`update private.event_promo_codes set ends_on = '2020-01-01' where code = 'ENDED'`);
    await made({ code: "USEDUP", percentOff: 20, maxUses: 1 });
    await bought(basket("USEDUP"));
    await made({ code: "GONE", percentOff: 20, ticketTypeIds: ["vip"] });
    await api.db.query(`delete from public.ticket_types where event_id = $1 and id = 'vip'`, [event.eventId]);
    const answers = [];
    for (const code of ["NOSUCH", "ELSEWHERE", "OFF", "ENDED", "USEDUP", "GONE", "no", "EARLY 20", "'; drop table x", "x".repeat(500)]) {
      const res = await lookUp(code);
      expectInvalid(res);
      answers.push(JSON.stringify([res.status, res.body, [...res.headers]]));
      // The checkout says the very same.
      const bad = await checkout(basket(code));
      expect([bad.status, bad.body]).toEqual([res.status, res.body]);
    }
    expect(new Set(answers).size).toBe(1);
  });

  it("400 without a code; 404 when it isn't on sale; 409 once it has ended or sells elsewhere, in the checkout's words", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    for (const code of [undefined, null, "", "  ", 20, ["EARLY20"]]) {
      const res = await lookUp(code);
      expect([res.status, res.body.fieldErrors]).toEqual([400, { promoCode: "Enter a code." }]);
    }
    const draft = await draftEvent(api, organiser, { title: "Draft", ticketTypes: TICKETS });
    for (const eventId of [uuid(), "nope", draft.eventId]) expect((await lookUp("EARLY20", { eventId })).status).toBe(404);
    await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = $1`, [
      event.eventId,
    ]);
    const [looked, tried] = [await lookUp("EARLY20"), await checkout(basket())];
    expect([looked.status, looked.body]).toEqual([409, { error: "This event has ended." }]);
    expect(looked.body).toEqual(tried.body);
    const { eventId } = await publishedEvent(api, organiser, admin, EXTERNAL);
    const [away, awayTried] = [await lookUp("EARLY20", { eventId }), await checkout(basket(), { eventId })];
    expect([away.status, away.body]).toEqual([409, awayTried.body]);
  });

  it("60 wrong tries per client, lookups and checkouts together, then a 429; other clients and checkouts without a code go on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await made({ code: "EARLY20", percentOff: 20 });
    const ip = "203.0.113.7";
    for (let i = 0; i < PROMO_CODE_LIMIT.hits - 1; i++) expectInvalid(await lookUp(`GUESS${i}`, { ip }));
    // The last try, as often as it's a good one.
    for (let i = 0; i < 3; i++) expect((await lookUp("EARLY20", { ip })).status).toBe(200);
    expectInvalid(await checkout(basket("WRONG"), { ip }));
    for (const res of [await lookUp("EARLY20", { ip }), await checkout(basket("EARLY20"), { ip })]) {
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([429, "client_rate_limited", "600"]);
    }
    expect(await orders()).toEqual([]);
    expect((await checkout(basket(), { ip })).status).toBe(201);
    expect((await lookUp("EARLY20", { ip: "198.51.100.4" })).status).toBe(200);
  });

  it("a code that works isn't counted: more than 60 buyers from one address, lookup and checkout each", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await made({ code: "FREEBIE", percentOff: 100 });
    const ip = "203.0.113.7";
    for (let i = 0; i < PROMO_CODE_LIMIT.hits + 5; i++) {
      expect((await lookUp("EARLY20", { ip })).status).toBe(200);
      // The address's other limits (20 card checkouts an event) are not this one's business.
      await api.db.query(`delete from private.client_rate_limits where bucket <> $1`, [PROMO_CODE_LIMIT.bucket]);
      expect((await checkout(basket("EARLY20"), { ip, key: uuid() })).status).toBe(201);
    }
    // At once too (a counter never goes below 1, so that's one fewer than the limit).
    const atOnce = await Promise.all(Array.from({ length: PROMO_CODE_LIMIT.hits - 1 }, () => lookUp("EARLY20", { ip })));
    expect(new Set(atOnce.map((r) => r.status))).toEqual(new Set([200]));
    const [{ hits }] = await api.db.query<{ hits: number }>(`select hits from private.client_rate_limits where bucket = $1`, [
      PROMO_CODE_LIMIT.bucket,
    ]);
    expect(hits).toBeLessThan(5);
  });

  it("wrong tries at once can't get past 60, nor do good ones between them win any more", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await made({ code: "VIPONLY", percentOff: 20, ticketTypeIds: ["vip"] });
    const ip = "203.0.113.7";
    const results = await Promise.all(
      Array.from({ length: 90 }, (_, i) => (i % 2 ? lookUp(`GUESS${i}`, { ip }) : checkout(basket("VIPONLY"), { ip, key: uuid() }))),
    );
    // A real code for other tickets is a wrong try as well.
    expect(results.filter((r) => r.status === 409)).toHaveLength(PROMO_CODE_LIMIT.hits);
    expect(results.filter((r) => r.status === 429)).toHaveLength(90 - PROMO_CODE_LIMIT.hits);

    const other = "198.51.100.4";
    const mixed = await Promise.all(
      Array.from({ length: 120 }, async (_, i) => (i % 3 ? { wrong: true, res: await lookUp(`GUESS${i}`, { ip: other }) } : { wrong: false, res: await lookUp("EARLY20", { ip: other }) })),
    );
    // However they fell, 60 wrong ones in all is the most that are ever answered.
    let wrong = mixed.filter((m) => m.wrong && m.res.status === 409).length;
    while ((await lookUp("WRONG", { ip: other })).status === 409) wrong++;
    expect(wrong).toBeGreaterThan(0);
    expect(wrong).toBeLessThanOrEqual(PROMO_CODE_LIMIT.hits);
  });

  it("600 lookups per client, good ones included, then a 429; checkouts with the code go on", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    const ip = "203.0.113.7";
    expect((await lookUp("EARLY20", { ip })).status).toBe(200);
    expect(PROMO_LOOKUP_LIMIT.hits).toBe(600);
    await api.db.query(`update private.client_rate_limits set hits = $2 where bucket = $1`, [PROMO_LOOKUP_LIMIT.bucket, PROMO_LOOKUP_LIMIT.hits - 1]);
    expect((await lookUp("EARLY20", { ip })).status).toBe(200);
    const over = await lookUp("EARLY20", { ip });
    expect([over.status, over.body.code, over.headers.get("retry-after")]).toEqual([429, "client_rate_limited", "600"]);
    expect((await checkout(basket("EARLY20"), { ip, key: uuid() })).status).toBe(201);
    expect((await lookUp("EARLY20", { ip: "198.51.100.4" })).status).toBe(200);
  });

  it("many wrong codes for an event: the admins are emailed once, without the codes, and nobody is refused", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await made({ code: "EARLY20", percentOff: 20 });
    const alerts = () => api.sendEmail.mock.calls.filter(([m]) => m.to === OPS_ALERT_EMAIL);
    const wrong = async (n: number, ip: string) => {
      for (let i = 0; i < n; i++) expectInvalid(await (i % 2 ? lookUp("SECRETGUESS", { ip }) : checkout(basket("SECRETGUESS"), { ip })));
      await api.runDeferred();
      await api.runDeferred();
    };
    await lookUp("EARLY20");
    await wrong(1, "198.51.100.1");
    const hits = async () =>
      (await api.db.query<{ hits: number }>(`select hits from private.event_rate_limits where bucket = 'promo_code_wrong'`))[0].hits;
    expect(await hits()).toBe(1);
    await api.db.query(`update private.event_rate_limits set hits = $1 where bucket = 'promo_code_wrong'`, [WRONG_CODE_ALERT.perEvent - 1]);
    await wrong(1, "198.51.100.2");
    expect(alerts()).toHaveLength(0);
    await wrong(6, "198.51.100.3");
    expect(alerts()).toHaveLength(1);
    expect(JSON.stringify(alerts())).toContain(event.eventId);
    expect(JSON.stringify([alerts(), error.mock.calls])).not.toMatch(/secretguess|198\.51/i);
    expect((await lookUp("EARLY20")).status).toBe(200);
    expect((await checkout(basket("EARLY20"))).status).toBe(201);
  });

  it("a wrong code that can't be counted is still the same answer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const query = api.db.query.bind(api.db);
    vi.spyOn(api.db, "query").mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("take_event_rate_limit")) throw new Error("no");
      return query(sql, params);
    });
    expectInvalid(await lookUp("NOSUCH"));
    await api.runDeferred();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("a try that can't be given back doesn't fail the buyer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await made({ code: "EARLY20", percentOff: 20 });
    const query = api.db.query.bind(api.db);
    vi.spyOn(api.db, "query").mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("hits - 1")) throw new Error("no");
      return query(sql, params);
    });
    expect((await lookUp("EARLY20", { ip: "203.0.113.7" })).status).toBe(200);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("never logs the code", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    await made({ code: "SECRETCODE", percentOff: 20, maxUses: 1 });
    await lookUp("SECRETCODE");
    await bought(basket("SECRETCODE"));
    await checkout(basket("SECRETCODE"));
    expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toMatch(/secretcode/i);
  });
});

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------

describe("a paid checkout with a code", () => {
  it("the order, Stripe's amounts and the fee are all worked out on the discounted price", async () => {
    const code = await made({ code: "EARLY20", percentOff: 20 });
    // Prices in the request are ignored, as ever.
    const orderId = await bought(
      basket("early20", [{ ...line("ga", 2), unitPriceCents: 1, promo: { codeId: uuid(), code: "X", fullPriceCents: 1 } }], {
        totalCents: 1,
      }),
    );
    expect(await order(orderId)).toMatchObject({
      status: "pending",
      line_items: [
        {
          ticketTypeId: "ga",
          ticketTypeName: "GA",
          unitPriceCents: 1920,
          feePolicy: "buyer-pays",
          quantity: 2,
          promo: { codeId: code.promoCodeId, code: "EARLY20", fullPriceCents: 2400 },
        },
      ],
      subtotal_cents: 3840,
      buyer_fee_cents: 330,
      total_cents: 4170,
      application_fee_cents: 330,
      promo_code_id: code.promoCodeId,
    });
    const params = api.stripe.checkout.sessions.create.mock.lastCall![0];
    expect(params.line_items.map((l: { price_data: { unit_amount: number }; quantity: number }) => [l.price_data.unit_amount, l.quantity])).toEqual([
      [1920, 2],
      [165, 2],
    ]);
    expect(params.payment_intent_data.application_fee_amount).toBe(330);
    expect((await pay(orderId)).status).toBe(200);
    expect((await order(orderId)).status).toBe("paid");
  });

  it("host-absorbed fees, a group ticket and tickets the code isn't for", async () => {
    await made({ code: "TENOFF", amountOffCents: 1000, ticketTypeIds: ["vip", "crew"] });
    const orderId = await bought(basket("TENOFF", [line("ga"), line("vip"), line("crew", 2)]));
    const row = await order(orderId);
    expect(row.line_items.map((l) => [l.ticketTypeId, l.unitPriceCents, l.promo?.fullPriceCents])).toEqual([
      ["ga", 2400, undefined],
      ["vip", 7000, 8000],
      ["crew", 7000, 8000],
    ]);
    const fees = { ga: calculateBookingFeeCents(2400), seven: calculateBookingFeeCents(7000) };
    expect(row.subtotal_cents).toBe(2400 + 7000 + 14000);
    expect(row.buyer_fee_cents).toBe(fees.ga + 2 * fees.seven);
    expect(row.application_fee_cents).toBe(fees.ga + 3 * fees.seven);
    await pay(orderId);
    // Eight people for two groups of four.
    const [{ n }] = await api.db.query<{ n: number }>(
      `select count(*)::int as n from public.tickets where order_id = $1 and ticket_type_id = 'crew'`,
      [orderId],
    );
    expect(n).toBe(8);
  });

  it("at the A$1.00 floor the host still keeps something", async () => {
    await made({ code: "NEARLY", amountOffCents: 7999, ticketTypeIds: ["vip"] });
    const row = await order(await bought(basket("NEARLY", [line("vip")])));
    expect([row.total_cents, row.application_fee_cents]).toEqual([100, 56]);
  });

  it("a dollar amount above the price leaves A$1.00 to pay, group tickets included; it never makes a ticket free", async () => {
    await made({ code: "HUNDRED", amountOffCents: 10_000 });
    expect((await lookUp("HUNDRED")).body.prices).toEqual(["ga", "vip", "crew"].map((ticketTypeId) => ({ ticketTypeId, priceCents: 100 })));
    const row = await order(await bought(basket("HUNDRED", [line("ga"), line("crew")])));
    expect(row.line_items.map((l) => l.unitPriceCents)).toEqual([100, 100]);
    expect([row.status, row.total_cents, row.application_fee_cents]).toEqual(["pending", 312, 112]);
  });

  it("a delayed payout order: the discounted total is charged on the platform, and the host's share is the rest of it", async () => {
    api.delayedPayouts = true;
    await made({ code: "EARLY20", percentOff: 20 });
    const orderId = await bought(basket("EARLY20", [line("ga", 2)], { supportCents: 500 }));
    const params = api.stripe.checkout.sessions.create.mock.lastCall![0];
    expect(params.payment_intent_data).toStrictEqual({ transfer_group: orderId, metadata: { orderId, eventId: event.eventId } });
    expect(params.line_items.map((l: { price_data: { unit_amount: number }; quantity: number }) => l.price_data.unit_amount * l.quantity)).toEqual([
      3840, 330, 500,
    ]);
    await pay(orderId);
    expect(await order(orderId)).toMatchObject({ status: "paid", payout_method: "transfer", total_cents: 4670, application_fee_cents: 330 });
    // Due once the event is over: what the buyer paid, less the fee and Support Sheltüh.
    vi.spyOn(console, "info").mockImplementation(() => {});
    api.stripe.payments.set(`pi_${orderId}`, { orderId, amount: 4670 });
    await api.db.query(
      `update public.events set starts_at = now() - interval '10 days', ends_at = now() - interval '9 days' where id = $1`,
      [event.eventId],
    );
    await runOrderTransfers(api.deps);
    expect(api.stripe.transfers.create.mock.calls.map(([sent]) => sent)).toMatchObject([
      { amount: 3840, currency: "aud", transfer_group: orderId },
    ]);
  });

  it("the event's analytics: what buyers paid, the fees on it, and the ticket's face value after the discount", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await made({ code: "FREEBIE", percentOff: 100, ticketTypeIds: ["ga"] });
    await pay(await bought(basket("EARLY20", [line("ga", 2), line("vip")], { supportCents: 500 })));
    await pay(await bought(basket()));
    const { token } = await api.signUp({ email: EMAIL });
    await bought(basket("FREEBIE"), { token });
    const res = await api.call(getEventAnalytics, as(organiser.token));
    expect(res.status).toBe(200);
    const vipFee = calculateBookingFeeCents(6400);
    const sums = (grossCents: number, feesCents: number) => ({ grossCents, feesCents, netCents: grossCents - feesCents });
    expect(res.body.totals).toMatchObject({ orders: 3, ticketsSold: 5, ...sums(4170 + 6400 + 2594, 330 + vipFee + 194) });
    const rows = new Map((res.body.byTicketType as TicketTypeSales[]).map((r) => [r.ticketTypeId, r]));
    expect(rows.get("ga")).toMatchObject({ priceCents: 2400, ticketsSold: 4, faceValueCents: 3840 + 2400, ...sums(4170 + 2594, 330 + 194) });
    expect(rows.get("vip")).toMatchObject({ priceCents: 8000, ticketsSold: 1, faceValueCents: 6400, ...sums(6400, vipFee) });
  });

  it("the native app's payment intent charges the same total", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await bought(basket("EARLY20", [line("ga", 2)], { paymentUi: "payment_sheet", buyerName: "Mia Chen" }));
    expect(api.stripe.paymentIntents.create.mock.lastCall![0]).toMatchObject({ amount: 4170, application_fee_amount: 330 });
  });

  it("the payment page names the code and never its id; the host's Orders row has it too", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20 });
    const orderId = await bought(basket("EARLY20", [line("ga", 2)]));
    const plain = await bought(basket(undefined, [line("ga")]));
    api.stripe.checkout.sessions.retrieve.mockImplementation(async (id: string) =>
      embeddedSession(id, { status: "open", payment_status: "unpaid", expires_at: Math.floor(Date.now() / 1000) + 1800 }),
    );
    const res = await api.call(getOrderPayment, { params: { sessionId: orderId } });
    expect(res.body).toMatchObject({ status: "open", promoCode: "EARLY20", subtotalCents: 3840, buyerFeeCents: 330, totalCents: 4170 });
    expect(JSON.stringify(res.body)).not.toContain(promoCodeId);
    expect((await api.call(getOrderPayment, { params: { sessionId: plain } })).body).not.toHaveProperty("promoCode");
    await pay(orderId);
    await pay(plain);
    const { body } = await api.call(getEventOrders, as(organiser.token));
    expect(body.items.map((o: { promoCode: string | null }) => o.promoCode).sort()).toEqual(["EARLY20", null]);
    expect(JSON.stringify(body)).not.toContain(promoCodeId);
  });

  it("Support Sheltüh stays whole, and is refused once the code makes the order free", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await made({ code: "FREEBIE", percentOff: 100 });
    const row = await order(await bought(basket("EARLY20", [line("ga")], { supportCents: 500 })));
    expect([row.subtotal_cents, row.support_cents, row.total_cents]).toEqual([1920, 500, 1920 + 165 + 500]);
    const res = await checkout(basket("FREEBIE", [line("ga")], { supportCents: 500 }));
    expect([res.status, Object.keys(res.body.fieldErrors)]).toEqual([400, ["supportCents"]]);
  });

  it("refused: a code for none of the tickets, not text, or with seats; nothing is written", async () => {
    await made({ code: "VIPONLY", percentOff: 20, ticketTypeIds: ["vip"] });
    await made({ code: "FREEBIE", percentOff: 100 });
    expectInvalid(await checkout(basket("VIPONLY", [line("ga")])));
    expectInvalid(await checkout(basket("FREEBIE", [line("crew")])));
    expectInvalid(await checkout(basket("VIPONLY", [line("rsvp")])));
    const typed = await checkout(basket(20));
    expect([typed.status, Object.keys(typed.body.fieldErrors)]).toEqual([400, ["promoCode"]]);
    const { event: seated, map } = await seatedEvent(api, organiser, admin, { overrides: { title: "Seated" } });
    expectInvalid(
      await checkout({ seats: { mapVersion: map.version, seatIds: ["A1"] }, buyerEmail: EMAIL, promoCode: "VIPONLY" }, { eventId: seated.eventId }),
    );
    expect(await orders()).toEqual([]);
    expect(await api.db.query(`select 1 from private.checkout_attempts`)).toEqual([]);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("a ticket that isn't on sale yet stays locked", async () => {
    const tiers = [
      { ...TICKETS[0], id: "first", name: "First" },
      { ...TICKETS[0], id: "second", name: "Second", opensAfterPrevious: true },
    ];
    const tiered = await publishedEvent(api, organiser, admin, { title: "Tiered", ticketTypes: tiers });
    await made({ code: "EARLY20", percentOff: 20 }, tiered.eventId);
    const res = await checkout(basket("EARLY20", [line("second")]), { eventId: tiered.eventId });
    expect([res.status, res.body.code]).toEqual([409, "ticket_locked"]);
  });

  it("without a code (left out, null or blank) nothing about the checkout changes, and the codes aren't read", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    const query = vi.spyOn(api.db, "query");
    const key = uuid();
    const orderId = await bought(basket(), { key });
    for (const none of [null, "", "  "]) {
      const again = await checkout(basket(none), { key });
      expect([again.status, again.body.orderId]).toEqual([200, orderId]);
    }
    expect(query.mock.calls.filter(([sql]) => /promo_code/.test(sql))).toEqual([]);
    query.mockRestore();
    const row = await order(orderId);
    expect(row.promo_code_id).toBeNull();
    expect(row.line_items).toEqual([
      { ticketTypeId: "ga", ticketTypeName: "GA", unitPriceCents: 2400, feePolicy: "buyer-pays", quantity: 1 },
    ]);
  });
});

describe("the same key again", () => {
  it("another code, or none, is a 422; the same code in another case is the same basket", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await made({ code: "TENOFF", amountOffCents: 1000 });
    const key = uuid();
    const orderId = await bought(basket("EARLY20"), { key });
    for (const other of ["TENOFF", "nonsense!", undefined]) {
      const res = await checkout(basket(other), { key });
      expect([res.status, res.body.code]).toEqual([422, "idempotency_key_reused"]);
    }
    const again = await checkout(basket(" early20 "), { key });
    expect([again.status, again.body.orderId]).toEqual([200, orderId]);
    expect(await orders()).toHaveLength(1);
  });

  it("gets its first answer even once the code is off, ended or used up (by itself)", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    const key = uuid();
    const orderId = await bought(basket("EARLY20"), { key });
    expect((await checkout(basket("EARLY20"), { key })).body.orderId).toBe(orderId);
    await patch(promoCodeId, { active: false });
    const again = await checkout(basket("EARLY20"), { key });
    expect([again.status, again.body.orderId]).toEqual([200, orderId]);
    expectInvalid(await checkout(basket("EARLY20"), { key: uuid() }));
  });

  it("a retry after Stripe didn't answer keeps its own order, which holds the last use", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    const key = uuid();
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timed out", type: "api_error" }));
    expect((await checkout(basket("EARLY20"), { key })).status).toBe(503);
    const [kept] = await orders();
    expect(kept.status).toBe("pending");
    expectInvalid(await checkout(basket("EARLY20"), { key: uuid() }));
    const retry = await checkout(basket("EARLY20"), { key });
    expect([retry.status, retry.body.orderId]).toEqual([201, kept.id]);
    expect(await orders()).toHaveLength(1);
    expect(await only()).toMatchObject({ uses: 1 });
  });

  it("a retry too late to reuse its order makes a new one, still with the last use", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    const key = uuid();
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timed out", type: "api_error" }));
    await checkout(basket("EARLY20"), { key });
    await api.db.query(`update public.orders set created_at = created_at - interval '5 minutes'`);
    expect((await checkout(basket("EARLY20"), { key })).status).toBe(201);
    expect((await orders()).map((o) => o.status)).toEqual(["failed", "pending"]);
    expect(await only()).toMatchObject({ uses: 1 });
  });
});

describe("a use comes back when its order ends unpaid", () => {
  const held = async () => {
    await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    const orderId = await bought(basket("EARLY20"));
    expect((await only()).status).toBe("used_up");
    expectInvalid(await checkout(basket("EARLY20")));
    return orderId;
  };
  const free = async () => {
    expect(await only()).toMatchObject({ uses: 0, status: "active" });
    expect((await checkout(basket("EARLY20"))).status).toBe(201);
  };

  it("Back from the payment page", async () => {
    await api.call(cancelPendingOrder, { params: { sessionId: await held() }, method: "POST" });
    await free();
  });

  it("the pay deadline's sweep", async () => {
    const orderId = await held();
    await api.db.query(`update public.orders set created_at = now() - interval '20 minutes' where id = $1`, [orderId]);
    await runCheckoutExpiry(api.deps);
    await free();
  });

  it("Stripe's session expiring", async () => {
    await sessionEvent("checkout.session.expired", await held(), { status: "expired", payment_status: "unpaid" });
    await free();
  });

  it("Stripe refusing the session", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    api.stripe.checkout.sessions.create.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({ message: "no", type: "invalid_request_error" }),
    );
    expect((await checkout(basket("EARLY20"))).status).toBe(500);
    await free();
  });
});

describe("a payment already under way", () => {
  it("is honoured whatever has happened to the code since", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20, maxUses: 5 });
    const [a, b] = [await bought(basket("EARLY20")), await bought(basket("EARLY20"))];
    await patch(promoCodeId, { active: false, maxUses: 1 });
    await api.db.query(`update private.event_promo_codes set ends_on = '2020-01-01'`);
    for (const orderId of [a, b]) {
      expect((await pay(orderId)).status).toBe(200);
      expect((await order(orderId)).status).toBe("paid");
    }
    expect(api.stripe.refunds.create).not.toHaveBeenCalled();
    expect(await only()).toMatchObject({ uses: 2, orders: 2, maxUses: 1 });
  });

  it("is charged at the price it was opened at, whatever the ticket costs since", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    const orderId = await bought(basket("EARLY20"));
    await api.db.query(`update public.ticket_types set price_cents = 9900 where event_id = $1 and id = 'ga'`, [event.eventId]);
    await pay(orderId);
    expect(await order(orderId)).toMatchObject({ status: "paid", total_cents: 1920 + 165 });
  });
});

// ---------------------------------------------------------------------------
// A code that makes the order free
// ---------------------------------------------------------------------------

describe("100% off", () => {
  let freebie: PromoCode;
  beforeEach(async () => {
    freebie = await made({ code: "FREEBIE", percentOff: 100, maxUses: 2 });
  });

  it("a member's own email: tickets at once, no fee, Stripe not asked; a repeat books nothing", async () => {
    const { token } = await api.signUp({ email: EMAIL });
    const key = uuid();
    const orderId = await bought(basket("FREEBIE", [line("ga", 2), line("rsvp")]), { token, key });
    expect(await order(orderId)).toMatchObject({ status: "paid", total_cents: 0, application_fee_cents: 0, promo_code_id: freebie.promoCodeId });
    await patch(freebie.promoCodeId, { active: false });
    const again = await checkout(basket("FREEBIE", [line("ga", 2), line("rsvp")]), { token, key });
    expect(again.status).toBe(201);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(await orders()).toHaveLength(1);
    expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(await only()).toMatchObject({ uses: 1, orders: 1, grossCents: 0 });
  });

  it("needs an email, and keeps every free ticket cap: 4 an order, 4 a person", async () => {
    const noEmail = await checkout({ lineItems: [line("ga")], promoCode: "FREEBIE" });
    expect([noEmail.status, Object.keys(noEmail.body.fieldErrors)]).toEqual([400, ["buyerEmail"]]);
    const five = await checkout(basket("FREEBIE", [line("ga", 5)]));
    expect([five.status, Object.keys(five.body.fieldErrors)]).toEqual([400, ["lineItems"]]);
    // Tickets that are free anyway count too.
    const mixed = await checkout(basket("FREEBIE", [line("ga", 3), line("rsvp", 2)]));
    expect([mixed.status, Object.keys(mixed.body.fieldErrors)]).toEqual([400, ["lineItems"]]);
    const { token } = await api.signUp({ email: EMAIL });
    await bought(basket("FREEBIE", [line("ga", 3)]), { token });
    const over = await checkout(basket("FREEBIE", [line("vip", 2)]), { token });
    expect([over.status, over.body.error]).toEqual([409, expect.stringContaining("up to 4 free tickets")]);
    expect(await only()).toMatchObject({ uses: 1 });
  });

  it("a guest's link holds no use until it's confirmed; confirming twice is one use", async () => {
    const link = await guestLink(basket("FREEBIE", [line("ga", 2)]));
    expect(await only()).toMatchObject({ uses: 0, orders: 0 });
    expect((await confirm(link)).status).toBe(200);
    expect(await only()).toMatchObject({ uses: 1, orders: 1 });
    await patch(freebie.promoCodeId, { active: false });
    expect((await confirm(link)).body).toMatchObject({ alreadyConfirmed: true });
    expect(await orders()).toMatchObject([{ status: "paid", total_cents: 0 }]);
  });

  it("a guest confirming once the code is off: 409, nothing issued, the booking over; while it's used up, the link is kept", async () => {
    const ended = { error: "The promo code on this booking has ended. Book again from the event page." };
    const [a, b, c, d] = [
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "a@example.com" })),
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "b@example.com" })),
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "c@example.com" })),
      await guestLink(basket(undefined, [line("rsvp")], { buyerEmail: "d@example.com" })),
    ];
    expect((await confirm(a)).status).toBe(200);
    await patch(freebie.promoCodeId, { active: false });
    const off = await confirm(b);
    expect([off.status, off.body]).toEqual([409, ended]);
    await patch(freebie.promoCodeId, { active: true, maxUses: 1 });
    const none = await confirm(c);
    expect([none.status, none.body]).toEqual([409, { error: expect.stringContaining("try this link again"), code: "promo_code_busy" }]);
    expect((await confirm(d)).status).toBe(200);
    expect((await orders()).map((o) => o.status).sort()).toEqual(["failed", "paid", "paid", "pending"]);
    // Off for good is the end of it, used up or not.
    await patch(freebie.promoCodeId, { active: false });
    expect((await confirm(c)).body).toEqual(ended);
    await patch(freebie.promoCodeId, { active: true, maxUses: null });
    expect((await confirm(c)).status).toBe(409);
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from public.tickets`);
    expect(n).toBe(2);
  });

  it("a guest's link works once a used-up code has a use again", async () => {
    await patch(freebie.promoCodeId, { maxUses: 1 });
    const link = await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "a@example.com" }));
    const { token } = await api.signUp({ email: EMAIL });
    await bought(basket("FREEBIE"), { token });
    for (let i = 0; i < 2; i++) expect((await confirm(link)).body.code).toBe("promo_code_busy");
    await patch(freebie.promoCodeId, { maxUses: 2 });
    expect((await confirm(link)).status).toBe(200);
    expect(await only()).toMatchObject({ uses: 2, orders: 2, status: "used_up" });
  });

  describe("free tickets beside ones to pay for", () => {
    const alone = "This code makes some of these tickets free. Book the free tickets on their own.";
    const refused = { error: alone, fieldErrors: { promoCode: alone }, code: "promo_code_free_tickets_alone" };
    let cheap: EventRecord;
    beforeEach(async () => {
      cheap = await publishedEvent(api, organiser, admin, {
        title: "Cheap",
        ticketTypes: [TICKETS[0], { id: "badge", name: "Badge", priceCents: 500, feePolicy: "buyer-pays", quantityAvailable: 100 }, TICKETS[3]],
      });
      await made({ code: "GAFREE", percentOff: 100, ticketTypeIds: ["ga"] }, cheap.eventId);
    });
    const attack = (extra: Body = {}, token?: string) =>
      checkout(basket("GAFREE", [line("ga", 4), line("badge")], extra), { eventId: cheap.eventId, token, key: uuid(), ip: "203.0.113.7" });

    it("refused, 10 times over from one address: no order, so no way past 4 free tickets a person", async () => {
      const { token } = await api.signUp({ email: EMAIL });
      for (let i = 0; i < 10; i++) {
        const res = await attack({}, i % 2 ? token : undefined);
        expect([res.status, res.body]).toEqual([400, refused]);
      }
      const app = await attack({ paymentUi: "payment_sheet", buyerName: "Mia Chen" }, token);
      expect([app.status, app.body]).toEqual([400, refused]);
      expect((await attack({ supportCents: 500 })).body).toEqual(refused);
      // A group ticket stays paid with a 100% code, so it counts as something to pay too.
      expect((await checkout(basket("FREEBIE", [line("ga"), line("crew")]))).body).toEqual(refused);
      expect(await orders()).toEqual([]);
      expect(api.stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(api.stripe.paymentIntents.create).not.toHaveBeenCalled();
    });

    it("on their own they book as ever, for members and guests, up to 4 a person", async () => {
      const on = { eventId: cheap.eventId };
      const { token } = await api.signUp({ email: EMAIL });
      await bought(basket("GAFREE", [line("ga", 3), line("rsvp")]), { ...on, token });
      expect((await checkout(basket("GAFREE"), { ...on, token })).status).toBe(409);
      expect((await checkout(basket("GAFREE", [line("ga", 4)], { buyerEmail: "guest@example.com" }), on)).status).toBe(202);
    });

    it("paid orders are as before: without the code, with a code that makes nothing free, or beside tickets that are free anyway", async () => {
      const on = { eventId: cheap.eventId };
      await made({ code: "HALF", percentOff: 50 }, cheap.eventId);
      await bought(basket(undefined, [line("ga", 4), line("badge")]), on);
      await bought(basket("HALF", [line("ga", 4), line("badge"), line("rsvp", 4)]), on);
      expect((await orders()).map((o) => o.subtotal_cents)).toEqual([4 * 2400 + 500, 4 * 1200 + 250]);
      // The code isn't for the badge alone: the one answer for a code that can't be used.
      expectInvalid(await checkout(basket("GAFREE", [line("badge")]), on));
    });
  });

  it("a guest who booked on the code's last day can still confirm the day after", async () => {
    await patch(freebie.promoCodeId, { endsOn: "2027-01-10" });
    const link = await guestLink(basket("FREEBIE"));
    // Booked just before the end of the last day (Melbourne), confirmed after it.
    await api.db.query(`update private.event_promo_codes set ends_on = (now() at time zone 'Australia/Melbourne')::date - 1`);
    await api.db.query(
      `update public.orders set created_at = ((now() at time zone 'Australia/Melbourne')::date::timestamp at time zone 'Australia/Melbourne') - interval '1 second'`,
    );
    expect((await only()).status).toBe("ended");
    expect((await confirm(link)).status).toBe(200);
    await api.db.query(`update public.orders set status = 'pending', created_at = created_at + interval '2 seconds'`);
    await api.db.query(`delete from public.tickets`);
    expect((await confirm(link)).status).toBe(409);
  });

  it("a guest confirming after the ticket's price changed: 409; after it became free anyway: fine", async () => {
    const price = (cents: number) =>
      api.db.query(`update public.ticket_types set price_cents = $2 where event_id = $1 and id = 'ga'`, [event.eventId, cents]);
    const [a, b] = [
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "a@example.com" })),
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "b@example.com" })),
    ];
    await price(3000);
    const res = await confirm(a);
    expect([res.status, res.body.error]).toEqual([409, "These tickets aren't free any more. Book again from the event page."]);
    await price(0);
    expect((await confirm(b)).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// The database's own check, and the two deploy orders
// ---------------------------------------------------------------------------

const insertOrder = (lineItems: unknown, total = 2085, db: Pick<TestApi["db"], "query"> = api.db) =>
  db.query(
    `insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents, buyer_fee_cents, total_cents,
       application_fee_cents) values ($1, $2, $3, 'T', $4::text::jsonb, $5, 0, $5, 0)`,
    [`ord_${uuid().replace(/-/g, "")}`, event.eventId, event.organiserId, JSON.stringify(lineItems), total],
  );
const discounted = (codeId: string, id = "ga") => ({
  ...line(id),
  ticketTypeName: "GA",
  unitPriceCents: 1920,
  feePolicy: "buyer-pays",
  promo: { codeId, code: "EARLY20", fullPriceCents: 2400 },
});

describe("the database refuses any order whose code can't be used", () => {
  it("another event's, unknown, missing, off, used up, or two codes on one order", async () => {
    const other = await publishedEvent(api, organiser, admin, { title: "Other", ticketTypes: TICKETS });
    const elsewhere = await made({ code: "EARLY20", percentOff: 20 }, other.eventId);
    const good = await made({ code: "EARLY20", percentOff: 20, maxUses: 1 });
    const off = await made({ code: "OFF", percentOff: 20 });
    await patch(off.promoCodeId, { active: false });
    const refused = async (lines: unknown) =>
      expect(insertOrder(lines)).rejects.toMatchObject({ code: "23514" });
    await refused([discounted(elsewhere.promoCodeId)]);
    await refused([discounted(uuid())]);
    await refused([{ ...line("ga"), promo: {} }]);
    await refused([discounted(off.promoCodeId)]);
    await refused([discounted(good.promoCodeId), discounted(off.promoCodeId, "vip")]);
    await insertOrder([discounted(good.promoCodeId), line("rsvp")]);
    await refused([discounted(good.promoCodeId)]);
    expect(await orders()).toMatchObject([{ promo_code_id: good.promoCodeId }]);
  });

  it("a price below A$1.00, unless the code is 100% off and the ticket free", async () => {
    const dollars = await made({ code: "TENOFF", amountOffCents: 1000 });
    const half = await made({ code: "HALF", percentOff: 50 });
    const all = await made({ code: "FREEBIE", percentOff: 100 });
    const discountedAt = (code: PromoCode, unitPriceCents: number) => ({ ...discounted(code.promoCodeId), unitPriceCents });
    const at = (code: PromoCode, cents: number) => insertOrder([discountedAt(code, cents)], Math.max(0, cents));
    // Free beside something to pay: past the free tickets a person can have.
    await expect(insertOrder([discountedAt(all, 0), line("vip")], 8000)).rejects.toMatchObject({ code: "23514" });
    for (const [code, price] of [[dollars, 0], [dollars, 99], [half, 0], [all, 50], [all, -1]] as const) {
      await expect(at(code, price), `${code.code} ${price}`).rejects.toMatchObject({ code: "23514" });
    }
    await at(dollars, 100);
    await at(all, 0);
    expect(await orders()).toHaveLength(2);
  });

  it("the checkout answers its refusal like any other: the code turned off after it was looked at", async () => {
    await made({ code: "EARLY20", percentOff: 20 });
    await made({ code: "FREEBIE", percentOff: 100 });
    const query = api.db.query.bind(api.db);
    vi.spyOn(api.db, "query").mockImplementation(async (sql: string, params?: unknown[]) => {
      const rows = await query(sql, params);
      if (sql.includes("promo_code_state")) await query(`update private.event_promo_codes set disabled_at = now()`);
      return rows;
    });
    expectInvalid(await checkout(basket("EARLY20"), { key: uuid() }));
    await query(`update private.event_promo_codes set disabled_at = null`);
    expectInvalid(await checkout(basket("FREEBIE"), { key: uuid() }));
    expect(await query(`select id from public.orders`)).toEqual([]);
  });

  it("an order made without a code, as the app before codes makes it, is untouched", async () => {
    await insertOrder([{ ...line("ga"), ticketTypeName: "GA", unitPriceCents: 2400, feePolicy: "buyer-pays" }], 2594);
    expect(await orders()).toMatchObject([{ promo_code_id: null, total_cents: 2594 }]);
  });
});

describe("before 20261228000000_promo_codes.sql is applied", () => {
  it("no code is valid, the host's list is a 503, and checkouts without a code work; warned once", async () => {
    const shared = api.db;
    const old = await createTestDb();
    for (const sql of [
      `drop trigger orders_promo_code on public.orders`,
      `drop function private.orders_promo_code, private.create_promo_code, private.lock_promo_code, private.promo_code_state, private.promo_code_uses`,
      `alter table public.orders drop column promo_code_id`,
      `drop table private.event_promo_codes`,
    ])
      await old.db.query(sql);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      api = new TestApi(old.db);
      await setUp();
      expectInvalid(await lookUp("EARLY20"));
      expectInvalid(await checkout(basket("EARLY20")));
      for (const res of [
        await api.call(listPromoCodes, as(organiser.token)),
        await create({ code: "EARLY20", percentOff: 20 }),
        await patch(uuid(), { active: false }),
        await remove(uuid()),
      ]) {
        expect([res.status, res.body.code]).toEqual([503, "promo_codes_unavailable"]);
      }
      const key = uuid();
      const orderId = await bought(basket(), { key });
      expect((await checkout(basket(), { key })).body.orderId).toBe(orderId);
      await pay(orderId);
      expect((await api.call(getEventOrders, as(organiser.token))).body.items).toMatchObject([{ promoCode: null, paidCents: 2594 }]);
      const { token } = await api.signUp({ email: EMAIL });
      expect((await checkout(basket(undefined, [line("rsvp")]), { token })).status).toBe(201);
      expect(warn.mock.calls.flat().filter((text) => String(text).includes("20261228000000_promo_codes.sql"))).toHaveLength(1);
    } finally {
      api = new TestApi(shared);
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// At once
// ---------------------------------------------------------------------------

describe("one client's unpaid checkouts with a limited code", () => {
  const ip = "203.0.113.7";
  const busy = {
    error: expect.stringContaining("try again in a few minutes"),
    fieldErrors: { promoCode: expect.stringContaining("try again in a few minutes") },
    code: "promo_code_busy",
  };
  const again = (address?: string) => checkout(basket("LAST"), { ip: address, key: uuid() });

  it.each([
    [1, 1],
    [2, 1],
    [3, 1],
    [5, 2],
    [10, 5],
    [40, 5],
  ])("a limit of %i: %i at most, and the next buyer still gets one", async (maxUses, most) => {
    await made({ code: "LAST", percentOff: 20, maxUses });
    for (let i = 0; i < most; i++) expect((await again(ip)).status).toBe(201);
    const next = await again(ip);
    if (maxUses === 1) return expectInvalid(next);
    expect([next.status, next.body, next.headers.get("cache-control")]).toEqual([409, busy, "private, no-store"]);
    expect(await only()).toMatchObject({ uses: most, status: "active" });
    expect((await again("198.51.100.4")).status).toBe(201);
  });

  it("two connections can't hold a code of 20 between them", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 20 });
    const held = await Promise.all(Array.from({ length: 16 }, (_, i) => again(i % 2 ? ip : "198.51.100.4")));
    expect(held.filter((r) => r.status === 201)).toHaveLength(10);
    expect((await again("192.0.2.9")).status).toBe(201);
    expect(await only()).toMatchObject({ uses: 11, status: "active" });
  });

  it("only unpaid ones count: paid, cancelled and other codes' or clients' don't; the same key can be tried again", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 4 });
    await made({ code: "OTHER", percentOff: 20, maxUses: 4 });
    const [first, second] = [await bought(basket("LAST"), { ip, key: uuid() }), await bought(basket("LAST"), { ip, key: uuid() })];
    const key = uuid();
    expect((await checkout(basket("LAST"), { ip, key })).body).toEqual(busy);
    expect((await checkout(basket("OTHER"), { ip, key: uuid() })).status).toBe(201);
    expect((await checkout(basket(), { ip, key: uuid() })).status).toBe(201);
    await pay(first);
    expect((await checkout(basket("LAST"), { ip, key })).status).toBe(201);
    await api.call(cancelPendingOrder, { params: { sessionId: second }, method: "POST" });
    expect((await again(ip)).status).toBe(201);
    expect((await again(ip)).body).toEqual(busy);
  });

  it("being told to wait doesn't use up the connection's checkouts: a full-price one still goes through", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 2 });
    expect((await again(ip)).status).toBe(201);
    for (let i = 0; i < CHECKOUT_LIMITS.perClient.event; i++) expect((await again(ip)).body).toEqual(busy);
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.checkout_attempts`);
    expect(n).toBe(1);
    expect((await checkout(basket(), { ip, key: uuid() })).status).toBe(201);
  });

  it("the same checkout sent twice at once gets the one order, not a refusal", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 2 });
    const key = uuid();
    const both = await Promise.all([checkout(basket("LAST"), { ip, key }), checkout(basket("LAST"), { ip, key })]);
    expect(both.filter((r) => r.status === 201)).toHaveLength(1);
    for (const { body } of both) expect(body.code).not.toBe("promo_code_busy");
    expect(await only()).toMatchObject({ uses: 1 });
  });

  it("a code with no limit has no such share", async () => {
    await made({ code: "LAST", percentOff: 20 });
    for (let i = 0; i < 4; i++) expect((await again(ip)).status).toBe(201);
  });

  it("a retry after Stripe didn't answer isn't refused for its own order", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await made({ code: "LAST", percentOff: 20, maxUses: 2 });
    const key = uuid();
    const unanswered = () =>
      api.stripe.checkout.sessions.create.mockRejectedValueOnce(new Stripe.errors.StripeConnectionError({ message: "timed out", type: "api_error" }));
    unanswered();
    expect((await checkout(basket("LAST"), { ip, key })).status).toBe(503);
    unanswered();
    expect((await checkout(basket("LAST"), { ip, key })).status).toBe(503);
    // Too old to reuse: a new order in its place.
    await api.db.query(`update public.orders set created_at = created_at - interval '5 minutes'`);
    expect((await checkout(basket("LAST"), { ip, key })).status).toBe(201);
    expect(await only()).toMatchObject({ uses: 1 });
  });

  it("10 at once from one address get half of a code's 10 uses, and the rest are left for others", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 10 });
    const results = await Promise.all(Array.from({ length: 10 }, () => again(ip)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    for (const res of results.filter((r) => r.status !== 201)) expect([res.status, res.body]).toEqual([409, busy]);
    const others = await Promise.all(Array.from({ length: 6 }, (_, i) => again(`198.51.100.${i + 1}`)));
    expect(others.filter((r) => r.status === 201)).toHaveLength(5);
    expect(await only()).toMatchObject({ uses: 10, status: "used_up" });
  });
});

describe("many buyers at once", () => {
  const statuses = (results: { status: number }[]) => results.map((r) => r.status).sort();

  it("one use left, 12 card checkouts: one order", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 1 });
    // Twelve buyers, each from their own address.
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => checkout(basket("LAST"), { key: uuid(), ip: `198.51.100.${i + 1}` })),
    );
    expect(statuses(results)).toEqual([201, ...Array(11).fill(409)]);
    for (const res of results.filter((r) => r.status === 409)) expectInvalid(res);
    expect(await orders()).toHaveLength(1);
    expect(await only()).toMatchObject({ uses: 1, status: "used_up" });
  });

  it("3 uses left, 8 members booking free: 3 orders", async () => {
    await made({ code: "FREEBIE", percentOff: 100, maxUses: 3 });
    const members = await Promise.all(Array.from({ length: 8 }, (_, i) => api.signUp({ email: `m${i}@example.com` })));
    const results = await Promise.all(
      members.map(({ token, email }) => checkout(basket("FREEBIE", [line("ga")], { buyerEmail: email }), { token, key: uuid() })),
    );
    expect(statuses(results)).toEqual([...Array(3).fill(201), ...Array(5).fill(409)]);
    expect(await only()).toMatchObject({ uses: 3, status: "used_up" });
  });

  it("two guests confirming for the last use: one gets the tickets", async () => {
    await made({ code: "FREEBIE", percentOff: 100, maxUses: 1 });
    const links = [
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "a@example.com" })),
      await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: "b@example.com" })),
    ];
    expect(statuses(await Promise.all(links.map(confirm)))).toEqual([200, 409]);
    expect(await only()).toMatchObject({ uses: 1, orders: 1 });
  });

  it("the same key twice for the last use: one order, and neither is told the code is bad", async () => {
    await made({ code: "LAST", percentOff: 20, maxUses: 1 });
    const key = uuid();
    const paid = await Promise.all([1, 2, 3].map(() => checkout(basket("LAST"), { key })));
    expect(paid.filter((r) => r.status === 201)).toHaveLength(1);
    for (const res of paid.filter((r) => r.status === 409)) expect(res.body.code).toBe("checkout_in_progress");
    expect(await orders()).toHaveLength(1);

    await made({ code: "FREEBIE", percentOff: 100, maxUses: 1 });
    const { token } = await api.signUp({ email: EMAIL });
    const freeKey = uuid();
    const free = await Promise.all([1, 2, 3].map(() => checkout(basket("FREEBIE"), { key: freeKey, token })));
    expect(statuses(free)).toEqual([201, 201, 201]);
    expect(new Set(free.map((r) => r.body.url)).size).toBe(1);
    expect(await orders()).toHaveLength(2);
  });

  it("the event's code limit holds for codes made at once, and one code is made once", async () => {
    for (let i = 0; i < MAX_PROMO_CODES_PER_EVENT - 1; i++) await made({ code: `CODE${i}`, percentOff: 20 });
    expect(statuses(await Promise.all([1, 2, 3, 4].map((i) => create({ code: `NEW${i}`, percentOff: 20 }))))).toEqual([201, 409, 409, 409]);
    await api.db.query(`delete from private.event_promo_codes`);
    expect(statuses(await Promise.all([1, 2, 3, 4].map(() => create({ code: "SAME", percentOff: 20 }))))).toEqual([201, 409, 409, 409]);
  });
});

// PGlite has one connection, so these need two real ones. Run with TEST_DATABASE_URL (CLAUDE.md, "Quality gates").
describe.skipIf(!process.env.TEST_DATABASE_URL)("held open on another connection (real Postgres only)", () => {
  const sql = () => postgres(serverUrl!, { max: 1, onnotice: () => {} });
  /** Waits until some session is waiting for a lock. */
  async function untilBlocked() {
    await vi.waitFor(async () => {
      const [{ n }] = await api.db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      expect(n).toBeGreaterThan(0);
    }, 5_000);
  }

  it("a checkout waits for the one ahead of it, then counts its order", async () => {
    const { promoCodeId } = await made({ code: "LAST", percentOff: 20, maxUses: 1 });
    const other = sql();
    try {
      let waiting: ReturnType<typeof checkout> | undefined;
      await other.begin(async (tx) => {
        await insertOrder([discounted(promoCodeId)], 2085, { query: (text, params) => tx.unsafe(text, params as never[]) as never });
        waiting = checkout(basket("LAST"), { key: uuid() });
        await untilBlocked();
      });
      expectInvalid(await waiting!);
      expect(await orders()).toHaveLength(1);
    } finally {
      await other.end();
    }
  });

  it("a checkout ahead that is undone gives the use to the next", async () => {
    const { promoCodeId } = await made({ code: "LAST", percentOff: 20, maxUses: 1 });
    const other = sql();
    try {
      let waiting: ReturnType<typeof checkout> | undefined;
      await other
        .begin(async (tx) => {
          await insertOrder([discounted(promoCodeId)], 2085, { query: (text, params) => tx.unsafe(text, params as never[]) as never });
          waiting = checkout(basket("LAST"), { key: uuid() });
          await untilBlocked();
          throw new Error("undone");
        })
        .catch(() => {});
      expect((await waiting!).status).toBe(201);
    } finally {
      await other.end();
    }
  });

  it("turning a code off waits for an order using it, and an order waits for a code being turned off", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20 });
    const other = sql();
    try {
      let off: ReturnType<typeof patch> | undefined;
      await other.begin(async (tx) => {
        await insertOrder([discounted(promoCodeId)], 2085, { query: (text, params) => tx.unsafe(text, params as never[]) as never });
        off = patch(promoCodeId, { active: false });
        await untilBlocked();
      });
      expect((await off!).body).toMatchObject({ status: "off", uses: 1 });
      await patch(promoCodeId, { active: true });
      let late: ReturnType<typeof checkout> | undefined;
      await other.begin(async (tx) => {
        await tx`update private.event_promo_codes set disabled_at = now() where id = ${promoCodeId}`;
        late = checkout(basket("EARLY20"), { key: uuid() });
        await untilBlocked();
      });
      expectInvalid(await late!);
      expect(await orders()).toHaveLength(1);
    } finally {
      await other.end();
    }
  });

  it("a code can't be deleted from under an order being made with it", async () => {
    const { promoCodeId } = await made({ code: "EARLY20", percentOff: 20 });
    const other = sql();
    try {
      let gone: ReturnType<typeof remove> | undefined;
      await other.begin(async (tx) => {
        await insertOrder([discounted(promoCodeId)], 2085, { query: (text, params) => tx.unsafe(text, params as never[]) as never });
        gone = remove(promoCodeId);
        await untilBlocked();
      });
      const res = await gone!;
      expect([res.status, res.body.code]).toEqual([409, "promo_code_used"]);
    } finally {
      await other.end();
    }
  });

  it("no deadlock: checkouts, free bookings, confirmations, payments and edits of the event and code together", async () => {
    const { promoCodeId } = await made({ code: "FREEBIE", percentOff: 100 });
    const { promoCodeId: cardCodeId } = await made({ code: "EARLY20", percentOff: 20, maxUses: 50 });
    const links = [];
    for (let i = 0; i < 4; i++) links.push(await guestLink(basket("FREEBIE", [line("ga")], { buyerEmail: `g${i}@example.com` })));
    const members = await Promise.all([0, 1, 2, 3].map((i) => api.signUp({ email: `m${i}@example.com` })));
    const card = basket("EARLY20", [line("crew"), line("ga")]);
    const open = [await bought(card), await bought(card)];
    const results = await Promise.all([
      ...links.map(confirm),
      ...members.map(({ token, email }) => checkout(basket("FREEBIE", [line("vip"), line("ga")], { buyerEmail: email }), { token, key: uuid() })),
      ...open.map(pay),
      ...[1, 2, 3].map(() => checkout(card, { key: uuid(), ip: "203.0.113.7" })),
      ...[1, 2, 3].map((n) => patch(promoCodeId, { maxUses: 100 + n })),
      ...[1, 2, 3].map((n) => patch(cardCodeId, { maxUses: 100 + n })),
      ...[1, 2, 3].map(async () => {
        await api.db.query(
          `with e as (update public.events set updated_at = now() where id = $1 returning id)
           update public.ticket_types t set description = 'x' from e where t.event_id = e.id`,
          [event.eventId],
        );
        return { status: 200 };
      }),
    ]);
    expect(results.filter((r) => r.status >= 300)).toEqual([]);
    expect(await list()).toMatchObject([
      { code: "EARLY20", uses: 5, orders: 2 },
      { code: "FREEBIE", uses: 8, orders: 8 },
    ]);
  });
});
