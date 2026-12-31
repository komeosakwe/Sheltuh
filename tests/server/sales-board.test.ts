import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, eventCycle, salesDay, type SalesCard, type SalesCrm, type SalesRecord } from "@/lib/sales";
import { adminAddSalesPeople, adminDeleteSalesLog, adminGetSales, adminLogSales, adminSetSalesTargets, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm, adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { putMyProfile } from "@/lib/server/handlers/profiles";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The sales pipeline's API (docs/architecture.md, "Sales tracker"): the board, one person's record, moving, closing and who did what. */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string; email: string };
const NOBODY = "00000000-0000-4000-8000-000000000000";
const TODAY = salesDay(Date.now());

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});
beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await api.signUp({ admin: true, email: "alex.kim@sheltuh.test" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Body = Record<string, unknown>;
const crm = async (): Promise<SalesCrm> => (await api.call(adminGetSalesCrm, { token: admin.token })).body;
const record = async (personId: string): Promise<SalesRecord> => (await api.call(adminGetSalesPerson, { token: admin.token, params: { personId } })).body;
const addOne = async (extra: Body = {}, token = admin.token): Promise<SalesCard> =>
  (await api.call(adminAddSalesPeople, { token, method: "POST", body: { people: [{ track: "host", org: "Night Market", email: "hi@night.test", ...extra }] } })).body.people[0];
const update = (personId: string, body: Body, token = admin.token) => api.call(adminUpdateSalesPerson, { token, method: "PATCH", params: { personId }, body });
const log = (personId: string, kind: string, note = "", token = admin.token) =>
  api.call(adminLogSales, { token, method: "POST", params: { personId }, body: { kind, note } });
const updatedAt = async (personId: string) =>
  new Date((await api.db.query<{ updated_at: Date }>(`select updated_at from private.sales_people where id = $1`, [personId]))[0].updated_at).getTime();
/** As lib/server/sales-sync.ts logs an email it read. */
let mails = 0;
const gmail = (personId: string, kind: "email" | "reply", at = new Date()) =>
  api.db.query(`select private.log_sales_mail($1, $2, $3, null, $4, $5)`, [personId, kind, (++mails).toString(16).padStart(64, "0"), `g${mails}`, at.toISOString()]);

describe("who can use it", () => {
  it("is admins only, and never cached", async () => {
    const person = await addOne();
    const member = await api.signUp();
    for (const [handler, params] of [[adminGetSalesCrm, {}], [adminGetSalesPerson, { personId: person.id }]] as const) {
      const call = (token?: string) => api.call(handler as typeof adminGetSalesPerson, { token, params: params as { personId: string } });
      expect((await call()).status).toBe(401);
      expect((await call(member.token)).status).toBe(403);
      const ok = await call(admin.token);
      expect([ok.status, ok.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    }
    for (const personId of [NOBODY, "nope"]) expect((await api.call(adminGetSalesPerson, { token: admin.token, params: { personId } })).status).toBe(404);
  });

  it("names the admins who can sign in, never their addresses", async () => {
    const sam = await api.signUp({ admin: true, email: "xyz@sheltuh.test" });
    await api.call(putMyProfile, { token: sam.token, method: "PUT", body: { displayName: "Sam", adultConfirmed: true } });
    const gone = await signUpAdmin(api);
    await api.db.query(`update auth.users set banned_until = now() + interval '1 day' where id = $1`, [gone.userId]);
    await api.signUp();
    const board = await crm();
    expect(board).toMatchObject({ me: admin.userId, admins: [{ id: admin.userId, name: "Alex Kim" }, { id: sam.userId, name: "Sam" }] });
    expect(JSON.stringify(board)).not.toContain("sheltuh.test");
    const person = await addOne();
    for (const ownerId of [gone.userId, NOBODY, "me"]) expect((await update(person.id, { ownerId })).body.fieldErrors).toEqual({ ownerId: "Choose someone on the sales team." });
    expect((await update(person.id, { ownerId: sam.userId })).body.ownerId).toBe(sam.userId);
    expect((await update(person.id, { ownerId: null })).body.ownerId).toBeNull();
  });
});

describe("a card", () => {
  it("starts empty, belonging to whoever added them", async () => {
    const card = await addOne({ track: "venue", source: "met" });
    expect(card).toMatchObject({
      track: "venue", stage: "todo", step: "", source: "met", ownerId: admin.userId, closeReason: "", askAgainOn: null, eventType: "", eventMonth: "", valueCents: null, account: null,
      activity: { tries: 0, emails: 0, contactedAt: null, lastTryAt: null, replied: false, latest: null, reached: "todo", stageAt: null },
    });
    expect((await crm()).people).toEqual([card]);
    expect((await record(card.id)).person).toEqual(card);
    expect(card).not.toHaveProperty("moved_by");
  });

  it("answers in the order people were added", async () => {
    const people = Array.from({ length: 12 }, (_, i) => ({ track: "host", org: `Place ${i}` }));
    const res = await api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people } });
    expect(res.body.people.map((p: SalesCard) => p.org)).toEqual(people.map((p) => p.org));
  });

  it("sums up what's been done, without removed entries", async () => {
    const { id } = await addOne();
    await log(id, "note", "Open Fridays");
    await log(id, "email");
    await log(id, "call");
    const { entry, person } = (await log(id, "reply", "Asked about fees")).body;
    expect(entry).toMatchObject({ kind: "reply", by: "Alex Kim" });
    expect(person.activity).toMatchObject({ tries: 2, emails: 1, replied: true, latest: { kind: "reply", note: "Asked about fees", at: entry.createdAt }, reached: "talking" });
    await api.call(adminDeleteSalesLog, { token: admin.token, method: "DELETE", params: { entryId: entry.id } });
    expect((await record(id)).person.activity).toMatchObject({ tries: 2, replied: false, latest: { kind: "call" }, reached: "talking" });
    expect((await crm()).emails).toEqual({ week: 1, replies: 0 });
  });

  it("counts one email to several people once in the week, and for each of them", async () => {
    const people = [await addOne(), await addOne({ org: "Paper Club", email: "hi@paper.test" })];
    for (const { id } of people) {
      await api.db.query(`select private.log_sales_mail($1, 'email', $2, null, 'shared', now())`, [id, "a".repeat(64)]);
    }
    const board = await crm();
    expect(board.emails.week).toBe(1);
    expect(board.people.map((person) => person.activity.emails)).toEqual([1, 1]);
  });

  it("counts being moved past To contact as being contacted, unless something was logged by that day", async () => {
    const { id } = await addOne();
    const moved = (await update(id, { stage: "contacted" })).body as SalesCard;
    expect(moved.activity).toMatchObject({ tries: 1, emails: 0, latest: null, reached: "contacted" });
    expect(moved.activity.contactedAt).toBe(moved.activity.stageAt);
    expect((await log(id, "email")).body.person.activity).toMatchObject({ tries: 1, emails: 1 });
    // A mistake, put back: nobody's been contacted.
    const oops = await addOne({ email: "oops@night.test" });
    await update(oops.id, { stage: "talking" });
    expect((await update(oops.id, { stage: "todo" })).body.activity).toMatchObject({ tries: 0, contactedAt: null });
    // They wrote first: hearing from someone isn't contacting them.
    const inbound = await addOne({ email: "inbound@night.test" });
    expect((await log(inbound.id, "reply")).body.person).toMatchObject({ stage: "talking", activity: { tries: 0, contactedAt: null, replied: true } });
    // Logged on a later day than the move: both count.
    const later = await addOne({ email: "later@night.test" });
    await update(later.id, { stage: "contacted" });
    await api.db.query(`update private.sales_moves set moved_at = now() - interval '3 days' where person_id = $1`, [later.id]);
    expect((await log(later.id, "email")).body.person.activity.tries).toBe(2);
  });

  it("a move Gmail made isn't contact once its email is removed; one made by hand is, also after that admin is gone", async () => {
    const { id } = await addOne();
    await gmail(id, "email");
    expect((await record(id)).person).toMatchObject({ stage: "contacted", activity: { tries: 1, reached: "contacted" } });
    const [entry] = (await record(id)).log;
    await api.call(adminDeleteSalesLog, { token: admin.token, method: "DELETE", params: { entryId: entry.id } });
    // Their stage stays, as for any entry removed.
    const { person } = await record(id);
    expect(person).toMatchObject({ stage: "contacted", activity: { tries: 0, contactedAt: null, lastTryAt: null } });
    await update(id, { stage: "todo" });
    expect((await record(id)).person.activity.reached).toBe("todo");

    const sam = await signUpAdmin(api);
    const other = await addOne({ email: "other@night.test" });
    await update(other.id, { stage: "contacted" }, sam.token);
    await api.db.query(`delete from auth.users where id = $1`, [sam.userId]);
    expect((await record(other.id)).person.activity).toMatchObject({ tries: 1, reached: "contacted" });
  });

  it("the week starts on Monday at midnight in Melbourne", async () => {
    const { id } = await addOne();
    const [{ monday }] = await api.db.query<{ monday: Date }>(
      `select date_trunc('week', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne' as monday`,
    );
    const start = new Date(monday).getTime();
    const local = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    expect(local.format(start)).toMatch(/Mon.*00:00/);
    expect(start).toBeLessThanOrEqual(Date.now());
    const entry = (kind: string, at: number) =>
      api.db.query(`insert into private.sales_log (person_id, kind, created_by, created_at) values ($1, $2, $3, $4)`, [id, kind, admin.userId, new Date(at).toISOString()]);
    for (const kind of ["email", "reply"]) await entry(kind, start - 1000);
    expect((await crm()).emails).toEqual({ week: 0, replies: 0 });
    for (const kind of ["email", "reply"]) await entry(kind, start);
    expect((await crm()).emails).toEqual({ week: 1, replies: 1 });
  });

  it("remembers the furthest column, but not one Gmail's reply took back", async () => {
    const { id } = await addOne();
    await update(id, { stage: "talking", step: "listed" });
    expect((await update(id, { stage: "contacted" })).body.activity.reached).toBe("listed");
    expect((await update(id, { stage: "closed", closeReason: "price" })).body.activity.reached).toBe("listed");
    // Another track has its own columns.
    expect((await update(id, { track: "sponsor", stage: "contacted" })).body.activity.reached).toBe("contacted");

    const away = await addOne({ email: "away@night.test" });
    await gmail(away.id, "email", new Date(Date.now() - 60_000));
    await gmail(away.id, "reply");
    expect((await record(away.id)).person).toMatchObject({ stage: "talking", activity: { reached: "talking" } });
    await api.db.query(`select private.sort_sales_reply((select id from private.sales_log where person_id = $1 and kind = 'reply'), 'automatic', 'Away')`, [away.id]);
    expect((await record(away.id)).person).toMatchObject({ stage: "contacted", activity: { reached: "contacted", replied: false } });
  });
});

describe("an owner who isn't an admin any more", () => {
  it("stays the owner through other changes, isn't one to choose, and can't be chosen again", async () => {
    const sam = await signUpAdmin(api);
    const { id } = await addOne({}, sam.token);
    await api.db.query(`update auth.users set raw_app_meta_data = '{}' where id = $1`, [sam.userId]);
    expect((await crm()).admins.map((a) => a.id)).toEqual([admin.userId]);
    const same = await update(id, { notes: "Rang", ownerId: sam.userId, was: { notes: "", ownerId: sam.userId } });
    expect([same.status, same.body.ownerId, same.body.notes]).toEqual([200, sam.userId, "Rang"]);
    expect((await update(id, { stage: "contacted" })).body.ownerId).toBe(sam.userId);
    expect((await update(id, { ownerId: admin.userId })).body.ownerId).toBe(admin.userId);
    expect((await update(id, { ownerId: sam.userId })).body.fieldErrors).toEqual({ ownerId: "Choose someone on the sales team." });
  });
});

describe("moving", () => {
  it("records who made each move, and nobody for Gmail's", async () => {
    const sam = await api.signUp({ admin: true, email: "sam@sheltuh.test" });
    const { id } = await addOne();
    await update(id, { stage: "contacted" });
    await update(id, { notes: "Not a move" }, sam.token);
    await gmail(id, "reply");
    await update(id, { stage: "talking", step: "agreed" }, sam.token);
    await log(id, "meeting", "", sam.token);
    await update(id, { stage: "closed", closeReason: "other", closeNote: "Moved to Perth" });
    const { moves, log: entries } = await record(id);
    expect(moves.map(({ stage, step, closeReason, closeNote, by }) => [stage, step, closeReason, closeNote, by])).toEqual([
      ["contacted", "", "", "", "Alex Kim"],
      ["talking", "", "", "", null],
      ["talking", "agreed", "", "", "Sam"],
      ["closed", "", "other", "Moved to Perth", "Alex Kim"],
    ]);
    expect(entries.map(({ kind, by }) => [kind, by])).toEqual([["reply", null], ["meeting", "Sam"]]);
    expect(Object.keys(moves[0]).sort()).toEqual(["at", "by", "closeNote", "closeReason", "id", "stage", "step", "track"]);
  });

  it("only to a step the track has", async () => {
    const { id } = await addOne({ track: "venue" });
    expect((await update(id, { stage: "talking", step: "listed" })).body.fieldErrors).toEqual({ step: "Choose a stage." });
    expect((await update(id, { step: "visit" })).status).toBe(400);
    expect((await update(id, { stage: "talking", step: "visit" })).body).toMatchObject({ stage: "talking", step: "visit" });
    // Another track without that step: Talking.
    expect((await update(id, { track: "host" })).body).toMatchObject({ track: "host", stage: "talking", step: "" });
  });

  it("makes nobody's person whoever first contacts them", async () => {
    const sam = await signUpAdmin(api);
    const { id } = await addOne();
    await update(id, { ownerId: null });
    expect((await update(id, { notes: "Hello" }, sam.token)).body.ownerId).toBeNull();
    expect((await log(id, "call", "", sam.token)).body.person.ownerId).toBe(sam.userId);
  });
});

describe("closing", () => {
  it("needs a reason, a later day for not now and a note for other, and clears the reminder", async () => {
    const { id } = await addOne();
    await update(id, { nextDate: "2027-02-01", nextStep: "Call" });
    const errors = async (body: Body) => (await update(id, body)).body.fieldErrors;
    expect(await errors({ stage: "closed" })).toEqual({ closeReason: "Choose a reason." });
    expect(await errors({ stage: "closed", closeReason: "because" })).toEqual({ closeReason: "Choose a reason." });
    expect(await errors({ stage: "closed", closeReason: "not_now" })).toEqual({ askAgainOn: "Choose a date after today." });
    expect(await errors({ stage: "closed", closeReason: "not_now", askAgainOn: TODAY })).toEqual({ askAgainOn: "Choose a date after today." });
    expect(await errors({ stage: "closed", closeReason: "other", closeNote: " " })).toEqual({ closeNote: "Say what happened." });
    expect(await errors({ closeReason: "price" })).toEqual({ stage: "Only someone closed has a reason." });
    expect((await record(id)).person).toMatchObject({ stage: "todo", nextDate: "2027-02-01" });

    const askAgainOn = addDays(TODAY, 1);
    expect((await update(id, { stage: "closed", closeReason: "not_now", askAgainOn })).body).toMatchObject({
      stage: "closed", closeReason: "not_now", askAgainOn, nextDate: null, nextStep: "",
    });
    // Its details can change, and the ones that don't go with it are dropped.
    expect((await update(id, { notes: "Busy until spring" })).body).toMatchObject({ closeReason: "not_now", askAgainOn });
    expect((await update(id, { askAgainOn: null })).body.fieldErrors).toEqual({ askAgainOn: "Choose a date after today." });
    expect((await update(id, { closeReason: "price" })).body).toMatchObject({ closeReason: "price", askAgainOn: null });
    expect((await update(id, { stage: "contacted" })).body).toMatchObject({ stage: "contacted", closeReason: "", askAgainOn: null });
  });

  it("someone closed before reasons can still be changed", async () => {
    const { id } = await addOne();
    await api.db.query(`update private.sales_people set stage = 'closed' where id = $1`, [id]);
    expect((await update(id, { notes: "From before", stage: "closed", closeReason: "", askAgainOn: null })).body).toMatchObject({ notes: "From before", closeReason: "" });
  });

  it("a reply or a meeting opens them again; our own email only from the day they said", async () => {
    const { id } = await addOne();
    const notNow = () => update(id, { stage: "closed", closeReason: "not_now", askAgainOn: addDays(TODAY, 30) });
    for (const kind of ["reply", "meeting"]) {
      await notNow();
      expect((await log(id, kind)).body.person).toMatchObject({ stage: "talking", closeReason: "", askAgainOn: null });
    }
    await notNow();
    for (const kind of ["email", "call", "message", "note"]) {
      expect((await log(id, kind, "Thanks")).body.person).toMatchObject({ stage: "closed", closeReason: "not_now", askAgainOn: addDays(TODAY, 30) });
    }
    await api.db.query(`update private.sales_people set ask_again_on = $2::text::date where id = $1`, [id, TODAY]);
    expect((await log(id, "message")).body.person).toMatchObject({ stage: "contacted", closeReason: "", askAgainOn: null });
    await update(id, { stage: "closed", closeReason: "price" });
    expect((await log(id, "email")).body.person.stage).toBe("closed");
  });

  it("a reply logged by hand opens them even when Gmail read an earlier one", async () => {
    const { id } = await addOne();
    await gmail(id, "reply");
    await update(id, { stage: "closed", closeReason: "no_fit" });
    expect((await log(id, "reply", "Changed their mind")).body).toMatchObject({ entry: { by: "Alex Kim" }, person: { stage: "talking" } });
    expect((await record(id)).log).toHaveLength(2);
  });
});

describe("two people at once", () => {
  it("saves nothing when a field being changed isn't what was on screen", async () => {
    const sam = await signUpAdmin(api);
    const { id } = await addOne();
    await update(id, { stage: "contacted", notes: "From Sam" }, sam.token);
    const res = await update(id, { stage: "talking", link: "night.test", was: { stage: "todo", link: "" } });
    expect([res.status, res.body.code]).toEqual([409, "person_changed"]);
    expect((await record(id)).person).toMatchObject({ stage: "contacted", link: "" });
    // Another field having changed is no conflict.
    expect((await update(id, { link: "night.test", was: { link: "" } })).body).toMatchObject({ link: "night.test", notes: "From Sam" });
    // The same save again, its answer lost the first time.
    expect((await update(id, { link: "night.test", was: { link: "" } })).status).toBe(200);
  });

  it("checks every kind of field in the same statement as it saves", async () => {
    const { id } = await addOne();
    const values = {
      nextDate: "2027-02-01", expectedTickets: 120, ticketPriceCents: 0, valueCents: 5, deadline: "2027-03-01", eventMonth: "2027-03", eventType: "live-music",
      phone: "03 9000 0000", source: "cold", doNotContact: true, ownerId: null, notes: " kept\nas is",
    };
    const empty = (await record(id)).person;
    const was = Object.fromEntries(Object.keys(values).map((field) => [field, empty[field as keyof SalesCard]]));
    const saved = await update(id, { ...values, was });
    expect(saved.body).toMatchObject({ ...values, notes: "kept\nas is" });
    expect((await update(id, { ...was, was: Object.fromEntries(Object.keys(values).map((field) => [field, saved.body[field]])) })).body).toMatchObject(was);

    // Someone else saves between our reading and our saving.
    const { query } = api.db;
    let raced = false;
    vi.spyOn(api.db, "query").mockImplementation(async (text, params, options) => {
      if (!raced && text.trimStart().startsWith("update private.sales_people")) {
        raced = true;
        await query.call(api.db, `update private.sales_people set value_cents = 7 where id = $1`, [id]);
      }
      return query.call(api.db, text, params, options) as never;
    });
    const res = await update(id, { valueCents: 9, was: { valueCents: null } });
    expect([raced, res.status, res.body.code]).toEqual([true, 409, "person_changed"]);
    vi.restoreAllMocks();
    expect((await record(id)).person.valueCents).toBe(7);
    expect((await update(id, { link: "x", was: "nothing" })).status).toBe(400);
  });

  it("of two saves at the same moment, one wins", async () => {
    const { id } = await addOne();
    const save = (notes: string) => update(id, { notes, was: { notes: "" } });
    const statuses = (await Promise.all([save("One"), save("Two"), save("Three")])).map((res) => res.status);
    expect(statuses.sort()).toEqual([200, 409, 409]);
  });

  it("Gmail logging an email is no conflict, and only what an email could undo changes when they were last touched", async () => {
    const { id } = await addOne();
    await gmail(id, "email");
    expect((await update(id, { notes: "Typed meanwhile", was: { notes: "" } })).status).toBe(200);
    const start = await updatedAt(id);
    await update(id, { notes: "Longer", phone: "1", valueCents: 3, stage: "contacted", nextDate: null });
    await log(id, "note", "Only a note");
    expect(await updatedAt(id)).toBe(start);
    await update(id, { nextDate: "2027-02-01" });
    expect(await updatedAt(id)).toBeGreaterThan(start);
  });
});

describe("details", () => {
  it("checks each one", async () => {
    const { id } = await addOne();
    const bad = {
      expectedTickets: 1.5, ticketPriceCents: -1, valueCents: "9", deadline: "2027-02-30", eventMonth: "2027-13", eventType: "opera", source: "psychic", phone: "1".repeat(51), organiserId: "x",
      eventOn: "2027-02-30", eventName: "n".repeat(201), eventLink: 5,
    };
    const res = await update(id, bad);
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors).sort()).toEqual(Object.keys(bad).sort());
    expect((await api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: [{ track: "host", org: "X", source: "psychic" }] } })).status).toBe(400);
  });

  it("keeps the day, name and link of their next event, and a day that's passed", async () => {
    const { id } = await addOne();
    expect(await addOne({ email: "new@night.test" })).toMatchObject({ eventOn: null, eventName: "", eventLink: "" });
    const before = await updatedAt(id);
    const next = { eventOn: addDays(TODAY, 10), eventName: "Summer market", eventLink: "night.test/summer" };
    expect((await update(id, next, admin.token)).body).toMatchObject(next);
    expect((await crm()).people[0]).toMatchObject(next);
    expect(eventCycle((await record(id)).person, TODAY)).toMatchObject({ timing: "soon", days: 10, from: "record", name: "Summer market" });
    // Nothing an email could undo, so Gmail still sees a reply from before as unread.
    expect(await updatedAt(id)).toBe(before);
    // Not over someone else's change.
    expect((await update(id, { eventOn: addDays(TODAY, 3), was: { eventOn: null } })).status).toBe(409);
    expect((await update(id, { eventOn: addDays(TODAY, -3), was: { eventOn: next.eventOn } })).body.eventOn).toBe(addDays(TODAY, -3));
    expect((await update(id, { eventOn: null, eventName: "" })).body).toMatchObject({ eventOn: null, eventName: "", eventLink: "night.test/summer" });
  });

  it("a target for venues goes with the others", async () => {
    await api.call(adminSetSalesTargets, { token: admin.token, method: "PATCH", body: { venue: 4 } });
    expect((await crm()).targets.venue).toBe(4);
  });

  it("someone who asked us to stop can't be logged as contacted", async () => {
    const { id } = await addOne();
    await update(id, { doNotContact: true });
    for (const kind of ["email", "call", "message", "meeting"]) expect((await log(id, kind)).status).toBe(409);
    expect((await log(id, "reply")).status).toBe(201);
    expect((await record(id)).log.map(({ kind }) => kind)).toEqual(["reply"]);
  });
});

