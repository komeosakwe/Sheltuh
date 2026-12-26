import postgres from "postgres";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SalesCard, SalesRecord } from "@/lib/sales";
import type { Db } from "@/lib/server/db";
import { adminAddSalesPeople, adminDeleteSalesPerson, adminLogSales, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { adminAnswerSalesFound } from "@/lib/server/handlers/sales-mail";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Someone who asked us to stop stays that way (docs/architecture.md, "Sales
 * tracker"): however their address or number is written, whoever saves what at
 * the same moment, and with a record of who marked them.
 */

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
/** Runs once, just before the next statement that matches: the moment between a handler's look and its save. */
let between: { statement: RegExp; run: () => Promise<unknown> } | null = null;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  const db: Db = {
    async query<T>(...args: Parameters<Db["query"]>) {
      const now = between;
      if (now?.statement.test(args[0])) {
        between = null;
        await now.run();
      }
      return testDb.db.query<T>(...args);
    },
  };
  api = new TestApi(db);
});
beforeEach(async () => {
  await reset();
  between = null;
  api = new TestApi(api.db);
  admin = await api.signUp({ admin: true, email: "alex.kim@sheltuh.test" });
});

const add = (...people: object[]) =>
  api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: people.map((person) => ({ track: "host", org: "Night Market", ...person })) } });
const addOne = async (person: object): Promise<SalesCard> => (await add(person)).body.people[0];
const update = (personId: string, body: object) => api.call(adminUpdateSalesPerson, { token: admin.token, method: "PATCH", params: { personId }, body });
const remove = (personId: string) => api.call(adminDeleteSalesPerson, { token: admin.token, method: "DELETE", params: { personId } });
const log = (personId: string, kind: string) => api.call(adminLogSales, { token: admin.token, method: "POST", params: { personId }, body: { kind } });
const record = async (personId: string): Promise<SalesRecord> =>
  (await api.call(adminGetSalesPerson, { token: admin.token, params: { personId } })).body;
const marked = async (person: object) => {
  const { id } = await addOne(person);
  expect((await update(id, { doNotContact: true, was: { doNotContact: false } })).status).toBe(200);
  return id;
};
const contactable = async () => (await api.db.query<{ email: string }>(`select email from private.sales_people where not do_not_contact order by email`)).map(({ email }) => email);

describe("one inbox is one person", () => {
  it("however it's written, when adding, pasting and changing an address", async () => {
    await marked({ email: "sam.lee@gmail.com" });
    const pasted = await add({ email: "samlee@gmail.com" }, { email: "Sam.Lee+events@googlemail.com" }, { email: "a@night.test" }, { email: "a+b@night.test" });
    expect([pasted.status, pasted.body.people.length, pasted.body.skipped, pasted.body.stopped]).toEqual([201, 1, 3, 0]);
    const [other] = pasted.body.people;
    const taken = await update(other.id, { email: "s.a.m.lee@gmail.com", was: { email: "a@night.test" } });
    expect([taken.status, taken.body.fieldErrors]).toEqual([409, { email: "Someone with this email is already in sales." }]);
    expect((await update(other.id, { email: "a+c@night.test" })).status).toBe(200);
  });
});

