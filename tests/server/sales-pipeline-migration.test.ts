import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/server/db";
import { adminAddSalesPeople, adminGetSales, adminLogSales, adminSetSalesTargets, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm, adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * 20261229000500_sales_pipeline.sql on a tracker already in use: every person
 * and entry stays as it was, and the code that was live before it, whose own
 * statements are copied here, carries on working.
 */

/** And what needs it, which goes on after it. */
const MIGRATION = ["20261229000500_sales_pipeline.sql", "20261230000200_sales_event_cycle.sql", "20261231000060_sales_named_emails.sql", "20270106000000_sales_people_history.sql"];
const NEW_COLUMNS = {
  step: "", close_reason: "", close_note: "", ask_again_on: null, phone: "", moved_by: null, source: "", event_type: null, event_month: "",
  expected_tickets: null, ticket_price_cents: null, value_cents: null, deadline: null, organiser_id: null,
  reopened_from: null, event_on: null, event_name: "", event_link: "", email_label: "",
};

let db: Db;
let alex: { userId: string; token: string };
let sam: { userId: string };
let before: { people: Record<string, unknown>[]; log: unknown[]; targets: unknown[]; found: unknown[] };
let after: typeof before;
/** What the new code answers without the migration: [status, error] each. */
let early: [number, string | undefined][];
const ids: Record<string, string> = {};

const snapshot = async (): Promise<typeof before> => ({
  people: await db.query(`select * from private.sales_people order by id`),
  log: await db.query(`select * from private.sales_log order by id`),
  targets: await db.query(`select * from private.sales_targets order by track`),
  found: await db.query(`select * from private.sales_found order by address_hash`),
});
const person = async (name: string) => (await db.query<Record<string, unknown>>(`select * from private.sales_people where id = $1`, [ids[name]]))[0];
const moves = (name: string) =>
  db.query(`select from_stage, from_step, stage, step, moved_by from private.sales_moves where person_id = $1 order by moved_at, id`, [ids[name]]);
const mail = async (name: string, kind: string, key: string, at: Date) =>
  (
    await db.query<{ added: boolean }>(`select private.log_sales_mail($1, $2, $3, null, $4, $5) as added`, [ids[name], kind, key.repeat(64), `g${key}`, at.toISOString()])
  )[0].added;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
/** A Melbourne day, from today. */
const melbourne = async (days: number) =>
  (await db.query<{ day: string }>(`select to_char((now() at time zone 'Australia/Melbourne')::date + $1::int, 'YYYY-MM-DD') as day`, [days]))[0].day;

/** As the code live before the migration added someone. */
async function oldAdd(name: string, email: string, track: string, by: string | null) {
  const [row] = await db.query<{ id: string }>(
    `insert into private.sales_people (name, org, email, link, track, email_source, notes, created_by)
     select coalesce(p.name, ''), coalesce(p.org, ''), coalesce(p.email, ''), coalesce(p.link, ''), p.track,
            coalesce(p."emailSource", ''), coalesce(p.notes, ''), $2
       from jsonb_to_recordset($1::text::jsonb) as p(name text, org text, email text, link text, track text, "emailSource" text, notes text)
     on conflict (email) where email <> '' do nothing
     returning id`,
    [JSON.stringify([{ name, email, track, notes: "Met at a market", emailSource: "Their website" }]), by],
  );
  ids[name] = row.id;
}
/** As it changed someone. */
const oldUpdate = (name: string, column: string, value: unknown) =>
  db.query(`update private.sales_people set ${column} = $2, updated_at = now() where id = $1`, [ids[name], value]);
/** As it logged something. */
const oldLog = (name: string, kind: string, by: string) =>
  db.query(
    `with moved as (
       update private.sales_people
          set stage = case
                when $2 in ('reply', 'meeting') and stage in ('todo', 'contacted') then 'talking'
                when $2 in ('email', 'call', 'message') and stage = 'todo' then 'contacted'
                else stage end,
              next_date = case when $2 = 'note' then next_date end,
              next_step = case when $2 = 'note' then next_step else '' end,
              updated_at = now()
        where id = $1
       returning id
     )
     insert into private.sales_log (person_id, kind, note, created_by)
     select id, $2, $3, $4 from moved`,
    [ids[name], kind, "", by],
  );

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const testDb = await createTestDb({ without: MIGRATION });
  db = testDb.db;
  const api = new TestApi(db);
  alex = await signUpAdmin(api);
  sam = await signUpAdmin(api);
  await oldAdd("todo", "todo@old.test", "host", alex.userId);
  await oldAdd("contacted", "contacted@old.test", "sponsor", sam.userId);
  await oldLog("contacted", "email", alex.userId);
  await oldAdd("talking", "talking@old.test", "funding", alex.userId);
  await oldLog("talking", "reply", alex.userId);
  await oldUpdate("talking", "next_date", "2027-02-01");
  await oldUpdate("talking", "next_step", "Send the deck");
  await oldAdd("closed", "closed@old.test", "host", alex.userId);
  await oldUpdate("closed", "stage", "closed");
  await oldAdd("won", "won@old.test", "host", null);
  await oldUpdate("won", "stage", "won");
  await oldAdd("stop", "stop@old.test", "host", sam.userId);
  await oldUpdate("stop", "do_not_contact", true);
  await db.query(`update private.sales_people set updated_at = created_at - interval '3 days'`);
  await db.query(`insert into private.sales_found (address_hash, state, email, track) values (repeat('b', 64), 'offered', 'found@old.test', 'sponsor')`);
  const as = { token: alex.token };
  const params = { personId: ids.todo };
  const calls = [
    await api.call(adminGetSalesCrm, as),
    await api.call(adminGetSales, as),
    await api.call(adminGetSalesPerson, { ...as, params }),
    await api.call(adminAddSalesPeople, { ...as, method: "POST", body: { people: [{ track: "host", org: "Too early" }] } }),
    await api.call(adminUpdateSalesPerson, { ...as, method: "PATCH", params, body: { notes: "Too early" } }),
    await api.call(adminLogSales, { ...as, method: "POST", params, body: { kind: "email" } }),
    await api.call(adminSetSalesTargets, { ...as, method: "PATCH", body: { venue: 3 } }),
  ];
  early = calls.map(({ status, body }) => [status, body.error]);
  before = await snapshot();
  await testDb.applyMissing();
  after = await snapshot();
}, 120_000);

