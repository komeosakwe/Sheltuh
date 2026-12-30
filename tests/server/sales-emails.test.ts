import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_SALES_EMAILS, type SalesCard, type SalesCrm } from "@/lib/sales";
import { adminAddSalesPeople, adminDeleteSalesPerson, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm } from "@/lib/server/handlers/sales-board";
import { adminAddSalesEmail, adminDeleteSalesEmail, adminUpdateSalesEmail } from "@/lib/server/handlers/sales-emails";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** Someone in sales with more than one address, each named (docs/architecture.md, "Sales tracker", "More than one address"). */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
const NOBODY = "00000000-0000-4000-8000-000000000000";

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
});

type Body = Record<string, unknown>;
const as = () => ({ token: admin.token });
const board = async (): Promise<SalesCrm> => (await api.call(adminGetSalesCrm, as())).body;
const addPeople = (people: Body[]) => api.call(adminAddSalesPeople, { ...as(), method: "POST", body: { people } });
const addPerson = async (extra: Body = {}): Promise<SalesCard> =>
  (await addPeople([{ track: "host", org: "Night Market", email: "sam@night.test", ...extra }])).body.people[0];
const addEmail = (personId: string, body: Body) => api.call(adminAddSalesEmail, { ...as(), method: "POST", params: { personId }, body });
const changeEmail = (personId: string, emailId: string, body: Body) =>
  api.call(adminUpdateSalesEmail, { ...as(), method: "PATCH", params: { personId, emailId }, body });
const removeEmail = (personId: string, emailId: string) => api.call(adminDeleteSalesEmail, { ...as(), method: "DELETE", params: { personId, emailId } });
const update = (personId: string, body: Body) => api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId }, body });
const stopped = (email: string) => api.db.query(`select private.keep_sales_address($1, true)`, [email]);

describe("who can use it", () => {
  it("refuses members and signed-out visitors, and changes nothing", async () => {
    const person = await addPerson();
    const member = await api.signUp();
    const calls = [
      [adminAddSalesEmail, { method: "POST", params: { personId: person.id }, body: { email: "jo@night.test" } }],
      [adminUpdateSalesEmail, { method: "PATCH", params: { personId: person.id, emailId: NOBODY }, body: { label: "CEO" } }],
      [adminDeleteSalesEmail, { method: "DELETE", params: { personId: person.id, emailId: NOBODY } }],
    ] as const;
    for (const [handler, options] of calls) {
      expect((await api.call(handler as typeof adminAddSalesEmail, { ...options, token: member.token } as never)).status).toBe(403);
      expect((await api.call(handler as typeof adminAddSalesEmail, options as never)).status).toBe(401);
    }
    expect(await api.db.query(`select 1 from private.sales_person_emails`)).toEqual([]);
  });

  it("keeps them where only the server reads them: RLS on, no policies, no grants", async () => {
    const [table] = await api.db.query<{ rls: boolean; policies: number; granted: boolean }>(
      `select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('anon', c.oid, 'select') as granted
         from pg_class c where c.oid = 'private.sales_person_emails'::regclass`,
    );
    expect(table).toEqual({ rls: true, policies: 0, granted: false });
    const callable = await api.db.query(
      `select p.proname from pg_proc p where p.pronamespace = 'private'::regnamespace
          and p.proname in ('add_sales_email', 'make_sales_email_main', 'stop_sales_address', 'delete_sales_person')
          and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`,
    );
    expect(callable).toEqual([]);
  });
});