describe("at the same moment", () => {
  const STOP = "stop@night.test";

  it.each([
    ["they're deleted", (id: string) => remove(id)],
    ["their address is changed", (id: string) => update(id, { email: "new@night.test" })],
  ])("adding someone while %s", async (_what, change) => {
    const id = await marked({ email: STOP });
    between = { statement: /insert into private\.sales_people/, run: () => change(id) };
    const one = await add({ email: STOP });
    expect([between, one.status, one.body.fieldErrors]).toEqual([null, 409, { email: "They asked us not to contact them, so they can’t be added." }]);
    expect(await contactable()).toEqual([]);
  });

  it("the rest of a pasted list is still added", async () => {
    const id = await marked({ email: STOP });
    between = { statement: /insert into private\.sales_people/, run: () => remove(id) };
    const { status, body } = await add({ email: STOP }, { email: "fine@night.test" });
    expect([between, status, body.people.length, body.skipped, body.stopped]).toEqual([null, 201, 1, 0, 1]);
    expect(await contactable()).toEqual(["fine@night.test"]);
  });

  it("someone given the address of one being deleted", async () => {
    const id = await marked({ email: STOP });
    const other = await addOne({ email: "other@night.test" });
    between = { statement: /update private\.sales_people\s+set/, run: () => remove(id) };
    const res = await update(other.id, { email: STOP, was: { email: "other@night.test" } });
    expect([between, res.status, res.body.fieldErrors]).toEqual([null, 409, { email: "They asked us not to contact them." }]);
    expect(await contactable()).toEqual(["other@night.test"]);
  });

  it("someone given a stopped address while they're unmarked", async () => {
    await remove(await marked({ email: STOP }));
    const other = await marked({ email: "other@night.test" });
    between = { statement: /update private\.sales_people\s+set/, run: () => update(other, { doNotContact: false, was: { doNotContact: true } }) };
    const res = await update(other, { email: STOP, was: { email: "other@night.test" } });
    expect([between, res.status]).toEqual([null, 409]);
    expect(await contactable()).toEqual(["other@night.test"]);
  });

  it("an offer accepted while the person it's about is deleted", { timeout: 60_000 }, async () => {
    for (let i = 0; i < 25; i++) {
      const email = `offer${i}@night.test`;
      const id = await marked({ email });
      const [{ hash }] = await api.db.query<{ hash: string }>(
        `insert into private.sales_found (address_hash, state, email, org, track) values (private.sales_address_hash($1), 'offered', $1, 'Night', 'host') returning address_hash as hash`,
        [email],
      );
      const [answered, removed] = await Promise.all([
        api.call(adminAnswerSalesFound, { token: admin.token, method: "POST", params: { foundId: hash }, body: { track: "host" } }),
        remove(id),
      ]);
      expect([204, 404, 409]).toContain(answered.status);
      expect(removed.status).toBe(204);
      expect(await contactable()).toEqual([]);
      expect((await add({ email })).status).toBe(409);
    }
  });
});

describe("unmarking someone", () => {
  it("takes a screen that showed the mark", async () => {
    const id = await marked({ email: "stop@night.test" });
    for (const was of [undefined, {}, { notes: "" }, { doNotContact: false }]) {
      const res = await update(id, { notes: "Ring on Monday", doNotContact: false, ...(was && { was }) });
      expect([res.status, res.body.code]).toEqual([409, "person_changed"]);
    }
    expect((await record(id)).person).toMatchObject({ doNotContact: true, notes: "" });
    expect((await update(id, { doNotContact: false, was: { doNotContact: true } })).body.doNotContact).toBe(false);
    // Nothing to unmark: a form that always sends it still saves.
    expect((await update(id, { notes: "Ring on Monday", doNotContact: false })).status).toBe(200);
  });

  it("also when they were marked between the look and the save", async () => {
    const { id } = await addOne({ email: "hi@night.test" });
    between = { statement: /update private\.sales_people\s+set/, run: () => update(id, { doNotContact: true }) };
    const res = await update(id, { notes: "Ring on Monday", doNotContact: false });
    expect([between, res.status, res.body.code]).toEqual([null, 409, "person_changed"]);
    expect((await record(id)).person).toMatchObject({ doNotContact: true, notes: "" });
  });
});

describe("long notes", () => {
  const long = "They run a monthly night. ".repeat(40).trim();

  it("are only replaced by a caller who had all of them", async () => {
    const { id } = await addOne({ email: "hi@night.test", notes: long });
    for (const was of [undefined, {}, { notes: long.slice(0, 500) }]) {
      const res = await update(id, { notes: "Short", ...(was && { was }) });
      expect([res.status, res.body.code]).toEqual([409, "person_changed"]);
    }
    expect((await record(id)).person.notes).toBe(long);
    // Sent back as they are, with something else.
    expect((await update(id, { notes: long, org: "Renamed" })).body.org).toBe("Renamed");
    expect((await update(id, { notes: "Short", was: { notes: long } })).body.notes).toBe("Short");
    expect((await update(id, { notes: "Shorter" })).status).toBe(200);
  });

  it("also when they became long between the look and the save", async () => {
    const { id } = await addOne({ email: "hi@night.test" });
    between = { statement: /update private\.sales_people\s+set/, run: () => update(id, { notes: long }) };
    expect([(await update(id, { notes: "Short" })).body.code, between]).toEqual(["person_changed", null]);
    expect((await record(id)).person.notes).toBe(long);
  });
});