describe("their account on Sheltüh", () => {
  it("shows totals only, links approved organisers only, and says when it's closed", async () => {
    const organiser = await approvedOrganiser(api, admin);
    const { id } = await addOne();
    expect((await update(id, { organiserId: NOBODY })).body.fieldErrors).toEqual({ organiserId: "Choose an approved organiser." });
    expect((await update(id, { organiserId: organiser.organiserId })).body.account).toEqual({
      name: "Static Collective", approved: true, liveEvents: 0, ticketsSold: 0, nextEventOn: null, lastEventOn: null,
    });

    const starts = addDays(TODAY, 40);
    const event = await publishedEvent(api, organiser, admin, { start: { date: starts, time: "20:00" }, end: { date: starts, time: "23:00" } });
    await publishedEvent(api, organiser, admin, { start: { date: addDays(starts, 5), time: "20:00" }, end: { date: addDays(starts, 5), time: "23:00" } });
    await insertOrder(api, event, "buyer@private.test", "paid", { buyerName: "Private Buyer" });
    await api.db.query(`update public.ticket_types set quantity_sold = 3 where event_id = $1`, [event.eventId]);
    const account = { name: "Static Collective", approved: true, liveEvents: 2, ticketsSold: 3, nextEventOn: starts, lastEventOn: null };
    expect((await record(id)).person.account).toEqual(account);
    expect((await crm()).people[0].account).toEqual(account);

    // Their events say where they are around one: the next that's live, and the last that ended.
    expect(eventCycle((await record(id)).person, TODAY).timing).toBe("later");
    await api.db.query(`update public.events set starts_at = now() + interval '9 days', ends_at = now() + interval '9 days 3 hours' where id = $1`, [event.eventId]);
    expect(eventCycle((await record(id)).person, TODAY)).toMatchObject({ timing: "soon", from: "account" });
    await api.db.query(`update public.events set starts_at = now() - interval '1 day', ends_at = now() + interval '2 hours' where id = $1`, [event.eventId]);
    expect(eventCycle((await crm()).people[0], TODAY)).toMatchObject({ timing: "on", days: 0, from: "account" });
    await api.db.query(`update public.events set starts_at = now() - interval '4 days 3 hours', ends_at = now() - interval '4 days' where id = $1`, [event.eventId]);
    const ended = (await record(id)).person;
    expect(ended.account).toMatchObject({ liveEvents: 1, nextEventOn: addDays(starts, 5), lastEventOn: salesDay(Date.now() - 4 * 86_400_000) });
    expect(eventCycle(ended, TODAY)).toMatchObject({ timing: "recent", days: -4, from: "account" });
    // Back as it was. A draft's or a cancelled event's days are nobody's business.
    await api.db.query(`update public.events set starts_at = starts_at + interval '50 days', ends_at = ends_at + interval '50 days' where id = $1`, [event.eventId]);

    // Nobody who bought a ticket is in any answer, nor the host's own contact address.
    const answers = [await crm(), await record(id), (await api.call(adminGetSales, { token: admin.token })).body, (await log(id, "call")).body, (await update(id, { notes: "x" })).body];
    for (const secret of ["buyer@private.test", "Private Buyer", "hello@static.example"]) expect(JSON.stringify(answers)).not.toContain(secret);

    await api.db.query(`update public.organisers set status = 'rejected' where id = $1`, [organiser.organiserId]);
    expect((await record(id)).person.account).toMatchObject({ approved: false });
    // Still linked, so saving the rest of the form works; linking it again doesn't.
    expect((await update(id, { organiserId: organiser.organiserId, notes: "y" })).status).toBe(200);
    await update(id, { organiserId: null });
    expect((await update(id, { organiserId: organiser.organiserId })).status).toBe(400);
  });
});