afterAll(() => {
  vi.restoreAllMocks();
});

describe("the new code without it", () => {
  it("says the database has to be updated first, and saves nothing", () => {
    expect(early).toEqual(early.map(() => [503, "Sales can’t be used until the database is updated."]));
    expect(before.people).toHaveLength(6);
    expect(before.log).toHaveLength(2);
    expect(before.targets).toHaveLength(3);
  });
});

describe("what was there", () => {
  it("keeps every person's values, updated_at included, and makes them whoever's added them", () => {
    expect(before.people).toHaveLength(6);
    expect(after.people).toEqual(before.people.map((row) => ({ ...row, ...NEW_COLUMNS, owner_id: row.created_by })));
  });

  it("keeps the log, targets and what Gmail found, adds no target, and makes up no moves", async () => {
    expect(before.log).toHaveLength(2);
    expect({ log: after.log, targets: after.targets, found: after.found }).toEqual({ log: before.log, targets: before.targets, found: before.found });
    expect(await db.query(`select 1 from private.sales_moves`)).toEqual([]);
  });
});

describe("the code that was live before it", () => {
  it("adds, changes, closes and logs as it did, and its moves are recorded without a name", async () => {
    await oldAdd("new", "new@old.test", "host", sam.userId);
    expect(await person("new")).toMatchObject({ stage: "todo", owner_id: sam.userId });
    await oldLog("new", "email", sam.userId);
    await oldUpdate("new", "stage", "closed");
    expect(await person("new")).toMatchObject({ stage: "closed", close_reason: "", ask_again_on: null });
    expect(await moves("new")).toEqual([
      { from_stage: "todo", from_step: "", stage: "contacted", step: "", moved_by: null },
      { from_stage: "contacted", from_step: "", stage: "closed", step: "", moved_by: null },
    ]);
    await db.query(
      `insert into private.sales_targets (track, per_day) values ('host', $1), ('sponsor', $2), ('funding', $3)
       on conflict (track) do update set per_day = excluded.per_day`,
      [5, 4, 3],
    );
    expect(await db.query(`select track from private.sales_targets order by track`)).toEqual([{ track: "funding" }, { track: "host" }, { track: "sponsor" }]);
  });

  it("clears a step and closing details it doesn't know about rather than failing", async () => {
    await db.query(`update private.sales_people set stage = 'talking', step = 'listed' where id = $1`, [ids.todo]);
    await oldUpdate("todo", "track", "sponsor");
    expect(await person("todo")).toMatchObject({ track: "sponsor", stage: "talking", step: "" });
    await db.query(`update private.sales_people set step = 'proposal' where id = $1`, [ids.todo]);
    await oldUpdate("todo", "stage", "contacted");
    expect(await person("todo")).toMatchObject({ stage: "contacted", step: "" });
    await db.query(`update private.sales_people set stage = 'closed', close_reason = 'not_now', ask_again_on = '2027-03-01' where id = $1`, [ids.todo]);
    await oldUpdate("todo", "stage", "talking");
    expect(await person("todo")).toMatchObject({ stage: "talking", close_reason: "", ask_again_on: null });
  });
});