describe("an address that asks us to stop", () => {
  const stop = (email: string) => api.db.query(`select private.stop_sales_address($1)`, [email]);

  it("marks whoever has that inbox, and is remembered only when nobody does", async () => {
    const { id } = await addOne({ email: "sam.lee@gmail.com" });
    await stop("samlee@gmail.com");
    expect((await record(id)).person.doNotContact).toBe(true);
    expect((await record(id)).marks).toMatchObject([{ doNotContact: true, by: null }]);
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
    await stop("nobody@night.test");
    expect((await add({ email: "nobody@night.test" })).status).toBe(409);
  });
});

describe("their history", () => {
  it("says who marked and unmarked them, and when; their own email has no name", async () => {
    const { id } = await addOne({ email: "hi@night.test" });
    expect((await record(id)).marks).toEqual([]);
    await update(id, { doNotContact: true });
    await update(id, { notes: "Rang", doNotContact: true });
    await update(id, { doNotContact: false, was: { doNotContact: true } });
    await api.db.query(`select private.log_sales_mail($1, 'reply', repeat('a', 64), null, 'g1', now())`, [id]);
    await api.db.query(`select private.sort_sales_reply((select id from private.sales_log where person_id = $1), 'stop', 'Asked for no more emails')`, [id]);
    const { marks, moves, person } = await record(id);
    expect(marks.map(({ doNotContact, by }) => [doNotContact, by])).toEqual([[true, "Alex Kim"], [false, "Alex Kim"], [true, null]]);
    for (const { at } of marks) expect(Math.abs(Date.now() - Date.parse(at))).toBeLessThan(60_000);
    // It isn't a move.
    expect(moves.map(({ stage }) => stage)).toEqual(["talking"]);
    expect(person.doNotContact).toBe(true);
  });

  it("keeps a mark after the admin who made it is gone", async () => {
    const { id } = await addOne({ email: "hi@night.test" });
    const sam = await signUpAdmin(api);
    await api.call(adminUpdateSalesPerson, { token: sam.token, method: "PATCH", params: { personId: id }, body: { doNotContact: true } });
    await api.db.query(`delete from auth.users where id = $1`, [sam.userId]);
    expect((await record(id)).marks).toMatchObject([{ doNotContact: true, by: null }]);
  });
});

describe("a phone number", () => {
  const PHONE = "0400 000 000";
  const DO_NOT_CONTACT = "They asked us not to contact them.";

  it("of someone with no email who asked us to stop is remembered as a hash once they're deleted, however it's written", async () => {
    const { id } = await addOne({ name: "Sam" });
    await update(id, { phone: PHONE });
    await update(id, { doNotContact: true });
    await remove(id);
    const kept = await api.db.query(`select * from private.sales_found`);
    expect(kept).toMatchObject([{ state: "done", stopped: true, email: "" }]);
    expect(JSON.stringify(kept)).not.toContain("400000000");
    const other = await addOne({ name: "Someone" });
    for (const phone of [PHONE, "+61 400 000 000", "(04) 0000-0000", "+61 (0)400 000 000", "0011 61 400 000 000", "400 000 000", "0400 000 000 ext. 12", "+61 400 000 000 x3"]) {
      const res = await update(other.id, { phone });
      expect([res.status, res.body.fieldErrors], phone).toEqual([409, { phone: DO_NOT_CONTACT }]);
    }
    for (const phone of ["0400 000 001", "ask at the bar", ""]) expect((await update(other.id, { phone })).status, phone).toBe(200);
    expect((await log(other.id, "call")).status).toBe(201);
  });

  it("is remembered when it's changed or cleared, and not when it's only written another way", async () => {
    const { id } = await addOne({ name: "Sam" });
    await update(id, { phone: PHONE, doNotContact: true });
    await update(id, { phone: "+61400000000" });
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
    await update(id, { phone: "" });
    // Theirs to put right, but not to be rung on.
    expect((await update(id, { phone: PHONE })).status).toBe(200);
    expect((await update(id, { doNotContact: false, was: { doNotContact: true } })).body.fieldErrors).toEqual({ phone: DO_NOT_CONTACT });
  });

  it("is refused for others while the one who asked is still in sales, and not for whoever had it already", async () => {
    const [asked, had, other] = [await addOne({ name: "Sam" }), await addOne({ name: "Kim" }), await addOne({ name: "Lee" })];
    for (const { id } of [asked, had]) expect((await update(id, { phone: PHONE })).status).toBe(200);
    await update(asked.id, { doNotContact: true });
    const refused = await update(other.id, { phone: "+61 400 000 000" });
    expect([refused.status, refused.body.fieldErrors]).toEqual([409, { phone: DO_NOT_CONTACT }]);
    expect((await update(had.id, { phone: "+61 400 000 000", notes: "Rang" })).status).toBe(200);
    // Theirs to have back once they say so.
    expect((await update(asked.id, { doNotContact: false, was: { doNotContact: true } })).status).toBe(200);
    expect((await update(other.id, { phone: PHONE })).status).toBe(200);
  });

  it("is refused in a save that began before they were marked or deleted", async () => {
    for (const [name, during] of [["marked", (id: string) => update(id, { doNotContact: true })], ["deleted", (id: string) => remove(id)]] as const) {
      const asked = await addOne({ name });
      await update(asked.id, { phone: PHONE, doNotContact: name === "deleted" });
      const other = await addOne({ name: "Lee" });
      between = { statement: /update private\.sales_people\s+set/, run: () => during(asked.id) };
      expect([(await update(other.id, { phone: PHONE })).status, between], name).toEqual([409, null]);
    }
  });

  it("of someone with an email isn't: a colleague can have the same one", async () => {
    const { id } = await addOne({ email: "sam@venue.test" });
    await update(id, { phone: PHONE, doNotContact: true });
    await update(id, { phone: "0400 000 001" });
    await update(id, { phone: PHONE });
    await remove(id);
    const kept = await api.db.query(`select address_hash = private.sales_address_hash('sam@venue.test') as theirs, stopped from private.sales_found`);
    expect(kept).toEqual([{ theirs: true, stopped: true }]);
    const colleague = await addOne({ email: "kim@venue.test" });
    expect((await update(colleague.id, { phone: PHONE })).status).toBe(200);
  });

  it("is remembered when an email takes its place, or their email was cleared before they were deleted", async () => {
    const { id } = await addOne({ name: "Sam" });
    await update(id, { phone: PHONE, doNotContact: true });
    await update(id, { phone: "", email: "sam@night.test" });
    const other = await addOne({ name: "Kim", email: "kim@night.test" });
    await update(other.id, { phone: "0400 000 002", doNotContact: true });
    await update(other.id, { email: "" });
    await remove(other.id);
    const { id: third } = await addOne({ name: "Third" });
    for (const phone of [PHONE, "0400 000 002"]) expect((await update(third, { phone })).status, phone).toBe(409);
  });

  it("of someone who never asked isn't", async () => {
    const { id } = await addOne({ name: "Sam" });
    await update(id, { phone: PHONE });
    await remove(id);
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
  });
});