describe("a big tracker", () => {
  it("2,000 people with 20,000 entries stay under 4 MB, without the history", { timeout: 60_000 }, async () => {
    await api.db.query(
      `insert into private.sales_people (name, org, email, link, track, email_source, notes, created_by)
       select 'Robin Vale ' || i, 'Harbour Lane Records ' || i, 'person' || i || '@example.test', 'example.test/events/' || i,
              (array['host', 'venue', 'sponsor', 'funding'])[i % 4 + 1], 'Their website’s contact page', repeat('Runs a monthly night. ', 12), $1
         from generate_series(1, 2000) i`,
      [admin.userId],
    );
    await api.db.query(`update private.sales_people set stage = 'contacted', moved_by = $1`, [admin.userId]);
    await api.db.query(
      `insert into private.sales_log (person_id, kind, note, created_by, created_at)
       select p.id, (array['email', 'call', 'reply', 'note'])[n % 4 + 1], 'Asked how quickly they are paid after an event', $1, now() - make_interval(days => n)
         from private.sales_people p, generate_series(1, 10) n`,
      [admin.userId],
    );
    const res = await api.call(adminGetSalesCrm, { token: admin.token });
    const bytes = Buffer.byteLength(JSON.stringify(res.body));
    expect(res.body.people).toHaveLength(2000);
    expect(res.body.people[0].activity.tries).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(4_000_000);
  });

  it("nor with the longest notes, which only a person's own answers have whole", { timeout: 60_000 }, async () => {
    const notes = "They’re busy until March – café nights. ".repeat(125).slice(0, 4999) + "Z";
    await api.db.query(
      `insert into private.sales_people (name, org, email, link, track, email_source, notes, created_by)
       select 'Robin Vale ' || i, 'Harbour Lane Records ' || i, 'person' || i || '@example.test', 'example.test/events/' || i, 'host', 'Their website’s contact page', $2, $1
         from generate_series(1, 2000) i`,
      [admin.userId, notes],
    );
    await api.db.query(`insert into private.sales_log (person_id, kind, note, created_by) select id, 'reply', left($2, 1000), $1 from private.sales_people`, [admin.userId, notes]);
    const short = await addOne({ notes: "n".repeat(500) });
    const { people } = await crm();
    expect(Buffer.byteLength(JSON.stringify(people))).toBeLessThan(4_000_000);
    expect(people[0]).toMatchObject({ notes: notes.slice(0, 500), notesCut: true, activity: { latest: { note: `${notes.slice(0, 300)}…` } } });
    expect(people.at(-1)).toEqual(short);
    expect(short).not.toHaveProperty("notesCut");
    const { id } = people[0];
    const whole = [(await record(id)).person, (await update(id, { phone: "0400 000 000" })).body, (await log(id, "call")).body.person];
    for (const person of whole) {
      expect(person.notes).toBe(notes);
      expect(person).not.toHaveProperty("notesCut");
    }
    expect(whole[0].activity.latest.note).toBe(notes.slice(0, 1000));
    // What was cut can't be saved over the rest.
    expect((await update(id, { notes: "New", was: { notes: people[0].notes } })).status).toBe(409);
  });
});