describe("the database's own rules", () => {
  it("refuses a closing that doesn't add up", async () => {
    for (const bad of [`close_reason = 'not_now'`, `close_reason = 'other'`, `close_reason = 'because'`]) {
      await expect(db.query(`update private.sales_people set stage = 'closed', ${bad} where id = $1`, [ids.contacted]), bad).rejects.toThrow(/check/);
    }
  });

  it("credits a move to who made it once, and an unowned person to who first contacts them", async () => {
    await oldAdd("nobody", "nobody@old.test", "venue", null);
    expect(await person("nobody")).toMatchObject({ track: "venue", owner_id: null });
    await db.query(`update private.sales_people set stage = 'contacted', moved_by = $2 where id = $1`, [ids.nobody, alex.userId]);
    expect(await person("nobody")).toMatchObject({ owner_id: alex.userId, moved_by: null });
    await db.query(`update private.sales_people set step = 'visit', stage = 'talking' where id = $1`, [ids.nobody]);
    expect(await moves("nobody")).toMatchObject([{ stage: "contacted", moved_by: alex.userId }, { stage: "talking", step: "visit", moved_by: null }]);
    // Won before the migration, with nobody's name on them: moving on doesn't make them anyone's.
    await db.query(`update private.sales_people set stage = 'talking', moved_by = $2 where id = $1`, [ids.won, alex.userId]);
    expect((await person("won")).owner_id).toBeNull();
  });

  it("deleting a person takes their moves; deleting an admin keeps them", async () => {
    await db.query(`delete from private.sales_people where id = $1`, [ids.new]);
    expect(await moves("new")).toEqual([]);
    const api = new TestApi(db);
    const leaving = await signUpAdmin(api);
    await oldAdd("theirs", "theirs@old.test", "host", leaving.userId);
    await db.query(`update private.sales_people set stage = 'contacted', moved_by = $2 where id = $1`, [ids.theirs, leaving.userId]);
    await db.query(`delete from auth.users where id = $1`, [leaving.userId]);
    expect(await person("theirs")).toMatchObject({ stage: "contacted", owner_id: null, created_by: null });
    expect(await moves("theirs")).toMatchObject([{ stage: "contacted", moved_by: null }]);
  });
});

