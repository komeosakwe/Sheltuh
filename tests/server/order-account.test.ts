import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createCheckout } from "@/lib/server/handlers/orders";
import type { EventRecord } from "@/lib/server/types";
import { embeddedSession, TestApi } from "./helpers/api";
import { approvedOrganiser, enablePayouts, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { member, type Member } from "./helpers/members";
import { seatedEvent } from "./helpers/seating";
import { createTestDb } from "./helpers/test-db";

// private.order_accounts (lib/server/order-account.ts): the account that made
// an order, for "Been to" as others see it (docs/architecture.md, "Been to").

let api: TestApi;
let reset: () => Promise<void>;
let event: EventRecord;
let buyer: Member;
let seated: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  let sessions = 0;
  api.stripe.checkout.sessions.create.mockImplementation(async () => embeddedSession(`cs_test_${++sessions}`));
  const admin = await signUpAdmin(api);
  const organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, {
    ticketTypes: [
      { id: "ga", name: "General", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
      { id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 },
    ],
  });
  await enablePayouts(api, organiser.organiserId);
  seated = (await seatedEvent(api, organiser, admin, { overrides: { title: "Rush Hall" } })).event;
  buyer = await member(api);
});

afterEach(() => void vi.restoreAllMocks());

async function checkout(ticketTypeId: string, buyerEmail: string, token?: string) {
  const res = await api.call(createCheckout, {
    params: { eventId: event.eventId },
    body: { lineItems: [{ ticketTypeId, quantity: 1 }], buyerEmail, buyerName: "Zoë Smith" },
    token,
    headers: { "x-forwarded-for": "203.0.113.7", "idempotency-key": crypto.randomUUID() },
  });
  await api.runDeferred();
  return res.status;
}
const accounts = () => api.db.query<{ user_id: string }>(`select user_id from private.order_accounts`);

it.each(["ga", "free"])("records the account of a signed-in %s checkout for its own confirmed email, whatever its case", async (type) => {
  expect(await checkout(type, buyer.email.toUpperCase(), buyer.token)).toBe(201);
  expect(await accounts()).toEqual([{ user_id: buyer.userId }]);
});

it("records the account of a signed-in paid checkout for seats, and nobody for a guest's", async () => {
  const seats = async (seatId: string, token?: string) => {
    const res = await api.call(createCheckout, {
      params: { eventId: seated.eventId },
      body: { seats: { mapVersion: seated.seating!.version, seatIds: [seatId] }, buyerEmail: buyer.email, buyerName: "Zoë Smith" },
      token,
      headers: { "x-forwarded-for": "203.0.113.7", "idempotency-key": crypto.randomUUID() },
    });
    await api.runDeferred();
    return res;
  };
  expect((await seats("A1")).status).toBe(201);
  expect(await accounts()).toEqual([]);
  const mine = await seats("A2", buyer.token);
  expect([mine.status, mine.body.url]).toEqual([201, expect.any(String)]);
  expect(await accounts()).toEqual([{ user_id: buyer.userId }]);
});

it("records nobody for a guest, a bad token, an unconfirmed email, or someone else's address", async () => {
  const other = await member(api);
  const unconfirmed = await member(api, { emailVerified: false });
  const paid = [
    await checkout("ga", buyer.email),
    await checkout("ga", buyer.email, "not-a-token"),
    await checkout("ga", buyer.email, other.token),
    await checkout("ga", unconfirmed.email, unconfirmed.token),
  ];
  expect(paid).toEqual([201, 201, 201, 201]);
  // Someone else's address: a confirmation link.
  expect(await checkout("free", buyer.email, other.token)).toBe(202);
  expect((await api.db.query(`select id from public.orders`)).length).toBe(5);
  expect(await accounts()).toEqual([]);
});

it("a failure to record it changes nothing for the buyer, and logs no more than the order's reference", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await api.db.query(`alter table private.order_accounts rename to order_accounts_away`);
  try {
    expect(await checkout("free", buyer.email, buyer.token)).toBe(201);
  } finally {
    await api.db.query(`alter table private.order_accounts_away rename to order_accounts`);
  }
  const logged = error.mock.calls.flat().join(" ");
  expect(logged).toContain("couldn't be recorded");
  for (const secret of [buyer.email, buyer.userId, buyer.token]) expect(logged).not.toContain(secret);
});
