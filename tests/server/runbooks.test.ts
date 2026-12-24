import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// The queries in docs/runbooks.md, run as they're written there.

let api: TestApi;
let reset: () => Promise<void>;

const queries = [...readFileSync("docs/runbooks.md", "utf8").matchAll(/```sql\n([\s\S]*?)```/g)].map(([, sql]) => sql);
const query = (text: string) => {
  const found = queries.filter((sql) => sql.includes(text));
  expect(found).toHaveLength(1);
  return found[0];
};

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});
beforeEach(() => reset());

describe("docs/runbooks.md", () => {
  it("lists the paid orders still waiting, with what decides each one", async () => {
    const admin = await signUpAdmin(api);
    const event = await publishedEvent(api, await approvedOrganiser(api, admin), admin);
    const order = async (status: "pending" | "paid", outcome: string, days: number) => {
      const id = await insertOrder(api, event, "buyer@example.com", status, { tickets: 0 });
      await api.db.query(`update public.orders set created_at = now() - make_interval(days => $2) where id = $1`, [id, days]);
      await api.db.query(
        `insert into private.checkout_expiry_checks (order_id, last_outcome, next_check_at) values ($1, $2, null)`,
        [id, outcome],
      );
      return id;
    };
    const old = await order("pending", "complete", 20);
    const recent = await order("pending", "complete", 1);
    await order("paid", "complete", 1);
    await order("pending", "missing", 1);
    await api.db.query(
      `select private.raise_payment_exception('manual_refund_required', $1, null, null, null, null, '{"reason":"event_ended"}'::jsonb)`,
      [recent],
    );
    const rows = await api.db.query(query("too_old_to_settle_itself"));
    expect(rows).toEqual([
      expect.objectContaining({ id: old, event_ended: false, too_old_to_settle_itself: true, waiting_for_a_person: null }),
      expect.objectContaining({ id: recent, event_ended: false, too_old_to_settle_itself: false, waiting_for_a_person: "event_ended" }),
    ]);
  });

  it("the table access check returns nothing on a database set up by the migrations", async () => {
    expect(await api.db.query(query("role_table_grants"))).toEqual([]);
  });
});