describe("Gmail's functions", () => {
  const close = async (name: string, askAgainInDays: number) => {
    await oldAdd(name, `${name}@old.test`, "host", alex.userId);
    await db.query(
      `update private.sales_people set stage = 'closed', close_reason = 'not_now', ask_again_on = $2::text::date, updated_at = now() - interval '10 days' where id = $1`,
      [ids[name], await melbourne(askAgainInDays)],
    );
  };

  it("move people as they did, dated when the email was, once each", async () => {
    await oldAdd("mailed", "mailed@old.test", "host", alex.userId);
    const [sent, answered] = [daysAgo(5), daysAgo(4)];
    expect(await mail("mailed", "email", "1", sent)).toBe(true);
    expect(await mail("mailed", "email", "1", sent)).toBe(false);
    expect(await mail("mailed", "reply", "2", answered)).toBe(true);
    expect((await person("mailed")).stage).toBe("talking");
    const rows = await db.query<{ stage: string; moved_by: string | null; moved_at: Date }>(
      `select stage, moved_by, moved_at from private.sales_moves where person_id = $1 order by moved_at`,
      [ids.mailed],
    );
    expect(rows.map((row) => [row.stage, row.moved_by, new Date(row.moved_at).toISOString()])).toEqual([
      ["contacted", null, sent.toISOString()],
      ["talking", null, answered.toISOString()],
    ]);
  });

  it("our email to a not-now person before their day leaves them closed; on the day it opens them", async () => {
    await close("waiting", 1);
    expect(await mail("waiting", "email", "3", new Date())).toBe(true);
    expect(await person("waiting")).toMatchObject({ stage: "closed", close_reason: "not_now" });
    await close("ready", 0);
    expect(await mail("ready", "email", "4", new Date())).toBe(true);
    expect(await person("ready")).toMatchObject({ stage: "contacted", close_reason: "", ask_again_on: null });
    // Any other reason has no day, so only a reply opens them.
    expect(await mail("closed", "email", "5", new Date())).toBe(true);
    expect((await person("closed")).stage).toBe("closed");
    expect(await mail("waiting", "reply", "6", new Date(Date.now() + 1000))).toBe(true);
    expect(await person("waiting")).toMatchObject({ stage: "talking", close_reason: "", ask_again_on: null });
  });

  it("an out-of-office reply moves someone back to Contacted, but not from a later step", async () => {
    for (const [name, step, key] of [["away", "", "7"], ["proposed", "proposal", "8"]]) {
      await oldAdd(name, `${name}@old.test`, "sponsor", alex.userId);
      await mail(name, "reply", key, new Date());
      await db.query(`update private.sales_people set step = $2 where id = $1`, [ids[name], step]);
      await db.query(`select private.sort_sales_reply((select id from private.sales_log where person_id = $1), 'automatic', 'Away')`, [ids[name]]);
    }
    expect((await person("away")).stage).toBe("contacted");
    expect(await person("proposed")).toMatchObject({ stage: "talking", step: "proposal" });
  });
});

describe("two people who share an inbox", () => {
  it("stop it before it changes anything, with how to find them; it runs once one is gone", async () => {
    const testDb = await createTestDb({ without: MIGRATION });
    const add = (email: string) => testDb.db.query(`insert into private.sales_people (track, email) values ('host', $1)`, [email]);
    for (const email of ["sam.lee@gmail.com", "samlee+events@gmail.com", "sam.lee@night.test"]) await add(email);
    const error = await testDb.applyMissing().then(() => "", (err: Error) => err.message);
    expect(error).toMatch(/^Nothing was changed\. Some people in sales share one inbox/);
    expect(error).not.toContain("gmail.com");
    expect(await testDb.db.query(`select 1 from information_schema.columns where table_name = 'sales_people' and column_name = 'step'`)).toEqual([]);
    const find = error.slice(error.indexOf("select "));
    expect(await testDb.db.query(find)).toEqual([{ inbox: "samlee@gmail.com", emails: ["sam.lee@gmail.com", "samlee+events@gmail.com"] }]);
    await testDb.db.query(`delete from private.sales_people where email = 'samlee+events@gmail.com'`);
    await testDb.applyMissing();
    await expect(add("s.amlee@googlemail.com")).rejects.toThrow(/sales_people_inbox_key/);
  }, 120_000);
});

describe("someone in sales whose address asked us to stop", () => {
  it("is marked, with it in their history, and nobody else is", async () => {
    const testDb = await createTestDb({ without: MIGRATION });
    await testDb.db.query(`insert into private.sales_people (track, email, do_not_contact, updated_at) values
      ('host', 'sam.lee@gmail.com', false, now() - interval '3 days'), ('host', 'fine@night.test', false, now() - interval '3 days'), ('host', 'marked@night.test', true, now() - interval '3 days')`);
    for (const email of ["samlee@gmail.com", "marked@night.test"]) await testDb.db.query(`select private.keep_sales_address($1, true)`, [email]);
    await testDb.db.query(`select private.keep_sales_address('fine@night.test', false)`);
    await testDb.applyMissing();
    expect(await testDb.db.query(`select email, do_not_contact, updated_at < now() - interval '2 days' as untouched from private.sales_people order by email`)).toEqual([
      { email: "fine@night.test", do_not_contact: false, untouched: true },
      { email: "marked@night.test", do_not_contact: true, untouched: true },
      { email: "sam.lee@gmail.com", do_not_contact: true, untouched: true },
    ]);
    expect(await testDb.db.query(`select p.email, m.do_not_contact, m.marked_by from private.sales_marks m join private.sales_people p on p.id = m.person_id`)).toEqual([
      { email: "sam.lee@gmail.com", do_not_contact: true, marked_by: null },
    ]);
  }, 120_000);
});
