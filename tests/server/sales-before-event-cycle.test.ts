import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { adminAddSalesPeople, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm } from "@/lib/server/handlers/sales-board";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The sales pages on a database that doesn't have 20261230000200_sales_event_cycle.sql yet: everything but someone's event carries on. */

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string };

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const testDb = await createTestDb({ without: "20261230000200_sales_event_cycle.sql" });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
}, 120_000);
afterAll(() => {
  vi.restoreAllMocks();
});

it("reads, adds and changes people with no event, says why an event can't be saved, and saves one once it can", async () => {
  await api.db.query(`insert into private.sales_people (track, org) values ('host', 'Night Market')`);
  const added = await api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: [{ track: "host", org: "Quiet Bar" }] } });
  expect(added.status).toBe(201);
  const board = await api.call(adminGetSalesCrm, { token: admin.token });
  expect(board.body.people.map(({ org, eventOn }: Record<string, unknown>) => [org, eventOn])).toEqual([["Night Market", null], ["Quiet Bar", null]]);
  const patch = (body: Record<string, unknown>) => api.call(adminUpdateSalesPerson, { token: admin.token, method: "PATCH", params: { personId: board.body.people[0].id }, body });
  expect((await patch({ notes: "Rooftop" })).body).toMatchObject({ notes: "Rooftop", eventOn: null, eventName: "", eventLink: "" });
  // All or nothing: the notes sent with it aren't saved either.
  const refused = await patch({ notes: "Lost", eventOn: "2027-03-06" });
  expect([refused.status, refused.body.error]).toEqual([503, "Their event can’t be saved until the database is updated."]);
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("20261230000200_sales_event_cycle.sql"));
  expect(await api.db.query(`select notes from private.sales_people where org = 'Night Market'`)).toEqual([{ notes: "Rooftop" }]);

  await applyMissing();
  const { people } = (await api.call(adminGetSalesCrm, { token: admin.token })).body;
  // Whoever was there keeps everything, with no event yet.
  expect(people.map(({ org, eventOn, eventName, eventLink }: Record<string, unknown>) => ({ org, eventOn, eventName, eventLink }))).toEqual([
    { org: "Night Market", eventOn: null, eventName: "", eventLink: "" },
    { org: "Quiet Bar", eventOn: null, eventName: "", eventLink: "" },
  ]);
  expect((await patch({ eventOn: "2027-03-06" })).body.eventOn).toBe("2027-03-06");
});
