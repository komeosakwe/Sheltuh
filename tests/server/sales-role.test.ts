import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesCard, SalesCrm } from "@/lib/sales";
import type { Handler } from "@/lib/server/route";
import {
  adminAddSalesPeople,
  adminDeleteSalesLog,
  adminDeleteSalesPerson,
  adminGetSales,
  adminLogSales,
  adminSetSalesTargets,
  adminUpdateSalesPerson,
} from "@/lib/server/handlers/sales";
import { adminGetSalesCrm, adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { adminAddSalesEmail, adminDeleteSalesEmail, adminUpdateSalesEmail } from "@/lib/server/handlers/sales-emails";
import { TestApi } from "./helpers/api";
import { approvedOrganiser } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The sales role (app_metadata role `sales`; docs/architecture.md, "Sales tracker"): the sales tracker's API
 * as an admin has it, and every other admin route refused as it is for a member. The route files are read
 * with `route()` as the handler itself, so each is called as the site would call it, through TestApi.
 */
vi.mock("@/lib/server/route", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/route")>()),
  route: (handler: Handler) => handler,
}));

const ROOT = path.resolve(__dirname, "../..");
const ADMIN_API = path.join(ROOT, "app/api/admin");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const SOME_ID = "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f";

interface AdminRoute {
  /** As in the address: /api/admin/sales/people/[personId]. */
  path: string;
  method: (typeof METHODS)[number];
  handler: Handler;
  params: Record<string, string>;
  sales: boolean;
}

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return entry.name === "route.ts" ? [full] : [];
  });
}

async function adminRoutes(): Promise<AdminRoute[]> {
  const routes: AdminRoute[] = [];
  for (const file of routeFiles(ADMIN_API).sort()) {
    const address = `/${path.relative(path.join(ROOT, "app"), path.dirname(file)).split(path.sep).join("/")}`;
    const params = Object.fromEntries([...address.matchAll(/\[([^\]]+)\]/g)].map(([, name]) => [name, SOME_ID]));
    const exported = (await import(/* @vite-ignore */ file)) as Partial<Record<(typeof METHODS)[number], Handler>>;
    for (const method of METHODS) {
      const handler = exported[method];
      if (!handler) continue;
      routes.push({ path: address, method, handler, params, sales: address === "/api/admin/sales" || address.startsWith("/api/admin/sales/") });
    }
  }
  return routes;
}

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let sales: { token: string; userId: string };
let member: { token: string; userId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});
beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await api.signUp({ admin: true, email: "alex.kim@sheltuh.test" });
  sales = await api.signUp({ sales: true, email: "dana.lee@sheltuh.test" });
  member = await api.signUp({ email: "member@example.com" });
});

const call = (route: AdminRoute, token: string) =>
  api.call(route.handler, { token, method: route.method, params: route.params, ...(route.method === "GET" ? {} : { body: {} }) });

