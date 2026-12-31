import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminAnswerSalesFound, adminConnectSalesMailbox, adminStartSalesMailbox, runSalesMailCron } from "@/lib/server/handlers/sales-mail";
import type { SalesClaude } from "@/lib/server/sales-claude";
import { createSalesMail, GMAIL_SCOPE } from "@/lib/server/sales-mail";
import { CRON_SECRET, TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The Gmail link on a database that doesn't have 20261229000500_sales_pipeline.sql yet: it's still read, and a venue found in it stops nothing. */

const ENV = { SALES_GOOGLE_CLIENT_ID: "a", SALES_GOOGLE_CLIENT_SECRET: "b", SALES_MAIL_KEY: randomBytes(32).toString("base64") };
const SENT = [
  { id: "m1", to: "hall@venue.test", subject: "Your room" },
  { id: "m2", to: "kim@brew.test", subject: "Sponsoring our next event" },
];

const REPLY = { id: "m3", from: "sam@night.test" };

/** A mailbox with those two sent emails, and one answer to an earlier email. */
const google = (async (input: string) => {
  const url = new URL(input);
  if (url.pathname === "/token") return Response.json({ access_token: "access", refresh_token: "refresh", scope: GMAIL_SCOPE });
  if (url.pathname.endsWith("/profile")) return Response.json({ emailAddress: "sales@sheltuh.test" });
  if (url.pathname.endsWith("/messages")) {
    const q = url.searchParams.get("q") ?? "";
    if (q.includes("in:sent")) return Response.json({ messages: (q.includes(REPLY.from) ? [{ id: "m0" }] : SENT).map(({ id }) => ({ id })) });
    return Response.json({ messages: q.includes(REPLY.from) ? [{ id: REPLY.id }] : [] });
  }
  const mail = [...SENT, { id: "m0", to: REPLY.from, subject: "Hi" }, { ...REPLY, to: "sales@sheltuh.test", subject: "Re: Hi" }].find(({ id }) => url.pathname.endsWith(`/messages/${id}`));
  if (!mail) return Response.json({}, { status: 404 });
  const answer = mail.id === REPLY.id;
  const headers = { From: answer ? REPLY.from : "sales@sheltuh.test", To: mail.to, Subject: mail.subject, "Message-ID": `<${mail.id}@mail.test>` };
  return Response.json({
    labelIds: [answer ? "INBOX" : "SENT"],
    internalDate: String(Date.now() - (mail.id === "m0" ? 48 : 1) * 3_600_000),
    snippet: "Hello",
    payload: { mimeType: "text/plain", body: { data: Buffer.from(answer ? "Please stop" : "").toString("base64url") }, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) },
  });
}) as unknown as typeof fetch;

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string; userId: string };

beforeAll(async () => {
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  const testDb = await createTestDb({ without: ["20261229000500_sales_pipeline.sql", "20261230000200_sales_event_cycle.sql", "20261231000060_sales_named_emails.sql", "20270106000000_sales_people_history.sql"] });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  api.salesMail = createSalesMail(ENV, google);
  api.salesClaude = {
    sortReply: vi.fn<SalesClaude["sortReply"]>().mockResolvedValue({ label: "stop", summary: "No more emails" }),
    findSales: async (mails) => mails.map(({ subject }) => ({ track: subject === "Your room" ? "venue" : "sponsor", org: "", summary: "" })),
  };
}, 120_000);
afterAll(() => {
  vi.restoreAllMocks();
});

const found = () => api.db.query<{ id: string; email: string; track: string }>(`select address_hash as id, email, track from private.sales_found where state = 'offered' order by email`);
const answer = (foundId: string, track: string | null) => api.call(adminAnswerSalesFound, { token: admin.token, method: "POST", params: { foundId }, body: { track } });

describe("before the migration", () => {
  it("a venue is offered as a sponsor, a reply is logged and sorted, and the mailbox's run doesn't fail", async () => {
    // Added by the admin who links the mailbox: only then is it searched for them (searchedIn, lib/server/sales-sync.ts).
    await api.db.query(`insert into private.sales_people (track, email, created_by) values ('host', $1, $2)`, [REPLY.from, admin.userId]);
    const { url } = (await api.call(adminStartSalesMailbox, { token: admin.token, method: "POST" })).body;
    const state = new URL(url).searchParams.get("state");
    expect((await api.call(adminConnectSalesMailbox, { token: admin.token, method: "POST", body: { code: "c", state } })).status).toBe(201);
    api.deferred.length = 0;
    const run = await api.call(runSalesMailCron, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    expect([run.status, run.body]).toMatchObject([200, { mailboxes: 1, failed: 0, found: 2, sorted: 1 }]);
    expect(await api.db.query(`select kind, note from private.sales_log where kind = 'reply'`)).toEqual([{ kind: "reply", note: "Asked for no more emails: No more emails" }]);
    expect(await api.db.query(`select do_not_contact from private.sales_people`)).toEqual([{ do_not_contact: true }]);
    expect(await found()).toMatchObject([{ email: "hall@venue.test", track: "sponsor" }, { email: "kim@brew.test", track: "sponsor" }]);
  });

  it("adding one as a venue says the database has to be updated, and keeps the offer; another track works", async () => {
    const [hall, brew] = await found();
    const refused = await answer(hall.id, "venue");
    expect([refused.status, refused.body.error]).toEqual([503, "Sales can’t be used until the database is updated."]);
    expect(await found()).toHaveLength(2);
    expect((await answer(brew.id, "sponsor")).status).toBe(204);
    await applyMissing();
    expect((await answer(hall.id, "venue")).status).toBe(204);
    expect(await api.db.query(`select email, track from private.sales_people order by email`)).toEqual([
      { email: "hall@venue.test", track: "venue" },
      { email: "kim@brew.test", track: "sponsor" },
      { email: REPLY.from, track: "host" },
    ]);
  });
});
