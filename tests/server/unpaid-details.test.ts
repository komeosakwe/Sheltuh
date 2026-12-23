import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearUnpaidOrderDetails, UNPAID_DETAILS } from "@/lib/server/handlers/unpaid-details";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Card checkouts nobody paid lose the name and email typed into them after 30
// days (20261226000100_unpaid_order_details.sql); nothing else ever does.

let api: TestApi;
let reset: () => Promise<void>;
let event: { eventId: string; organiserId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const admin = await signUpAdmin(api);
  event = await publishedEvent(api, await approvedOrganiser(api, admin), admin);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** An order with a name, `daysOld`, with a card total unless `totalCents` says otherwise. */
async function order(
  status: "pending" | "paid" | "failed" | "oversold_refund_required" | "refunded",
  daysOld: number,
  { totalCents = 3230, paymentIntentId = null as string | null } = {},
) {
  const id = await insertOrder(api, event, "buyer@example.com", status, { tickets: 0 });
  // The name is only ever set when an order is made: give the row one the same way.
  await api.db.query(
    `with old as (delete from public.orders where id = $1 returning *)
     insert into public.orders (id, event_id, organiser_id, event_title, buyer_email, buyer_name, line_items, subtotal_cents,
       buyer_fee_cents, total_cents, application_fee_cents, status, stripe_payment_intent_id, created_at)
     select id, event_id, organiser_id, event_title, buyer_email, 'Sam Buyer', line_items, $2, 0, $2, 0, status, $3,
            now() - make_interval(days => $4)
       from old`,
    [id, totalCents, paymentIntentId, daysOld],
  );
  return id;
}

const details = async (id: string) =>
  (await api.db.query(`select buyer_email, buyer_name, details_notice_at is not null as noticed, status::text as status, total_cents from public.orders where id = $1`, [id]))[0];

const KEPT = { buyer_email: "buyer@example.com", buyer_name: "Sam Buyer", noticed: true };
const CLEARED = { buyer_email: null, buyer_name: null, noticed: false };

const anotherHour = () => api.db.query(`delete from private.platform_rate_limits where bucket = 'unpaid_details'`);

describe("clearUnpaidOrderDetails", () => {
  it("clears a card order that was never paid after 30 days, and keeps the order", async () => {
    const due = await order("failed", 31);
    const recent = await order("failed", 29);
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(1);
    expect(await details(due)).toEqual({ ...CLEARED, status: "failed", total_cents: 3230 });
    expect(await details(recent)).toMatchObject(KEPT);
  });

  it("leaves alone every order with a sign of a payment, every pending one still open and free ones", async () => {
    const flagged = await order("failed", 400);
    await api.db.query(
      `select private.raise_payment_exception('manual_refund_required', $1, null, null, null, now(), '{}'::jsonb)`,
      [flagged],
    );
    const kept = [
      flagged,
      await order("paid", 400, { paymentIntentId: "pi_paid" }),
      await order("refunded", 400, { paymentIntentId: "pi_refunded" }),
      await order("oversold_refund_required", 400, { paymentIntentId: "pi_oversold" }),
      await order("failed", 400, { paymentIntentId: "pi_paid_late" }),
      await order("pending", 400),
      await order("failed", 400, { totalCents: 0 }),
    ];
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(0);
    for (const id of kept) expect(await details(id)).toMatchObject(KEPT);
  });

  it("clears a pending order given up on only when its checkout was a test one, where no money can have moved", async () => {
    const givenUp = async (sessionId: string | null, { outcome = "missing", next = null as string | null, daysOld = 31, paymentIntentId = null as string | null } = {}) => {
      const id = await order("pending", daysOld, { paymentIntentId });
      await api.db.query(`update public.orders set stripe_checkout_session_id = $2 where id = $1`, [id, sessionId]);
      await api.db.query(
        `insert into private.checkout_expiry_checks (order_id, last_outcome, next_check_at) values ($1, $2, $3::timestamptz)`,
        [id, outcome, next],
      );
      return id;
    };
    const due = await givenUp("cs_test_gone");
    const flagged = await givenUp("cs_test_flagged");
    await api.db.query(`select private.raise_payment_exception('manual_refund_required', $1, null, null, null, now(), '{}'::jsonb)`, [flagged]);
    const kept = [
      flagged,
      // Stripe not finding a live checkout can also mean the wrong account was asked: not proof.
      await givenUp("cs_live_gone"),
      await givenUp("csxtestxgone"),
      await givenUp("pi_gone"),
      await givenUp(null),
      await givenUp("cs_test_paid", { outcome: "complete" }),
      await givenUp("cs_test_still_asked", { next: new Date(Date.now() + 3_600_000).toISOString() }),
      await givenUp("cs_test_recent", { daysOld: 29 }),
      await givenUp("cs_test_with_payment", { paymentIntentId: "pi_1" }),
    ];
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(1);
    expect(await details(due)).toEqual({ ...CLEARED, status: "pending", total_cents: 3230 });
    for (const id of kept) expect(await details(id)).toMatchObject(KEPT);
  });

  it("runs at most once an hour, and has nothing left to do the next time", async () => {
    await order("failed", 31);
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(1);
    const later = await order("failed", 32);
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(0);
    await anotherHour();
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(1);
    expect(await details(later)).toMatchObject(CLEARED);
    await anotherHour();
    expect(await clearUnpaidOrderDetails(api.deps)).toBe(0);
  });

  it("refuses a period under a week, and does nothing before the migration", async () => {
    await expect(api.db.query(`select private.clear_unpaid_order_details(interval '1 day', 10)`)).rejects.toThrow(/invalid arguments/);
    const due = await order("failed", 31);
    await api.db.query(`alter function private.clear_unpaid_order_details(interval, integer) rename to not_there_yet`);
    try {
      expect(await clearUnpaidOrderDetails(api.deps)).toBe(0);
    } finally {
      await api.db.query(`alter function private.not_there_yet(interval, integer) rename to clear_unpaid_order_details`);
    }
    expect(await details(due)).toMatchObject(KEPT);
    expect(UNPAID_DETAILS.keepFor).toBe("30 days");
  });
});