// Two transactions at once need a real server.
describe.runIf(process.env.TEST_DATABASE_URL)("while someone else's save isn't finished", () => {
  /** `first` is held open until `second` is waiting for it. */
  async function overlapping<T>(first: (sql: postgres.TransactionSql) => Promise<unknown>, second: () => Promise<T>): Promise<T> {
    const sql = postgres(serverUrl!, { max: 1, onnotice: () => {} });
    try {
      let answer!: Promise<T>;
      await sql.begin(async (tx) => {
        await first(tx);
        answer = second();
        for (let i = 0; ; i++) {
          const [{ waiting }] = await api.db.query<{ waiting: number }>(
            `select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          if (waiting > 0) break;
          if (i > 200) throw new Error("It didn't wait");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      });
      return await answer;
    } finally {
      await sql.end();
    }
  }

  it("a number is refused once the one who has it is marked", async () => {
    const [asked, other] = [await addOne({ name: "Sam" }), await addOne({ name: "Lee" })];
    await update(asked.id, { phone: "0400 000 000" });
    const res = await overlapping((tx) => tx`update private.sales_people set do_not_contact = true where id = ${asked.id}`, () => update(other.id, { phone: "+61 400 000 000" }));
    expect([res.status, res.body.fieldErrors]).toEqual([409, { phone: "They asked us not to contact them." }]);
  });

  it("an address that asks us to stop marks whoever is just being added with it", async () => {
    await overlapping(
      (tx) => tx`insert into private.sales_people (track, email) values ('host', 'hi@night.test')`,
      () => api.db.query(`select private.stop_sales_address('hi@night.test')`),
    );
    expect(await api.db.query(`select do_not_contact from private.sales_people`)).toEqual([{ do_not_contact: true }]);
  });

  it("and refuses whoever is just about to be", async () => {
    const res = await overlapping((tx) => tx`select private.stop_sales_address('hi@night.test')`, () => add({ email: "hi@night.test" }));
    expect(res.status).toBe(409);
    expect(await contactable()).toEqual([]);
  });
});
