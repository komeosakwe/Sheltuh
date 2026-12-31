import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lookupProblem, promoCodeMessage, PROMO_TEXT } from "@/components/checkout/usePromoCode";
import { promoErrorsFrom } from "@/components/dashboard/promo-codes/promo-code-draft";
import { isUsedRefusal, promoErrorText } from "@/components/dashboard/promo-codes/promo-code-errors";
import { checkoutErrorCode, resetCheckoutAttempt } from "@/lib/api/checkout-attempt";
import { ApiError } from "@/lib/api/client";
import { confirmFreeOrder, createCheckoutSession } from "@/lib/api/orders";
import { createPromoCode, deletePromoCode, listPromoCodes, lookUpPromoCode, updatePromoCode } from "@/lib/api/promo-codes";
import { MAX_PROMO_CODES_PER_EVENT } from "@/lib/api/types";
import { promoDiscountCents, withPromoPrices } from "@/lib/promo-basket";
import { confirmFreeOrder as confirmHandler } from "@/lib/server/handlers/free-orders";
import { createCheckout } from "@/lib/server/handlers/orders";
import * as handlers from "@/lib/server/handlers/promo-codes";
import { PROMO_CODE_LIMIT } from "@/lib/server/promo-codes";
import type { EventRecord } from "@/lib/server/types";
import type { TicketType } from "@/lib/types";
import { embeddedSession, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// The promo code screens against the real API: the browser's own request functions (lib/api/promo-codes.ts,
// lib/api/orders.ts), with fetch answered by the route handlers, and what the screens then say. The screens' other
// tests mock these answers.
vi.mock("@/lib/supabase/config", async (original) => ({ ...(await original<object>()), isSupabaseConfigured: true }));

const TICKETS = [
  { id: "ga", name: "GA", priceCents: 2400, feePolicy: "buyer-pays" as const, quantityAvailable: 100 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "buyer-pays" as const, quantityAvailable: 20 },
];

let api: TestApi;
let reset: () => Promise<void>;
let event: EventRecord;
let organiser: Awaited<ReturnType<typeof approvedOrganiser>>;
let ip: string;
const getToken = async () => organiser.token;

/** The app's routes (app/api/…) for these requests. */
async function answer(input: string, init: RequestInit): Promise<Response> {
  const path = input.replace(/^\/api/, "");
  const headers = { ...(init.headers as Record<string, string>), "x-forwarded-for": ip };
  const options = { method: init.method, headers, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) };
  const reply = ({ status, body }: { status: number; body: unknown }) => (body === undefined ? new Response(null, { status }) : Response.json(body, { status }));
  const lookUp = /^\/events\/([^/]+)\/promo-code$/.exec(path);
  if (lookUp) return reply(await api.call(handlers.lookUpPromoCode, { ...options, params: { eventId: lookUp[1] } }));
  const checkout = /^\/events\/([^/]+)\/checkout$/.exec(path);
  if (checkout) return reply(await api.call(createCheckout, { ...options, params: { eventId: checkout[1] } }));
  const all = /^\/organisers\/me\/events\/([^/]+)\/promo-codes$/.exec(path);
  if (all) return reply(await api.call(init.method === "POST" ? handlers.createPromoCode : handlers.listPromoCodes, { ...options, params: { eventId: all[1] } }));
  const one = /^\/organisers\/me\/events\/([^/]+)\/promo-codes\/([^/]+)$/.exec(path);
  if (one) {
    const params = { eventId: one[1], promoCodeId: one[2] };
    return reply(await api.call(init.method === "PATCH" ? handlers.updatePromoCode : handlers.deletePromoCode, { ...options, params }));
  }
  if (path === "/orders/confirm") return reply(await api.call(confirmHandler, options));
  throw new Error(`No route for ${path}`);
}

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  ip = "203.0.113.7";
  resetCheckoutAttempt();
  vi.stubGlobal("fetch", answer);
  const admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: TICKETS });
  await enablePayouts(api, organiser.organiserId);
  let n = 0;
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_${++n}`));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** What a request was refused with, as the screens get it. */
async function refusal(request: Promise<unknown>): Promise<ApiError> {
  const err = await request.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (err instanceof ApiError) return err;
  throw new Error(`Expected an ApiError, got ${String(err)}`);
}

const make = (input: Parameters<typeof createPromoCode>[1]) => createPromoCode(event.eventId, input, getToken);
const buy = (lines: [string, number][], promoCode?: string, email = "fan@example.com") =>
  createCheckoutSession(event.eventId, lines.map(([ticketTypeId, quantity]) => ({ ticketTypeId, quantity })), email, undefined, undefined, undefined, "Fan", promoCode);

describe("the ticket panel", () => {
  it("shows the total the checkout then charges, a dollar code stopping at A$1.00", async () => {
    await make({ code: "EARLY20", percentOff: 20 });
    await make({ code: "BIG", amountOffCents: 5000 });
    const types: TicketType[] = event.ticketTypes;
    for (const [code, ga, off] of [["early20", 1920, 2 * 480 + 1600], ["BIG", 100, 2 * 2300 + 5000]] as const) {
      const lookup = await lookUpPromoCode(event.eventId, code);
      const priced = withPromoPrices(types, lookup);
      expect(priced.find((t) => t.id === "ga")?.priceCents).toBe(ga);
      expect(promoDiscountCents(types, priced, { ga: 2, vip: 1 })).toBe(off);
      const result = await buy([["ga", 2], ["vip", 1]], lookup.code);
      expect(result).toMatchObject({ orderId: expect.any(String) });
      const [order] = await api.db.query<{ subtotal_cents: number }>(`select subtotal_cents from public.orders order by created_at desc limit 1`);
      expect(order.subtotal_cents).toBe(2 * 2400 + 8000 - off);
    }
  });

  it("a code that can't be checked: the words for each answer", async () => {
    const look = (code: string, eventId = event.eventId) => refusal(lookUpPromoCode(eventId, code)).then((err) => [err.status, lookupProblem(err)]);
    expect(await look("NOPE")).toEqual([409, PROMO_TEXT.invalid]);
    expect(await look(" ")).toEqual([400, PROMO_TEXT.empty]);
    expect(await look("NOPE", crypto.randomUUID())).toEqual([404, "This event isn't available for booking."]);
    await api.db.query(`update public.events set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = $1`, [event.eventId]);
    const [status, words] = await look("NOPE");
    expect(status).toBe(409);
    expect(words).not.toBe(PROMO_TEXT.invalid);
    expect(words).toMatch(/ended/);
  });

  it("too many tries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let err = await refusal(lookUpPromoCode(event.eventId, "NOPE"));
    for (let i = 1; i <= PROMO_CODE_LIMIT.hits; i++) err = await refusal(lookUpPromoCode(event.eventId, "NOPE"));
    expect([err.status, checkoutErrorCode(err), lookupProblem(err)]).toEqual([429, "client_rate_limited", PROMO_TEXT.tooMany]);
  }, 30_000);

  it("a code turned off since: the checkout's refusal takes it off; one that's only held up stays, with the server's words", async () => {
    const early = await make({ code: "EARLY20", percentOff: 20, maxUses: 2 });
    await buy([["ga", 1]], "EARLY20");
    const busy = await refusal(buy([["ga", 2]], "EARLY20"));
    expect([busy.status, checkoutErrorCode(busy)]).toEqual([409, "promo_code_busy"]);
    expect(promoCodeMessage(busy)).toMatch(/^Too many unpaid checkouts from this connection/);
    await updatePromoCode(event.eventId, early.promoCodeId, { active: false }, getToken);
    const off = await refusal(buy([["ga", 3]], "EARLY20"));
    expect([off.status, checkoutErrorCode(off)]).toEqual([409, "promo_code_invalid"]);
  });

  it("a code that frees only some of the tickets: the server's words are the panel's own", async () => {
    await make({ code: "GAFREE", percentOff: 100, ticketTypeIds: ["ga"] });
    const err = await refusal(buy([["ga", 1], ["vip", 1]], "GAFREE"));
    expect([err.status, checkoutErrorCode(err), promoCodeMessage(err)]).toEqual([400, "promo_code_free_tickets_alone", PROMO_TEXT.freeOnTheirOwn]);
  });

  it("a guest's emailed link while the code is used up can be tried again; once it's off, it can't", async () => {
    const free = await make({ code: "FREEBIE", percentOff: 100 });
    expect(await buy([["ga", 1]], "FREEBIE")).toMatchObject({ status: "confirmation_sent" });
    expect(await buy([["ga", 1]], "FREEBIE", "other@example.com")).toMatchObject({ status: "confirmation_sent" });
    await api.runDeferred();
    const links = api.sendEmail.mock.calls.flatMap(([message]) => message.text.match(/confirm#token=([A-Za-z0-9_-]+)/)?.[1] ?? []);
    expect(links).toHaveLength(2);
    await updatePromoCode(event.eventId, free.promoCodeId, { maxUses: 1 }, getToken);
    expect((await confirmFreeOrder(links[0])).url).toContain("/checkout/");
    const usedUp = await refusal(confirmFreeOrder(links[1]));
    expect([usedUp.status, checkoutErrorCode(usedUp)]).toEqual([409, "promo_code_busy"]);
    await updatePromoCode(event.eventId, free.promoCodeId, { active: false }, getToken);
    const off = await refusal(confirmFreeOrder(links[1]));
    expect([off.status, checkoutErrorCode(off), off.message]).toEqual([409, undefined, "The promo code on this booking has ended. Book again from the event page."]);
  });
});

describe("the host's panel", () => {
  it("makes, lists, changes and deletes a code; one in use can only be turned off", async () => {
    const early = await make({ code: "early20", percentOff: 20 });
    const spare = await make({ code: "SPARE", amountOffCents: 500, ticketTypeIds: ["vip"], maxUses: 5 });
    expect((await listPromoCodes(event.eventId, getToken)).items).toEqual([spare, early]);
    expect(await updatePromoCode(event.eventId, early.promoCodeId, { active: false }, getToken)).toMatchObject({ code: "EARLY20", status: "off" });
    await updatePromoCode(event.eventId, early.promoCodeId, { active: true, maxUses: 1 }, getToken);
    await buy([["ga", 1]], "EARLY20");
    expect((await listPromoCodes(event.eventId, getToken)).items[1]).toMatchObject({ status: "used_up", uses: 1 });
    expect(isUsedRefusal(await refusal(deletePromoCode(event.eventId, early.promoCodeId, getToken)))).toBe(true);
    expect(await deletePromoCode(event.eventId, spare.promoCodeId, getToken)).toBeUndefined();
  });

  it("every field the API refuses is one the form shows", async () => {
    const fields = async (input: Record<string, unknown>) => promoErrorsFrom((await refusal(make(input as unknown as Parameters<typeof make>[0]))).fieldErrors);
    const good = { code: "GOOD", percentOff: 10 };
    expect(await fields({ ...good, code: "a b" })).toEqual({ code: expect.any(String) });
    expect(await fields({ ...good, percentOff: 101 })).toEqual({ amount: expect.any(String) });
    expect(await fields({ code: "GOOD", amountOffCents: 0 })).toEqual({ amount: expect.any(String) });
    expect(await fields({ ...good, ticketTypeIds: ["gone"] })).toEqual({ ticketTypeIds: expect.any(String) });
    expect(await fields({ ...good, maxUses: 0 })).toEqual({ maxUses: expect.any(String) });
    expect(await fields({ ...good, endsOn: "2020-01-01" })).toEqual({ endsOn: expect.any(String) });
    await make({ code: "GOOD", percentOff: 10 });
    expect(await fields(good)).toEqual({ code: "This event already has that code." });
  });

  it("no room for another code, or a session that has ended, is said in words", async () => {
    for (let i = 0; i < MAX_PROMO_CODES_PER_EVENT; i++) await make({ code: `CODE${i}`, percentOff: 10 });
    const full = await refusal(make({ code: "ONEMORE", percentOff: 10 }));
    expect([full.status, promoErrorsFrom(full.fieldErrors), promoErrorText(full, "fallback")]).toEqual([
      409,
      {},
      `This event already has ${MAX_PROMO_CODES_PER_EVENT} promo codes, the most it can.`,
    ]);
    const signedOut = await refusal(listPromoCodes(event.eventId, async () => ""));
    expect(promoErrorText(signedOut, "fallback")).toBe("Your session has ended. Sign in again.");
  });
});
