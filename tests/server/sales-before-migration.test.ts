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

/** The sales tracker on a database that doesn't have 20261229000400_sales_mail_privacy.sql yet: it works as before, and nobody who asked us to stop is forgotten. */

const MIGRATION = "20261229000400_sales_mail_privacy.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string };

beforeAll(async () => {
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const testDb = await createTestDb({ without: MIGRATION });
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
const people = async () => (await api.call(adminGetSales, { token: admin.token })).body.people.map((p: { email: string }) => p.email).sort();

describe("before the migration", () => {
  let stopped: string;

  it("people are added, changed, logged and deleted as before", async () => {
    const added = await add("a@night.test", "b@night.test", "c@night.test");
    expect([added.status, added.body.people.length, added.body.skipped, added.body.stopped]).toEqual([201, 3, 0, 0]);
    const [a, b, c] = added.body.people;
    expect((await update(a.id, { email: "new@night.test" })).body.email).toBe("new@night.test");
    expect((await api.call(adminLogSales, { token: admin.token, method: "POST", params: { personId: a.id }, body: { kind: "email" } })).status).toBe(201);
    await api.db.query(`insert into private.sales_found (address_hash, state, email, org, track) values (repeat('a', 64), 'offered', 'b@night.test', 'B', 'host')`);
    expect((await remove(b.id)).status).toBe(204);
    expect((await remove(b.id)).status).toBe(204);
    expect(await api.db.query(`select state, email, org from private.sales_found`)).toEqual([{ state: "done", email: "", org: "" }]);
    expect(await people()).toEqual(["c@night.test", "new@night.test"]);
    stopped = c.id;
  });

  it("someone who asked us to stop isn't deleted, as that couldn't be remembered", async () => {
    await update(stopped, { doNotContact: true });
    expect((await remove(stopped)).status).toBe(409);
    // Nor is their address changed: the old one couldn't be either.
    expect((await update(stopped, { email: "else@night.test", doNotContact: false })).status).toBe(409);
    expect((await update(stopped, { email: "c@night.test", notes: "Rang them" })).status).toBe(200);
    expect(await people()).toContain("c@night.test");
  });

  it("the Gmail link counts as off", async () => {
    const env = { SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b", SALES_MAIL_KEY: randomBytes(32).toString("base64") };
    const google = vi.fn();
    api.salesMail = createSalesMail(env, google);
    await api.db.query(`insert into private.sales_mailboxes (email, refresh_token_encrypted) values ('us@sheltuh.test', 'x')`);
    expect((await api.call(adminGetSales, { token: admin.token })).body.mail).toBeUndefined();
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

  it("once it's applied, they can be deleted and are remembered", async () => {
    await applyMissing();
    expect((await remove(stopped)).status).toBe(204);
    expect((await add("c@night.test")).status).toBe(409);
  });
});
