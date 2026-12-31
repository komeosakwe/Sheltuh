import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  adminAddSalesPeople,
  adminDeleteSalesPerson,
  adminGetSales,
  adminLogSales,
  adminUpdateSalesPerson,
} from "@/lib/server/handlers/sales";
import { runSalesMailCron } from "@/lib/server/handlers/sales-mail";
import { createSalesMail } from "@/lib/server/sales-mail";
import { CRON_SECRET, TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The sales tracker on a database with neither 20261229000400_sales_mail_privacy.sql
 * nor 20261229000500_sales_pipeline.sql, which needs the first: the page is off,
 * and nobody who asked us to stop is forgotten.
 */

const MIGRATIONS = ["20261229000400_sales_mail_privacy.sql", "20261229000500_sales_pipeline.sql", "20261230000200_sales_event_cycle.sql", "20261231000060_sales_named_emails.sql", "20270106000000_sales_people_history.sql"];

let api: TestApi;
let applyMissing: Awaited<ReturnType<typeof createTestDb>>["applyMissing"];
let admin: { token: string };

beforeAll(async () => {
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const testDb = await createTestDb({ without: MIGRATIONS });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
}, 120_000);
afterAll(() => {
  vi.restoreAllMocks();
});

const add = (...emails: string[]) =>
  api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: emails.map((email) => ({ track: "host", email })) } });
const update = (personId: string, body: object) => api.call(adminUpdateSalesPerson, { token: admin.token, method: "PATCH", params: { personId }, body });
const remove = (personId: string) => api.call(adminDeleteSalesPerson, { token: admin.token, method: "DELETE", params: { personId } });
const people = async () => (await api.db.query<{ email: string }>(`select email from private.sales_people order by email`)).map((p) => p.email);
let stopped: string;

describe("before the migrations", () => {
  it("adding, changing and logging say the database has to be updated, and save nothing", async () => {
    const [fine, asked] = await api.db.query<{ id: string }>(
      `insert into private.sales_people (track, email, do_not_contact) values ('host', 'b@night.test', false), ('host', 'c@night.test', true) returning id`,
    );
    stopped = asked.id;
    const calls = [
      await add("a@night.test"),
      await update(stopped, { email: "else@night.test" }),
      await update(stopped, { doNotContact: false }),
      await api.call(adminLogSales, { token: admin.token, method: "POST", params: { personId: fine.id }, body: { kind: "email" } }),
      await api.call(adminGetSales, { token: admin.token }),
    ];
    expect(calls.map(({ status }) => status)).toEqual([503, 503, 503, 503, 503]);
    expect(await people()).toEqual(["b@night.test", "c@night.test"]);
    await api.db.query(`insert into private.sales_found (address_hash, state, email, org, track) values (repeat('a', 64), 'offered', 'b@night.test', 'B', 'host')`);
    expect((await remove(fine.id)).status).toBe(204);
    expect((await remove(fine.id)).status).toBe(204);
    expect(await api.db.query(`select state, email, org from private.sales_found`)).toEqual([{ state: "done", email: "", org: "" }]);
  });

  it("someone who asked us to stop isn't deleted, as that couldn't be remembered", async () => {
    expect((await remove(stopped)).status).toBe(409);
    expect(await people()).toEqual(["c@night.test"]);
  });

  it("the Gmail link counts as off", async () => {
    const env = { SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b", SALES_MAIL_KEY: randomBytes(32).toString("base64") };
    const google = vi.fn();
    api.salesMail = createSalesMail(env, google);
    await api.db.query(`insert into private.sales_mailboxes (email, refresh_token_encrypted) values ('us@sheltuh.test', 'x')`);
    const run = await api.call(runSalesMailCron, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect([run.status, run.body.mailboxes]).toEqual([200, 0]);
    expect(google).not.toHaveBeenCalled();
    api.salesMail = undefined;
  });

  it("an error that isn't the missing migration is still an error", async () => {
    await api.db.query(`alter table private.sales_people rename to sales_people_away`);
    expect((await remove(stopped)).status).toBe(500);
    await api.db.query(`alter table private.sales_people_away rename to sales_people`);
  });

  it("the pipeline's stops without the other, changing nothing", async () => {
    await expect(applyMissing([MIGRATIONS[1]])).rejects.toThrow(/Nothing was changed\. Run 20261229000400_sales_mail_privacy\.sql first/);
    expect(await api.db.query(`select 1 from information_schema.columns where table_name = 'sales_people' and column_name = 'step'`)).toEqual([]);
  });

  it("once both are applied, they can be deleted and are remembered", async () => {
    await applyMissing();
    expect((await remove(stopped)).status).toBe(204);
    expect((await add("c@night.test")).status).toBe(409);
  });
});