describe("naming and adding addresses", () => {
  it("names the main one, adds others in order, changes and removes them, and the board has them all", async () => {
    const person = await addPerson({ emailLabel: "  Founder " });
    expect(person).toMatchObject({ email: "sam@night.test", emailLabel: "Founder", emails: [] });
    const first = await addEmail(person.id, { email: " Jo@Night.test ", label: "Manager", emailSource: "Their website" });
    expect(first.status).toBe(201);
    const second = await addEmail(person.id, { email: "accounts@night.test", label: "Accounts" });
    const [jo, accounts] = second.body.emails;
    expect(second.body.emails).toEqual([
      { id: jo.id, email: "jo@night.test", label: "Manager", emailSource: "Their website" },
      { id: accounts.id, email: "accounts@night.test", label: "Accounts", emailSource: "" },
    ]);
    expect((await changeEmail(person.id, jo.id, { label: "Booker", emailSource: "Met at the fair" })).body.emails[0]).toEqual({
      id: jo.id,
      email: "jo@night.test",
      label: "Booker",
      emailSource: "Met at the fair",
    });
    expect((await update(person.id, { emailLabel: "CEO" })).body.emailLabel).toBe("CEO");
    expect((await removeEmail(person.id, accounts.id)).body.emails.map(({ email }: { email: string }) => email)).toEqual(["jo@night.test"]);
    // Already gone is fine.
    expect((await removeEmail(person.id, accounts.id)).status).toBe(200);
    const [card] = (await board()).people;
    expect(card).toMatchObject({ emailLabel: "CEO", emails: [{ email: "jo@night.test", label: "Booker" }] });
    // Their count of emails sent is still a number.
    expect(card.activity.emails).toBe(0);
  });

  it("checks what's sent", async () => {
    const person = await addPerson();
    expect((await addEmail(person.id, { email: "not an address" })).body.fieldErrors).toEqual({ email: "Enter a valid email address." });
    expect((await addEmail(person.id, { email: "jo@night.test", label: "x".repeat(61) })).body.fieldErrors).toEqual({ label: "Must be 60 characters or fewer." });
    expect((await addEmail(person.id, { email: "jo@night.test", emailSource: 5 })).body.fieldErrors).toEqual({ emailSource: "Enter text." });
    expect((await update(person.id, { emailLabel: "x".repeat(61) })).body.fieldErrors).toEqual({ emailLabel: "Must be 60 characters or fewer." });
    expect((await addEmail(NOBODY, { email: "jo@night.test" })).status).toBe(404);
    expect((await changeEmail(person.id, NOBODY, { label: "CEO" })).status).toBe(404);
    expect((await changeEmail(person.id, NOBODY, { main: "yes" })).status).toBe(400);
  });

  it(`needs a main one first, has at most ${MAX_SALES_EMAILS} others, and keeps a main one while it has others`, async () => {
    const nameless = await addPerson({ email: "" });
    expect((await addEmail(nameless.id, { email: "jo@night.test" })).body.fieldErrors).toEqual({ email: "Add their main email first." });
    const person = await addPerson({ email: "sam@quiet.test", org: "Quiet Bar" });
    for (let n = 0; n < MAX_SALES_EMAILS; n++) expect((await addEmail(person.id, { email: `team${n}@quiet.test` })).status).toBe(201);
    const most = await addEmail(person.id, { email: "one-more@quiet.test" });
    expect([most.status, most.body.fieldErrors]).toEqual([400, { email: `Someone can have up to ${MAX_SALES_EMAILS} other emails.` }]);
    // The database holds to it too.
    await expect(api.db.query(`select private.add_sales_email($1, 'one-more@quiet.test', '', '')`, [person.id])).rejects.toThrow(/most addresses/);
    const cleared = await update(person.id, { email: "" });
    expect([cleared.status, cleared.body.fieldErrors?.email]).toEqual([400, "Make one of their other emails the main one first, or remove them."]);
    expect((await board()).people.find(({ id }) => id === person.id)?.email).toBe("sam@quiet.test");
  });
});

describe("one inbox is one person, main or not", () => {
  it("refuses another's main address, however it's written, and their own", async () => {
    const sam = await addPerson({ email: "sam.lee@gmail.com" });
    const jo = await addPerson({ email: "jo@quiet.test", org: "Quiet Bar" });
    for (const email of ["samlee@gmail.com", "Sam.Lee+events@googlemail.com", "jo@quiet.test"]) {
      const res = await addEmail(jo.id, { email });
      expect([res.status, res.body.fieldErrors]).toEqual([409, { email: "Someone with this email is already in sales." }]);
    }
    expect((await addEmail(sam.id, { email: "sam.lee@gmail.com" })).status).toBe(409);
    expect(await api.db.query(`select 1 from private.sales_person_emails`)).toEqual([]);
  });

  it("refuses another's other address as an other one, a new main one or a changed one", async () => {
    const sam = await addPerson();
    const jo = await addPerson({ email: "jo@quiet.test", org: "Quiet Bar" });
    const [other] = (await addEmail(sam.id, { email: "team@night.test", label: "Bookings" })).body.emails;
    expect((await addEmail(jo.id, { email: "TEAM@night.test" })).status).toBe(409);
    const changed = await update(jo.id, { email: "team@night.test" });
    expect([changed.status, changed.body.fieldErrors]).toEqual([409, { email: "Someone with this email is already in sales." }]);
    const [joOther] = (await addEmail(jo.id, { email: "bar@quiet.test" })).body.emails;
    expect((await changeEmail(jo.id, joOther.id, { email: "team@night.test" })).status).toBe(409);
    expect((await changeEmail(sam.id, other.id, { email: "jo@quiet.test" })).status).toBe(409);
    // Their own is fine, written another way.
    expect((await changeEmail(sam.id, other.id, { email: "Team@Night.test", label: "Team" })).status).toBe(200);
  });

  it("skips someone added at another's other address, as at their main one", async () => {
    const sam = await addPerson();
    await addEmail(sam.id, { email: "team@night.test" });
    const added = await addPeople([
      { track: "host", org: "Copy", email: "team@night.test" },
      { track: "host", org: "Copy 2", email: "sam@night.test" },
      { track: "venue", org: "New Hall", email: "hi@hall.test" },
    ]);
    expect([added.status, added.body.people.map(({ org }: SalesCard) => org), added.body.skipped]).toEqual([201, ["New Hall"], 2]);
  });

  it("makes another the main one, names and where it was found included", async () => {
    const person = await addPerson({ emailLabel: "Founder", emailSource: "Their website" });
    const [jo] = (await addEmail(person.id, { email: "jo@night.test", label: "Manager", emailSource: "Introduced by Alex" })).body.emails;
    const swapped = await changeEmail(person.id, jo.id, { main: true });
    expect(swapped.status).toBe(200);
    expect(swapped.body).toMatchObject({
      email: "jo@night.test",
      emailLabel: "Manager",
      emailSource: "Introduced by Alex",
      emails: [{ id: jo.id, email: "sam@night.test", label: "Founder", emailSource: "Their website" }],
    });
    // Nothing that Gmail compares with moved.
    const [row] = await api.db.query<{ moved: boolean }>(`select updated_at = created_at as moved from private.sales_people where id = $1`, [person.id]);
    expect(row.moved).toBe(true);
  });
});