describe("the admin API, route by route", () => {
  it("every admin route that isn't the sales tracker's refuses the sales role exactly as it refuses a member: 403", async () => {
    const routes = (await adminRoutes()).filter((route) => !route.sales);
    // The admin API is larger than this; a broken walk would pass with nothing in it.
    expect(routes.length).toBeGreaterThan(50);
    const answers = [];
    for (const route of routes) {
      answers.push({ route: `${route.method} ${route.path}`, sales: (await call(route, sales.token)).status, member: (await call(route, member.token)).status });
    }
    expect(answers).toEqual(answers.map(({ route }) => ({ route, sales: 403, member: 403 })));
  });

  it("every sales tracker route lets the sales role in, and refuses a member (403) and nobody (401)", async () => {
    const routes = (await adminRoutes()).filter((route) => route.sales);
    expect(routes.map((route) => `${route.method} ${route.path}`).sort()).toEqual(
      [
        "GET /api/admin/sales",
        "GET /api/admin/sales/board",
        "POST /api/admin/sales/found/[foundId]",
        "DELETE /api/admin/sales/log/[entryId]",
        "DELETE /api/admin/sales/mailboxes/[mailboxId]",
        "POST /api/admin/sales/mailboxes",
        "POST /api/admin/sales/mailboxes/start",
        "PATCH /api/admin/sales/people/[personId]/emails/[emailId]",
        "DELETE /api/admin/sales/people/[personId]/emails/[emailId]",
        "POST /api/admin/sales/people/[personId]/emails",
        "POST /api/admin/sales/people/[personId]/log",
        "GET /api/admin/sales/people/[personId]",
        "PATCH /api/admin/sales/people/[personId]",
        "DELETE /api/admin/sales/people/[personId]",
        "POST /api/admin/sales/people",
        "PATCH /api/admin/sales/targets",
      ].sort(),
    );
    for (const route of routes) {
      const name = `${route.method} ${route.path}`;
      expect([name, (await call(route, member.token)).status]).toEqual([name, 403]);
      expect([name, (await api.call(route.handler, { method: route.method, params: route.params })).status]).toEqual([name, 401]);
      // In, then whatever the request itself gets (a 404 for an id that isn't there, a 400 for an empty body, 503 with Gmail off).
      expect([name, [401, 403].includes((await call(route, sales.token)).status)]).toEqual([name, false]);
    }
  });

  it("only the sales tracker's handlers use requireSalesOrAdmin, and nothing else on the server reads the sales role", () => {
    const server = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? server(path.join(dir, entry.name)) : entry.name.endsWith(".ts") ? [path.join(dir, entry.name)] : [],
      );
    const files = server(path.join(ROOT, "lib/server"))
      .sort()
      .map((file) => ({ file: path.relative(ROOT, file).split(path.sep).join("/"), text: readFileSync(file, "utf8") }));
    expect(files.filter(({ text }) => /\brequireSalesOrAdmin\b/.test(text)).map(({ file }) => file)).toEqual([
      "lib/server/auth.ts",
      "lib/server/handlers/sales-board.ts",
      "lib/server/handlers/sales-emails.ts",
      "lib/server/handlers/sales-mail.ts",
      "lib/server/handlers/sales.ts",
    ]);
    expect(files.filter(({ text }) => /\bisSales\b/.test(text)).map(({ file }) => file)).toEqual(["lib/server/auth.ts"]);
    // And their handlers are wired only to the sales tracker's routes (and the Gmail cron, which takes the cron secret).
    const salesHandlers = files
      .filter(({ file }) => /^lib\/server\/handlers\/sales(-board|-emails|-mail)?\.ts$/.test(file))
      .flatMap(({ text }) => [...text.matchAll(/^export const (\w+): Handler\b/gm)].map(([, name]) => name));
    expect(salesHandlers.length).toBeGreaterThan(15);
    const wired = routeFiles(path.join(ROOT, "app/api"))
      .map((file) => ({ file: path.relative(ROOT, file).split(path.sep).join("/"), text: readFileSync(file, "utf8") }))
      .filter(({ text }) => salesHandlers.some((name) => new RegExp(`\\b${name}\\b`).test(text)))
      .map(({ file }) => file);
    expect(wired.filter((file) => !file.startsWith("app/api/admin/sales/"))).toEqual(["app/api/cron/sales-mail/route.ts"]);
  });
});

