import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SalesBoard, SalesPerson } from "@/lib/sales";
import {
  adminAddSalesPeople,
  adminDeleteSalesLog,
  adminDeleteSalesPerson,
  adminGetSales,
  adminLogSales,
  adminSetSalesTargets,
  adminUpdateSalesPerson,
} from "@/lib/server/handlers/sales";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The sales tracker (docs/architecture.md, "Sales tracker"): admins only, shared between them, and it emails nobody. */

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
const board = async (): Promise<SalesBoard> => (await api.call(adminGetSales, { token: admin.token })).body;
const add = (people: unknown, token: string | undefined = admin.token) =>
  api.call(adminAddSalesPeople, { token, method: "POST", body: { people } });
const update = (personId: string, body: Body) =>
  api.call(adminUpdateSalesPerson, { token: admin.token, method: "PATCH", params: { personId }, body });
const log = (personId: string, body: Body) =>
  api.call(adminLogSales, { token: admin.token, method: "POST", params: { personId }, body });
const addOne = async (extra: Body = {}): Promise<SalesPerson> => (await add([{ track: "host", org: "Night Market", email: "Hi@Night.test", ...extra }])).body.people[0];

describe("who can use it", () => {
  it("refuses members and signed-out visitors on every route, and changes nothing", async () => {
    const person = await addOne();
    const member = await api.signUp();
    const calls = [
      [adminGetSales, {}],
      [adminAddSalesPeople, { method: "POST", body: { people: [{ track: "host", org: "X" }] } }],
      [adminUpdateSalesPerson, { method: "PATCH", params: { personId: person.id }, body: { org: "X" } }],
      [adminDeleteSalesPerson, { method: "DELETE", params: { personId: person.id } }],
      [adminLogSales, { method: "POST", params: { personId: person.id }, body: { kind: "email" } }],
      [adminDeleteSalesLog, { method: "DELETE", params: { entryId: NOBODY } }],
      [adminSetSalesTargets, { method: "PATCH", body: { host: 1, sponsor: 1, funding: 1 } }],
    ] as const;
    for (const [handler, options] of calls) {
      expect((await api.call(handler as typeof adminGetSales, { ...options, token: member.token } as never)).status).toBe(403);
      expect((await api.call(handler as typeof adminGetSales, options as never)).status).toBe(401);
    }
    expect(await board()).toMatchObject({ people: [{ org: "Night Market", stage: "todo" }], log: [] });
  });

  it("is one tracker for every admin", async () => {
    await addOne();
    const other = await signUpAdmin(api);
    const seen = await api.call(adminGetSales, { token: other.token });
    expect(seen.body.people).toHaveLength(1);
    expect(seen.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("people", () => {
  it("adds several, skipping an email that's already there or repeated", async () => {
    await addOne();
    const res = await add([
      { track: "host", org: "Again", email: "hi@night.test" },
      { track: "sponsor", org: "Coffee", email: "a@coffee.test" },
      { track: "sponsor", org: "Coffee twice", email: "A@coffee.test" },
      { track: "funding", name: "No email" },
    ]);
    expect(res.status).toBe(201);
    expect(res.body.skipped).toBe(2);
    expect((await board()).people.map((p) => [p.org || p.name, p.email, p.stage]).sort()).toEqual([
      ["Coffee", "a@coffee.test", "todo"],
      ["Night Market", "hi@night.test", "todo"],
      ["No email", "", "todo"],
    ]);
  });

  it("adds none when one is wrong, naming its line", async () => {
    const res = await add([{ track: "host", org: "Fine" }, { track: "host", org: "Bad", email: "not an email" }]);
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ people: "Line 2: Enter a valid email address." });
    expect((await add([])).status).toBe(400);
    expect((await add([{ track: "host" }])).status).toBe(400);
    expect((await add([{ track: "press", org: "X" }])).status).toBe(400);
    expect((await add(Array.from({ length: 301 }, () => ({ track: "host", org: "X" })))).status).toBe(400);
    expect((await board()).people).toEqual([]);
  });

  it("schedules an email only for someone open, with an address, who hasn't asked us to stop; sending it clears the day", async () => {
    const person = await addOne();
    const scheduled = { nextDate: "2027-01-22", nextStep: "Send email" };
    expect((await update(person.id, scheduled)).body).toMatchObject(scheduled);
    expect((await update(person.id, { nextDate: "2027-01-25" })).body).toMatchObject({ nextDate: "2027-01-25", nextStep: "Send email" });
    expect((await log(person.id, { kind: "email" })).body.person).toMatchObject({ nextDate: null, nextStep: "" });

    const phoneOnly = await addOne({ org: "Phone only", email: "" });
    expect((await update(phoneOnly.id, scheduled)).body.fieldErrors).toEqual({ nextDate: "Only someone open with an email can have one scheduled." });
    const closed = await addOne({ org: "Closed", email: "closed@night.test" });
    await update(closed.id, { stage: "closed", closeReason: "price" });
    expect((await update(closed.id, scheduled)).body.fieldErrors).toEqual({ nextDate: "Only someone open with an email can have one scheduled." });
    // Nor when it's in the same change as closing them.
    expect((await update(person.id, { ...scheduled, stage: "closed", closeReason: "price" })).status).toBe(400);
    const stopped = await addOne({ org: "Stopped", email: "stopped@night.test" });
    await update(stopped.id, { doNotContact: true });
    expect((await update(stopped.id, scheduled)).body.fieldErrors).toEqual({ nextDate: "They asked us not to contact them." });
    // Any other reminder, and taking one off, as before.
    expect((await update(stopped.id, { nextDate: null, nextStep: "" })).status).toBe(200);
    expect((await update(closed.id, { nextDate: "2027-01-22", nextStep: "Call" })).status).toBe(200);
  });

  it("changes only what's sent, and checks it", async () => {
    const person = await addOne({ notes: "Met at the market" });
    const res = await update(person.id, { stage: "talking", nextDate: "2027-01-08", nextStep: "Call Sam" });
    expect(res.body).toMatchObject({ org: "Night Market", notes: "Met at the market", stage: "talking", nextDate: "2027-01-08", nextStep: "Call Sam" });
    expect((await update(person.id, { nextDate: null })).body.nextDate).toBeNull();
    expect((await update(person.id, { nextDate: "2027-02-30" })).body.fieldErrors).toEqual({ nextDate: "Choose a date." });
    expect((await update(person.id, { stage: "maybe" })).status).toBe(400);
    expect((await update(person.id, { notes: "x".repeat(5001) })).status).toBe(400);
    expect((await update(person.id, { org: "", email: "" })).body.fieldErrors).toEqual({ org: "Enter a name, business or email." });
    expect((await update(NOBODY, { org: "X" })).status).toBe(404);
    expect((await update("nope", { org: "X" })).status).toBe(404);
  });

  it("won't give two people one email", async () => {
    await addOne();
    const other = await addOne({ org: "Other", email: "other@night.test" });
    const res = await update(other.id, { email: "HI@night.test" });
    expect(res.status).toBe(409);
    expect(res.body.fieldErrors?.email).toMatch(/already in sales/);
  });

  it("deletes a person with their history", async () => {
    const person = await addOne();
    await log(person.id, { kind: "email" });
    const remove = () => api.call(adminDeleteSalesPerson, { token: admin.token, method: "DELETE", params: { personId: person.id } });
    expect((await remove()).status).toBe(204);
    expect((await remove()).status).toBe(204);
    expect(await board()).toMatchObject({ people: [], log: [] });
    // They didn't ask us to stop: they can be added again.
    expect((await add([{ track: "host", email: "hi@night.test" }])).status).toBe(201);
  });

  it("someone who asked us to stop can't be added again once deleted, and only a hash of them is kept", async () => {
    const person = await addOne();
    await update(person.id, { doNotContact: true });
    await api.call(adminDeleteSalesPerson, { token: admin.token, method: "DELETE", params: { personId: person.id } });
    const kept = await api.db.query<{ address_hash: string }>(`select * from private.sales_found`);
    expect(kept).toMatchObject([{ state: "done", stopped: true, email: "", name: "", org: "", summary: "", track: null, mailbox_id: null }]);
    expect(kept[0].address_hash).not.toBe(createHash("sha256").update("hi@night.test").digest("hex"));

    const one = await add([{ track: "host", org: "Again", email: "HI@night.test" }]);
    expect(one.status).toBe(409);
    expect(one.body.error).toBe("They asked us not to contact them, so they can’t be added.");
    // One of a list is left out and counted, not a reason to refuse the rest.
    const many = await add([
      { track: "host", org: "Fine", email: "fine@night.test" },
      { track: "host", org: "Again", email: "hi@night.test" },
      { track: "host", org: "Fine twice", email: "fine@night.test" },
    ]);
    expect([many.status, many.body.skipped, many.body.stopped]).toEqual([201, 1, 1]);
    expect((await board()).people.map((p) => p.email)).toEqual(["fine@night.test"]);
    const other = await addOne({ org: "Other", email: "other@night.test" });
    expect((await update(other.id, { email: "hi@night.test" })).status).toBe(409);
    expect((await update(other.id, { org: "Renamed" })).status).toBe(200);
  });
});

describe("someone who asked us to stop, whose address is changed", () => {
  const STOPPED = "They asked us not to contact them, so they can’t be added.";
  const remove = (personId: string) => api.call(adminDeleteSalesPerson, { token: admin.token, method: "DELETE", params: { personId } });

  it.each([{ email: "new@night.test" }, { email: "new@night.test", doNotContact: false, was: { doNotContact: true } }, { email: "", org: "Night Market" }])(
    "is remembered by the old one (%o)",
    async (change) => {
      const person = await addOne();
      await update(person.id, { doNotContact: true });
      expect((await update(person.id, change)).status).toBe(200);
      expect((await add([{ track: "host", email: "hi@night.test" }])).body.error).toBe(STOPPED);
      expect(JSON.stringify(await api.db.query(`select * from private.sales_found`))).not.toContain("night.test");
    },
  );

  it("is remembered by the old one when both are saved at once", async () => {
    const person = await addOne();
    expect((await update(person.id, { doNotContact: true, email: "new@night.test" })).status).toBe(200);
    expect((await add([{ track: "host", email: "hi@night.test" }])).body.error).toBe(STOPPED);
  });

  it("nothing is remembered when the change is refused, or they never asked", async () => {
    const [stopped, other] = [await addOne(), await addOne({ org: "Other", email: "other@night.test" })];
    await update(stopped.id, { doNotContact: true });
    expect((await update(stopped.id, { email: "other@night.test" })).status).toBe(409);
    expect((await update(other.id, { email: "moved@night.test" })).status).toBe(200);
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
  });

  it("can have a mistake put right, but not be contacted at the old address", async () => {
    const person = await addOne();
    await update(person.id, { doNotContact: true });
    await update(person.id, { email: "typo@night.test" });
    expect((await update(person.id, { email: "hi@night.test" })).status).toBe(200);
    expect((await update(person.id, { doNotContact: false, was: { doNotContact: true } })).body).toMatchObject({
      error: "They asked us not to contact them.",
      fieldErrors: { email: "They asked us not to contact them." },
    });
    expect((await update(person.id, { notes: "Rang them" })).status).toBe(200);
  });

  it("is one person however their Gmail address is written", async () => {
    const person = await addOne({ email: "sam.lee@gmail.com" });
    await update(person.id, { doNotContact: true });
    // The same mailbox: nothing to remember yet.
    await update(person.id, { email: "samlee@gmail.com" });
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
    await remove(person.id);
    for (const email of ["sam.lee@gmail.com", "S.amlee@googlemail.com", "samlee+events@gmail.com"]) {
      expect((await add([{ track: "host", email }])).status, email).toBe(409);
    }
    expect((await add([{ track: "host", email: "sam.lee@night.test" }])).status).toBe(201);
  });
});

describe("what happened", () => {
  it("moves someone on as we contact them and hear back, never backwards, and emails nobody", async () => {
    const person = await addOne();
    await update(person.id, { nextDate: "2027-01-08", nextStep: "Call Sam" });
    expect((await log(person.id, { kind: "note", note: "Open Fridays" })).body.person).toMatchObject({ stage: "todo", nextDate: "2027-01-08" });
    expect((await log(person.id, { kind: "email" })).body.person).toMatchObject({ stage: "contacted", nextDate: null, nextStep: "" });
    expect((await log(person.id, { kind: "reply", note: "Keen" })).body.person.stage).toBe("talking");
    expect((await log(person.id, { kind: "email" })).body.person.stage).toBe("talking");
    await update(person.id, { stage: "won" });
    expect((await log(person.id, { kind: "call" })).body.person.stage).toBe("won");
    expect((await board()).log.map((entry) => entry.kind)).toEqual(["note", "email", "reply", "email", "call"]);
    expect(api.sendEmail).not.toHaveBeenCalled();
  });

  it("refuses to log contacting someone who asked us to stop, but still takes notes", async () => {
    const person = await addOne();
    await update(person.id, { doNotContact: true });
    expect((await log(person.id, { kind: "email" })).status).toBe(409);
    expect((await log(person.id, { kind: "note", note: "Asked to stop" })).status).toBe(201);
  });

  it("checks what's sent, and an entry can be removed", async () => {
    const person = await addOne();
    expect((await log(person.id, { kind: "fax" })).status).toBe(400);
    expect((await log(person.id, { kind: "note" })).status).toBe(400);
    expect((await log(person.id, { kind: "call", note: "x".repeat(1001) })).status).toBe(400);
    expect((await log(NOBODY, { kind: "call" })).status).toBe(404);
    const { entry } = (await log(person.id, { kind: "call" })).body;
    await api.call(adminDeleteSalesLog, { token: admin.token, method: "DELETE", params: { entryId: entry.id } });
    expect((await board()).log).toEqual([]);
  });
});

describe("targets", () => {
  it("saves whole numbers from 0 to 99", async () => {
    const set = (body: Body) => api.call(adminSetSalesTargets, { token: admin.token, method: "PATCH", body });
    expect((await set({ host: 8, sponsor: 0, funding: 1 })).status).toBe(200);
    expect((await board()).targets).toEqual({ host: 8, venue: 0, sponsor: 0, funding: 1 });
    expect((await set({ host: 1.5, sponsor: 100 })).body.fieldErrors).toEqual({ host: expect.any(String), sponsor: expect.any(String) });
    expect((await board()).targets.host).toBe(8);
    // Only the tracks sent change: a tab from before venues sends three.
    expect((await set({ venue: 3 })).body).toEqual({ host: 8, venue: 3, sponsor: 0, funding: 1 });
    expect((await set({ host: 7, sponsor: 1, funding: 2 })).body).toEqual({ host: 7, venue: 3, sponsor: 1, funding: 2 });
    expect((await set({})).body.venue).toBe(3);
  });
});