describe("do not contact covers every address", () => {
  it("an address of theirs that asks us to stop marks them", async () => {
    const person = await addPerson();
    await addEmail(person.id, { email: "jo@night.test" });
    await api.db.query(`select private.stop_sales_address('JO@night.test')`);
    expect((await board()).people[0]).toMatchObject({ id: person.id, doNotContact: true });
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
  });

  it("one that asked and was deleted can't be given to someone who may be contacted, and keeps them marked", async () => {
    await stopped("jo@night.test");
    const open = await addPerson();
    const refused = await addEmail(open.id, { email: "jo@night.test" });
    expect([refused.status, refused.body.fieldErrors]).toEqual([409, { email: "They asked us not to contact them." }]);
    const marked = await addPerson({ email: "hi@quiet.test", org: "Quiet Bar" });
    await update(marked.id, { doNotContact: true });
    expect((await addEmail(marked.id, { email: "jo@night.test" })).status).toBe(201);
    const unmark = await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: marked.id }, body: { doNotContact: false, was: { doNotContact: true } } });
    expect([unmark.status, unmark.body.fieldErrors]).toEqual([409, { email: "They asked us not to contact them." }]);
    // Nor made main: they can't be written to anyway.
    const [jo] = (await board()).people.find(({ id }) => id === marked.id)!.emails;
    expect((await changeEmail(marked.id, jo.id, { main: true })).status).toBe(409);
  });

  it("someone marked who loses an address, or is deleted, has each remembered as one that asked", async () => {
    const person = await addPerson();
    await addEmail(person.id, { email: "team@night.test" });
    const [, jo] = (await addEmail(person.id, { email: "jo@night.test" })).body.emails;
    await update(person.id, { doNotContact: true });
    await removeEmail(person.id, jo.id);
    const fresh = await addPerson({ email: "new@hall.test", org: "Hall" });
    const asked = await addEmail(fresh.id, { email: "jo@night.test" });
    expect([asked.status, asked.body.fieldErrors]).toEqual([409, { email: "They asked us not to contact them." }]);
    expect((await api.call(adminDeleteSalesPerson, { ...as(), method: "DELETE", params: { personId: person.id } })).status).toBe(204);
    expect(await api.db.query(`select 1 from private.sales_person_emails`)).toEqual([]);
    for (const email of ["team@night.test", "jo@night.test", "sam@night.test"]) expect((await addEmail(fresh.id, { email })).status).toBe(409);
    expect((await addPeople([{ track: "host", email: "jo@night.test" }])).status).toBe(409);
  });

  it("deleting someone who may be contacted takes their other addresses with them, remembered only so Gmail doesn't offer them", async () => {
    const person = await addPerson();
    await addEmail(person.id, { email: "jo@night.test" });
    await api.call(adminDeleteSalesPerson, { ...as(), method: "DELETE", params: { personId: person.id } });
    expect(await api.db.query(`select 1 from private.sales_person_emails`)).toEqual([]);
    expect(await api.db.query(`select stopped from private.sales_found where address_hash = private.sales_address_hash('jo@night.test')`)).toEqual([{ stopped: false }]);
    expect((await addPerson({ email: "jo@night.test" })).emails).toEqual([]);
  });
});