describe("the sales role in the tracker", () => {
  type Body = Record<string, unknown>;
  const addOne = async (token: string, extra: Body = {}) =>
    api.call(adminAddSalesPeople, { token, method: "POST", body: { people: [{ track: "host", org: "Night Market", email: "hi@night.test", ...extra }] } });

  it("does everything an admin does there, and what it adds is its own", async () => {
    const added = await addOne(sales.token);
    expect(added.status).toBe(201);
    const person: SalesCard = added.body.people[0];
    expect(person.ownerId).toBe(sales.userId);

    const crm: SalesCrm = (await api.call(adminGetSalesCrm, { token: sales.token })).body;
    expect(crm.me).toBe(sales.userId);
    // The team: both can own people.
    expect(crm.admins.map(({ id }) => id).sort()).toEqual([admin.userId, sales.userId].sort());
    expect(crm.people.map(({ id }) => id)).toEqual([person.id]);
    expect((await api.call(adminGetSales, { token: sales.token })).status).toBe(200);

    const logged = await api.call(adminLogSales, { token: sales.token, method: "POST", params: { personId: person.id }, body: { kind: "call", note: "Left a message" } });
    expect(logged.status).toBeLessThan(300);
    const record = await api.call(adminGetSalesPerson, { token: sales.token, params: { personId: person.id } });
    expect(record.status).toBe(200);
    const entry = record.body.log.find((item: { note: string }) => item.note === "Left a message");
    expect(entry.by).toBe("Dana Lee");
    expect((await api.call(adminDeleteSalesLog, { token: sales.token, method: "DELETE", params: { entryId: entry.id } })).status).toBeLessThan(300);

    const updated = await api.call(adminUpdateSalesPerson, { token: sales.token, method: "PATCH", params: { personId: person.id }, body: { ownerId: admin.userId, phone: "0400 000 000" } });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ ownerId: admin.userId, phone: "0400 000 000" });

    const email = await api.call(adminAddSalesEmail, { token: sales.token, method: "POST", params: { personId: person.id }, body: { email: "jo@night.test" } });
    expect(email.status).toBe(201);
    const emailId = email.body.emails[0].id;
    expect((await api.call(adminUpdateSalesEmail, { token: sales.token, method: "PATCH", params: { personId: person.id, emailId }, body: { label: "Booker" } })).status).toBe(200);
    expect((await api.call(adminDeleteSalesEmail, { token: sales.token, method: "DELETE", params: { personId: person.id, emailId } })).status).toBe(200);

    const targets = await api.call(adminSetSalesTargets, { token: sales.token, method: "PATCH", body: { host: 3 } });
    expect([targets.status, targets.body.host]).toEqual([200, 3]);

    expect((await api.call(adminDeleteSalesPerson, { token: sales.token, method: "DELETE", params: { personId: person.id } })).status).toBeLessThan(300);
    expect((await api.call(adminGetSalesCrm, { token: admin.token })).body.people).toEqual([]);
  });

  it("an admin can give someone to the sales role; never to a member, an unverified or a former sales account", async () => {
    const person: SalesCard = (await addOne(admin.token)).body.people[0];
    const owner = (ownerId: string | null, token = admin.token) =>
      api.call(adminUpdateSalesPerson, { token, method: "PATCH", params: { personId: person.id }, body: { ownerId } });
    expect((await owner(sales.userId)).body.ownerId).toBe(sales.userId);

    const unverified = await api.signUp({ sales: true, emailVerified: false });
    const former = await api.signUp({ sales: true });
    await api.db.query(`update auth.users set raw_app_meta_data = raw_app_meta_data - 'role' where id = $1`, [former.userId]);
    for (const someone of [member, unverified, former]) {
      expect((await owner(someone.userId)).body.fieldErrors).toEqual({ ownerId: "Choose someone on the sales team." });
    }
    // Neither is on the team the board lists.
    const team = (await api.call(adminGetSalesCrm, { token: admin.token })).body.admins.map(({ id }: { id: string }) => id);
    expect(team).not.toContain(unverified.userId);
    expect(team).not.toContain(former.userId);
  });

  it("can't link someone to an organiser account (that shows their ticket sales): an admin does; it can unlink", async () => {
    const person: SalesCard = (await addOne(sales.token)).body.people[0];
    const host = await approvedOrganiser(api, admin);
    const link = (organiserId: string | null, token = sales.token, extra: Body = {}) =>
      api.call(adminUpdateSalesPerson, { token, method: "PATCH", params: { personId: person.id }, body: { organiserId, ...extra } });
    const refused = await link(host.organiserId);
    expect([refused.status, refused.body.error, refused.body.fieldErrors]).toEqual([
      403,
      "Only an admin can link someone to an organiser account.",
      { organiserId: "Only an admin can link someone to an organiser account." },
    ]);
    expect((await api.call(adminGetSalesPerson, { token: admin.token, params: { personId: person.id } })).body.person.organiserId).toBeNull();

    const linked = await link(host.organiserId, admin.token);
    expect([linked.status, linked.body.organiserId]).toEqual([200, host.organiserId]);
    // Sending the link it already has, with another change, isn't linking.
    expect((await link(host.organiserId, sales.token, { phone: "0400 000 000" })).body).toMatchObject({ organiserId: host.organiserId, phone: "0400 000 000" });
    const unlinked = await link(null);
    expect([unlinked.status, unlinked.body.organiserId]).toEqual([200, null]);
  });

  it("gives a new email address only to someone it added; an admin gives one to anyone", async () => {
    const NOT_YOURS = "Only an admin, or whoever added this person, can give them a new email address.";
    const adminsPerson: SalesCard = (await addOne(admin.token)).body.people[0];
    const patch = (personId: string, body: Body, token = sales.token) => api.call(adminUpdateSalesPerson, { token, method: "PATCH", params: { personId }, body });
    const addEmail = (personId: string, email: string, token = sales.token) =>
      api.call(adminAddSalesEmail, { token, method: "POST", params: { personId }, body: { email } });
    const changeEmail = (personId: string, emailId: string, body: Body, token = sales.token) =>
      api.call(adminUpdateSalesEmail, { token, method: "PATCH", params: { personId, emailId }, body });

    for (const res of [await patch(adminsPerson.id, { email: "friend@outside.test" }), await addEmail(adminsPerson.id, "friend@outside.test")]) {
      expect([res.status, res.body.error, res.body.fieldErrors]).toEqual([403, NOT_YOURS, { email: NOT_YOURS }]);
    }
    const other = (await addEmail(adminsPerson.id, "jo@night.test", admin.token)).body.emails[0];
    expect((await changeEmail(adminsPerson.id, other.id, { email: "friend@outside.test" })).status).toBe(403);
    expect((await changeEmail(adminsPerson.id, other.id, { email: "Jo@Night.test", label: "Booker" })).body.emails).toMatchObject([{ email: "jo@night.test", label: "Booker" }]);
    // Swapping two it already has adds none, and nor does removing one.
    expect((await changeEmail(adminsPerson.id, other.id, { main: true })).body).toMatchObject({ email: "jo@night.test", emails: [{ email: "hi@night.test" }] });
    expect((await api.call(adminDeleteSalesEmail, { token: sales.token, method: "DELETE", params: { personId: adminsPerson.id, emailId: other.id } })).body.emails).toEqual([]);
    expect((await patch(adminsPerson.id, { email: "" })).body.email).toBe("");
    // A person that's gone is still a 404.
    expect((await addEmail(SOME_ID, "friend@outside.test")).status).toBe(404);

    // Another sales account's person is no more its own than an admin's.
    const colleague = await api.signUp({ sales: true, email: "sam.wu@sheltuh.test" });
    const theirs: SalesCard = (await addOne(colleague.token, { org: "Rooftop", email: "rooftop@bar.test" })).body.people[0];
    expect((await patch(theirs.id, { email: "friend@outside.test" })).status).toBe(403);
    expect((await addEmail(theirs.id, "friend@outside.test")).status).toBe(403);
    expect((await patch(theirs.id, { email: "new@bar.test" }, colleague.token)).body.email).toBe("new@bar.test");
    expect((await addEmail(theirs.id, "two@bar.test", colleague.token)).status).toBe(201);
    expect((await addEmail(theirs.id, "three@bar.test", admin.token)).status).toBe(201);
    expect((await patch(theirs.id, { email: "four@bar.test" }, admin.token)).body.email).toBe("four@bar.test");
  });

  it("deletes, or marks do not contact, only someone it added; an admin anyone", async () => {
    const NOT_YOURS_TO_DELETE = "Only an admin, or whoever added this person, can delete them.";
    const NOT_YOURS_TO_MARK = "Only an admin, or whoever added this person, can mark them do not contact or undo it.";
    const adminsPerson: SalesCard = (await addOne(admin.token)).body.people[0];
    const colleague = await api.signUp({ sales: true, email: "sam.wu@sheltuh.test" });
    const colleagues: SalesCard = (await addOne(colleague.token, { org: "Rooftop", email: "rooftop@bar.test" })).body.people[0];
    const own: SalesCard = (await addOne(sales.token, { org: "Corner Cafe", email: "hi@cafe.test" })).body.people[0];
    // The board says who added whom, so the page can leave the actions out.
    expect([adminsPerson.createdBy, colleagues.createdBy, own.createdBy]).toEqual([admin.userId, colleague.userId, sales.userId]);
    // And someone added before that was kept is nobody's.
    await api.db.query(`update private.sales_people set created_by = null where id = $1`, [colleagues.id]);

    const patch = (personId: string, body: Body, token = sales.token) => api.call(adminUpdateSalesPerson, { token, method: "PATCH", params: { personId }, body });
    const remove = (personId: string, token = sales.token) => api.call(adminDeleteSalesPerson, { token, method: "DELETE", params: { personId } });
    const stop = (personId: string, token = sales.token) =>
      patch(personId, { stage: "closed", closeReason: "other", closeNote: "They asked us to stop", doNotContact: true }, token);
    const card = async (personId: string): Promise<SalesCard> => (await api.call(adminGetSalesPerson, { token: admin.token, params: { personId } })).body.person;

    for (const [i, personId] of [adminsPerson.id, colleagues.id].entries()) {
      for (const res of [await patch(personId, { doNotContact: true }), await stop(personId)]) {
        expect([res.status, res.body.error, res.body.fieldErrors]).toEqual([403, NOT_YOURS_TO_MARK, { doNotContact: NOT_YOURS_TO_MARK }]);
      }
      expect(await card(personId)).toMatchObject({ doNotContact: false, stage: "todo" });
      const refused = await remove(personId);
      expect([refused.status, refused.body.error]).toEqual([403, NOT_YOURS_TO_DELETE]);
      expect((await card(personId)).id).toBe(personId);
      // Everything else is still its to change, and sending the mark they already have isn't marking.
      expect((await patch(personId, { phone: `0400 000 00${i}`, doNotContact: false })).status).toBe(200);
    }

    // An admin marks someone: the sales role can't undo it either.
    expect((await patch(adminsPerson.id, { doNotContact: true }, admin.token)).body.doNotContact).toBe(true);
    const unmark = await patch(adminsPerson.id, { doNotContact: false, was: { doNotContact: true } });
    expect([unmark.status, unmark.body.error]).toEqual([403, NOT_YOURS_TO_MARK]);
    expect((await card(adminsPerson.id)).doNotContact).toBe(true);
    expect((await patch(adminsPerson.id, { doNotContact: false, was: { doNotContact: true } }, admin.token)).body.doNotContact).toBe(false);

    // Its own: marked, unmarked, closed as stopped and deleted.
    expect((await patch(own.id, { doNotContact: true })).body.doNotContact).toBe(true);
    expect((await patch(own.id, { doNotContact: false, was: { doNotContact: true } })).body.doNotContact).toBe(false);
    expect((await stop(own.id)).body).toMatchObject({ doNotContact: true, stage: "closed" });
    expect((await remove(own.id)).status).toBe(204);
    // Already gone, or never there, is fine as before.
    expect((await remove(own.id)).status).toBe(204);
    expect((await remove(SOME_ID)).status).toBe(204);

    // An admin deletes anyone's.
    expect((await stop(colleagues.id, admin.token)).body.doNotContact).toBe(true);
    expect((await remove(colleagues.id, admin.token)).status).toBe(204);
    expect((await remove(adminsPerson.id, admin.token)).status).toBe(204);
    expect((await api.call(adminGetSalesCrm, { token: admin.token })).body.people).toEqual([]);
  });

  it("an admin's own sales calls are unchanged", async () => {
    const added = await addOne(admin.token);
    expect([added.status, added.body.people[0].ownerId]).toEqual([201, admin.userId]);
    const crm: SalesCrm = (await api.call(adminGetSalesCrm, { token: admin.token })).body;
    expect(crm.me).toBe(admin.userId);
  });
});

