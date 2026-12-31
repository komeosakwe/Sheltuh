import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { adminAddSalesPeople, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm, adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { adminAddSalesEmail } from "@/lib/server/handlers/sales-emails";
import { adminConnectSalesMailbox, adminStartSalesMailbox } from "@/lib/server/handlers/sales-mail";
import { createSalesMail, GMAIL_SCOPE } from "@/lib/server/sales-mail";
import { runSalesMail } from "@/lib/server/sales-sync";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The sales pages on a database without 20261231000060_sales_named_emails.sql yet: everyone has one address with no name, and only saving either says why it can't be. */

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string };

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const testDb = await createTestDb({ without: ["20261231000060_sales_named_emails.sql", "20270106000000_sales_people_history.sql"] });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
}, 120_000);
afterAll(() => {
  vi.restoreAllMocks();
});

it("reads, adds and changes people with one unnamed address, says why other addresses can't be saved, and saves them once they can", async () => {
  const as = { token: admin.token };
  const added = await api.call(adminAddSalesPeople, { ...as, method: "POST", body: { people: [{ track: "host", org: "Night Market", email: "sam@night.test" }] } });
  expect(added.status).toBe(201);
  const { people } = (await api.call(adminGetSalesCrm, as)).body;
  expect(people).toMatchObject([{ email: "sam@night.test", emailLabel: "", emails: [] }]);
  const personId = people[0].id;
  expect((await api.call(adminGetSalesPerson, { ...as, params: { personId } })).body.person).toMatchObject({ emailLabel: "", emails: [] });
  expect((await api.call(adminUpdateSalesPerson, { ...as, method: "PATCH", params: { personId }, body: { notes: "Rooftop" } })).body.notes).toBe("Rooftop");
  // Gmail is read as before: a mailbox with nothing in it, asked about everyone.
  const searches: string[] = [];
  api.salesMail = createSalesMail({ SALES_GOOGLE_CLIENT_ID: "client", SALES_GOOGLE_CLIENT_SECRET: "secret", SALES_MAIL_KEY: randomBytes(32).toString("base64") }, (async (input: string) => {
    const url = new URL(input);
    if (url.pathname === "/token") return Response.json({ access_token: "access", refresh_token: "refresh", scope: GMAIL_SCOPE });
    if (url.pathname.endsWith("/profile")) return Response.json({ emailAddress: "sales@sheltuh.test" });
    searches.push(url.searchParams.get("q") ?? "");
    return Response.json({ messages: [] });
  }) as unknown as typeof fetch);
  const state = new URL((await api.call(adminStartSalesMailbox, { ...as, method: "POST" })).body.url).searchParams.get("state");
  expect((await api.call(adminConnectSalesMailbox, { ...as, method: "POST", body: { code: "c", state } })).status).toBe(201);
  api.deferred.length = 0;
  expect(await runSalesMail(api.deps)).toMatchObject({ mailboxes: 1, failed: 0 });
  expect(searches.some((q) => q.includes('from:"sam@night.test"'))).toBe(true);
  expect((await api.call(adminGetSalesCrm, as)).body.mail).toMatchObject({ found: [], mailboxes: [{ problem: null }] });

  const refusals = [
    await api.call(adminUpdateSalesPerson, { ...as, method: "PATCH", params: { personId }, body: { emailLabel: "CEO", notes: "Lost" } }),
    await api.call(adminAddSalesEmail, { ...as, method: "POST", params: { personId }, body: { email: "jo@night.test" } }),
    await api.call(adminAddSalesPeople, { ...as, method: "POST", body: { people: [{ track: "host", org: "Quiet Bar", email: "hi@quiet.test", emailLabel: "Owner" }] } }),
  ];
  expect(refusals.map(({ status, body }) => [status, body.error])).toEqual(
    Array(3).fill([503, "Other emails and their names can’t be saved until the database is updated."]),
  );
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("20261231000060_sales_named_emails.sql"));
  expect(await api.db.query(`select notes from private.sales_people`)).toEqual([{ notes: "Rooftop" }]);

  await applyMissing();
  expect((await api.call(adminUpdateSalesPerson, { ...as, method: "PATCH", params: { personId }, body: { emailLabel: "CEO" } })).body.emailLabel).toBe("CEO");
  const now = await api.call(adminAddSalesEmail, { ...as, method: "POST", params: { personId }, body: { email: "jo@night.test", label: "Manager" } });
  expect(now.body).toMatchObject({ email: "sam@night.test", emailLabel: "CEO", emails: [{ email: "jo@night.test", label: "Manager" }] });
});
