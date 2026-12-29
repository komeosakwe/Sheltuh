import Stripe from "stripe";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPayoutAccount, PAYOUT_ACCOUNT_LIMIT } from "@/lib/server/handlers/payout-account";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, disablePayouts, enablePayouts, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** GET /api/organisers/me/payout-account: the bank payouts go to, from Stripe, never stored. */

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
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  await enablePayouts(api, organiser.organiserId);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const get = (token: string = organiser.token) => api.call(getPayoutAccount, { token });
const bank = (over: Partial<Stripe.BankAccount>) => ({
  id: "ba_x",
  object: "bank_account",
  bank_name: "BANK",
  last4: "0000",
  currency: "aud",
  default_for_currency: false,
  ...over,
});

describe("GET /api/organisers/me/payout-account", () => {
  it("needs an organiser", async () => {
    expect((await api.call(getPayoutAccount)).status).toBe(401);
    const member = await api.signUp();
    expect((await get(member.token)).status).toBe(404);
  });

  it("returns the AUD default bank's name and last 4 from Stripe, privately", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({ account: { bankName: "WESTPAC BANKING CORPORATION", last4: "6789" } });
    expect(api.stripe.accounts.listExternalAccounts).toHaveBeenCalledWith("acct_test_1", { object: "bank_account", limit: 10 });
    // Never stored: nothing about the bank in the organiser's row.
    const [row] = await api.db.query<Record<string, unknown>>(`select to_jsonb(o) as organiser from public.organisers o where o.id = $1`, [organiser.organiserId]);
    // Ids and timestamps are generated, so they can contain "6789" by chance: leave them out.
    const generated = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2}))$/i;
    const stored = JSON.stringify(row, (_key, value: unknown) => (typeof value === "string" && generated.test(value) ? null : value));
    expect(stored).not.toMatch(/6789|WESTPAC/);
  });

  it("picks AUD's default over other accounts and currencies, falls back to the first AUD one, and a null bank name stays null", async () => {
    api.stripe.accounts.listExternalAccounts.mockResolvedValueOnce({
      object: "list",
      has_more: false,
      data: [
        bank({ last4: "1111", currency: "usd", default_for_currency: true }),
        bank({ last4: "2222" }),
        bank({ last4: "3333", bank_name: null, default_for_currency: true }),
      ],
    });
    expect((await get()).body).toEqual({ account: { bankName: null, last4: "3333" } });

    api.stripe.accounts.listExternalAccounts.mockResolvedValueOnce({
      object: "list",
      has_more: false,
      data: [bank({ last4: "1111", currency: "usd", default_for_currency: true }), bank({ last4: "2222", bank_name: "NAB" })],
    });
    expect((await get()).body).toEqual({ account: { bankName: "NAB", last4: "2222" } });

    api.stripe.accounts.listExternalAccounts.mockResolvedValueOnce({
      object: "list",
      has_more: false,
      data: [bank({ last4: "1111", currency: "usd", default_for_currency: true })],
    });
    expect((await get()).body).toEqual({ account: null });
  });

  it("is null without Stripe payouts, without asking Stripe", async () => {
    await disablePayouts(api, organiser.organiserId);
    expect((await get()).body).toEqual({ account: null });
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [organiser.organiserId]);
    expect((await get()).body).toEqual({ account: null });
    const pending = await api.signUp();
    await api.db.query(
      `update public.organisers set owner_user_id = $1, status = 'pending' where id = $2`,
      [pending.userId, organiser.organiserId],
    );
    await enablePayouts(api, organiser.organiserId);
    expect((await get(pending.token)).body).toEqual({ account: null });
    expect(api.stripe.accounts.listExternalAccounts).not.toHaveBeenCalled();
  });

  it("is null when Stripe can't be asked, and logs Stripe's error type only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.stripe.accounts.listExternalAccounts.mockRejectedValueOnce(
      new Stripe.errors.StripePermissionError({ message: "acct_test_1 has no access", type: "invalid_request_error" }),
    );
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ account: null });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/acct_test_1|has no access/);
  });

  it("an error that isn't Stripe's is a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.stripe.accounts.listExternalAccounts.mockRejectedValueOnce(new TypeError("bug"));
    expect((await get()).status).toBe(500);
  });

  it(`is rate limited per account (${PAYOUT_ACCOUNT_LIMIT.hits} in ${PAYOUT_ACCOUNT_LIMIT.window})`, async () => {
    await api.db.query(`insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, $2, now(), $3)`, [
      organiser.userId,
      PAYOUT_ACCOUNT_LIMIT.bucket,
      PAYOUT_ACCOUNT_LIMIT.hits,
    ]);
    const res = await get();
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("rate_limited");
    expect(api.stripe.accounts.listExternalAccounts).not.toHaveBeenCalled();
  });
});
