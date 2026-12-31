import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesCard } from "@/lib/sales";
import { adminAddSalesPeople, adminDeleteSalesPerson } from "@/lib/server/handlers/sales";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Who added and who deleted people in the sales tracker (20270106000000_sales_people_history.sql;
 * docs/architecture.md, "Sales tracker"): one row each, a hash of the address and never the address,
 * never changed, and only the owner reads it.
 */
const MIGRATION = "20270106000000_sales_people_history.sql";

interface Row {
  action: string;
  person_id: string;
  track: string;
  address_hash: string | null;
  done_by: string | null;
}
const history = (api: TestApi) =>
  api.db.query<Row>(`select action, person_id, track, address_hash, done_by from private.sales_people_history order by id`);
const hashOf = async (api: TestApi, email: string) =>
  (await api.db.query<{ hash: string }>(`select private.sales_address_hash($1) as hash`, [email]))[0].hash;

describe("with the migration", () => {
  let api: TestApi;
  let reset: () => Promise<void>;
  let admin: { token: string; userId: string };
  let sales: { token: string; userId: string };

  beforeAll(async () => {
    const testDb = await createTestDb();
    reset = testDb.reset;
    api = new TestApi(testDb.db);
  });
  beforeEach(async () => {
    await reset();
    api = new TestApi(api.db);
    admin = await signUpAdmin(api);
    sales = await api.signUp({ sales: true });
  });

  const add = async (token: string, people: object[]) => api.call(adminAddSalesPeople, { token, method: "POST", body: { people } });
  const remove = (token: string, personId: string) => api.call(adminDeleteSalesPerson, { token, method: "DELETE", params: { personId } });

  it("records each person added and deleted, by whom, with a hash of their address and never the address", async () => {
    const added = await add(sales.token, [
      { track: "venue", org: "Night Market", email: "Hi@Night.test" },
      { track: "sponsor", org: "No Email Co" },
    ]);
    const [market, noEmail]: SalesCard[] = added.body.people;
    // One skipped as already there isn't added, so isn't recorded.
    expect((await add(admin.token, [{ track: "host", email: "hi@night.test" }])).body.skipped).toBe(1);
    expect((await remove(admin.token, market.id)).status).toBe(204);
    expect((await remove(admin.token, market.id)).status).toBe(204);

    const hash = await hashOf(api, "hi@night.test");
    expect(await history(api)).toEqual([
      { action: "added", person_id: market.id, track: "venue", address_hash: hash, done_by: sales.userId },
      { action: "added", person_id: noEmail.id, track: "sponsor", address_hash: null, done_by: sales.userId },
      { action: "deleted", person_id: market.id, track: "venue", address_hash: hash, done_by: admin.userId },
    ]);
    const stored = JSON.stringify(await api.db.query(`select * from private.sales_people_history`)).toLowerCase();
    expect(stored).not.toContain("night.test");
    expect(stored).not.toContain("night market");
  });

  it("the deletion and its record are one: a deletion that fails records nothing", async () => {
    const [person]: SalesCard[] = (await add(admin.token, [{ track: "host", email: "hi@night.test" }])).body.people;
    // The record can't be written: the person isn't deleted either.
    await api.db.query(`alter table private.sales_people_history add constraint refuse_deleted check (action <> 'deleted') not valid`);
    try {
      expect((await remove(admin.token, person.id)).status).toBe(500);
    } finally {
      await api.db.query(`alter table private.sales_people_history drop constraint refuse_deleted`);
    }
    expect((await history(api)).map(({ action }) => action)).toEqual(["added"]);
    expect(await api.db.query(`select 1 from private.sales_people where id = $1`, [person.id])).toHaveLength(1);
  });

  it("the code from before it deletes through the one-argument version: recorded, by nobody known", async () => {
    const [person]: SalesCard[] = (await add(admin.token, [{ track: "host", email: "hi@night.test" }])).body.people;
    await api.db.query(`select private.delete_sales_person($1)`, [person.id]);
    expect((await history(api)).at(-1)).toMatchObject({ action: "deleted", person_id: person.id, done_by: null });
  });

  it("is never changed or removed, row by row", async () => {
    await add(admin.token, [{ track: "host", email: "hi@night.test" }]);
    await expect(api.db.query(`update private.sales_people_history set done_by = null`)).rejects.toThrow(/never changed/);
    await expect(api.db.query(`delete from private.sales_people_history`)).rejects.toThrow(/never changed/);
    expect(await history(api)).toHaveLength(1);
  });

  it("only the server's own role can read it: RLS on, no policies, no grants, nothing a client can call", async () => {
    const [table] = await api.db.query<{ rls: boolean; policies: number; granted: boolean }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('anon', c.oid, 'select')
              or has_table_privilege('authenticated', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'insert') as granted
         from pg_class c where c.oid = 'private.sales_people_history'::regclass`,
    );
    expect(table).toEqual({ rls: true, policies: 0, granted: false });
    const functions = await api.db.query<{ name: string; pinned: boolean; callable: boolean; definer: boolean }>(
      `select p.oid::regprocedure::text as name, p.prosecdef as definer,
              coalesce('search_path=""' = any(p.proconfig), false) as pinned,
              has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') as callable
         from pg_proc p where p.pronamespace = 'private'::regnamespace
          and p.proname in ('delete_sales_person', 'sales_people_added', 'sales_people_history_kept') order by 1`,
    );
    expect(functions).toEqual(
      ["private.delete_sales_person(uuid)", "private.delete_sales_person(uuid,uuid)", "private.sales_people_added()", "private.sales_people_history_kept()"].map(
        (name) => ({ name, definer: false, pinned: true, callable: false }),
      ),
    );
  });
});

describe("before the migration", () => {
  let api: TestApi;
  let applyMissing: () => Promise<void>;
  let admin: { token: string; userId: string };

  beforeAll(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const testDb = await createTestDb({ without: MIGRATION });
    applyMissing = testDb.applyMissing;
    api = new TestApi(testDb.db);
    admin = await signUpAdmin(api);
  }, 120_000);
  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("people are added and deleted as before, nothing is recorded, and it's said once; once it's applied, both are", async () => {
    const add = async (email: string): Promise<SalesCard> =>
      (await api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: [{ track: "host", email }] } })).body.people[0];
    const remove = (personId: string) => api.call(adminDeleteSalesPerson, { token: admin.token, method: "DELETE", params: { personId } });
    for (const email of ["a@night.test", "b@night.test"]) expect((await remove((await add(email)).id)).status).toBe(204);
    expect(await api.db.query(`select 1 from private.sales_people`)).toEqual([]);
    expect(await api.db.query(`select to_regclass('private.sales_people_history') as t`)).toEqual([{ t: null }]);
    expect(vi.mocked(console.warn).mock.calls.filter(([message]) => String(message).includes(MIGRATION))).toHaveLength(1);

    await applyMissing();
    const person = await add("c@night.test");
    expect((await remove(person.id)).status).toBe(204);
    expect((await history(api)).map(({ action, done_by }) => [action, done_by])).toEqual([
      ["added", admin.userId],
      ["deleted", admin.userId],
    ]);
  });
});