describe("granting it (docs/supabase-setup.md, \"Give someone the sales role\")", () => {
  // The section's two SQL blocks, as the owner pastes them into the SQL editor, for one address.
  const section = readFileSync(path.join(ROOT, "docs/supabase-setup.md"), "utf8").split("### Give someone the sales role")[1].split("\n### ")[0];
  const [grant, revoke] = [...section.matchAll(/```sql\n([\s\S]*?)```/g)].map(([, sql]) => sql);
  const forEmail = (sql: string, email: string) => sql.replaceAll("'someone@sheltuh.com.au'", `'${email}'`);
  const roleOf = async (userId: string) =>
    (await api.db.query<{ role: string | null }>(`select raw_app_meta_data ->> 'role' as role from auth.users where id = $1`, [userId]))[0].role;

  it("grants the role to a verified account with none that isn't deleted, and revokes only it; an admin is never touched", async () => {
    expect([grant, revoke].every(Boolean)).toBe(true);
    const someone = await api.signUp({ email: "New.Starter@sheltuh.test" });
    expect(await api.db.query(forEmail(grant, "new.starter@sheltuh.test"))).toEqual([{ id: someone.userId, email: "New.Starter@sheltuh.test", role: "sales" }]);
    expect(await roleOf(someone.userId)).toBe("sales");

    // An admin, and an account that hasn't verified its email: unchanged.
    expect(await api.db.query(forEmail(grant, "alex.kim@sheltuh.test"))).toEqual([]);
    expect(await roleOf(admin.userId)).toBe("admin");
    const unverified = await api.signUp({ email: "later@sheltuh.test", emailVerified: false });
    expect(await api.db.query(forEmail(grant, "later@sheltuh.test"))).toEqual([]);
    expect(await roleOf(unverified.userId)).toBeNull();
    // Nor a deleted one.
    const deleted = await api.signUp({ email: "gone@sheltuh.test" });
    await api.db.query(`update auth.users set deleted_at = now() where id = $1`, [deleted.userId]);
    expect(await api.db.query(forEmail(grant, "gone@sheltuh.test"))).toEqual([]);
    expect(await roleOf(deleted.userId)).toBeNull();

    expect(await api.db.query(forEmail(revoke, "alex.kim@sheltuh.test"))).toEqual([]);
    expect(await roleOf(admin.userId)).toBe("admin");
    expect(await api.db.query(forEmail(revoke, "new.starter@sheltuh.test"))).toEqual([{ id: someone.userId, email: "New.Starter@sheltuh.test" }]);
    expect(await roleOf(someone.userId)).toBeNull();
    // Their other app_metadata stays.
    await api.db.query(`update auth.users set raw_app_meta_data = '{"provider": "email"}'::jsonb where id = $1`, [someone.userId]);
    await api.db.query(forEmail(grant, "new.starter@sheltuh.test"));
    expect((await api.db.query<{ meta: unknown }>(`select raw_app_meta_data as meta from auth.users where id = $1`, [someone.userId]))[0].meta).toEqual({ provider: "email", role: "sales" });
  });
});
