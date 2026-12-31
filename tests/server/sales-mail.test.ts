import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, salesDay, type SalesBoard, type SalesPerson, type SalesRecord } from "@/lib/sales";
import { adminAddSalesPeople, adminDeleteSalesLog, adminDeleteSalesPerson, adminGetSales, adminLogSales, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesCrm, adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { adminAddSalesEmail } from "@/lib/server/handlers/sales-emails";
import {
  adminAnswerSalesFound,
  adminConnectSalesMailbox,
  adminDisconnectSalesMailbox,
  adminStartSalesMailbox,
  runSalesMailCron,
} from "@/lib/server/handlers/sales-mail";
import { SalesClaudeError, type SalesClaude } from "@/lib/server/sales-claude";
import { createSalesMail, GMAIL_SCOPE } from "@/lib/server/sales-mail";
import { CRON_SECRET, TestApi } from "./helpers/api";
import { approvedOrganiser, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

const reports = vi.hoisted(() => ({ reportOpsNotice: vi.fn() }));
vi.mock("@/lib/server/monitoring", async (importActual) => ({ ...(await importActual<typeof import("@/lib/server/monitoring")>()), ...reports }));

/** The sales tracker reading Gmail (docs/architecture.md, "Sales tracker: Gmail"), against a pretend Google and Claude. */

const ENV = { SALES_GOOGLE_CLIENT_ID: "client", SALES_GOOGLE_CLIENT_SECRET: "client-secret", SALES_MAIL_KEY: randomBytes(32).toString("base64") };
const US = "sales@sheltuh.test";
const HOUR = 3_600_000;

interface Mail {
  id: string;
  from: string;
  to: string;
  at: number;
  text?: string;
  subject?: string;
  sent?: boolean;
  headers?: Record<string, string>;
}

/** Just enough Google: sign-in, and a mailbox whose search matches addresses, `in:sent`, mailer-daemon, `after:` and `before:`, a page at a time. */
class FakeGoogle {
  mails: Mail[] = [];
  address = US;
  scope = GMAIL_SCOPE;
  revokedToken = false;
  down = false;
  cantRevoke = false;
  /** Gmail refuses the access token it has just been given. */
  unauthorised = false;
  /** Emails that can't be read: Gmail answers with this status. */
  readonly broken = new Map<string, number>();
  /** How long reading one email takes, on a pretend clock. */
  slowMs = 0;
  readonly calls: { url: string; method: string; body: string }[] = [];

  fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    this.calls.push({ url: input, method: init.method ?? "GET", body: String(init.body ?? "") });
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    if (url.pathname === "/token") {
      if (this.revokedToken) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "access", refresh_token: "refresh-secret", scope: this.scope });
    }
    if (url.pathname === "/revoke") return this.cantRevoke ? json({}, 500) : json({});
    if (this.down) return json({ error: "private words" }, 503);
    if (this.unauthorised) return json({ error: "private words" }, 401);
    if (url.pathname.endsWith("/profile")) return json({ emailAddress: this.address });
    if (url.pathname.endsWith("/messages")) {
      const q = url.searchParams.get("q") ?? "";
      const after = Number(/after:(\d+)/.exec(q)?.[1]) * 1000;
      const before = Number(/before:(\d+)/.exec(q)?.[1] ?? Infinity) * 1000;
      const who = [...q.matchAll(/from:"([^"]+)"/g)].map((m) => m[1]);
      const found = this.mails.filter((mail) => {
        if (mail.at < after || mail.at >= before) return false;
        if (q.includes("in:sent")) return mail.sent;
        if (q.includes("from:mailer-daemon")) return mail.from.includes("mailer-daemon");
        return who.some((address) => `${mail.from} ${mail.to}`.toLowerCase().includes(address));
      });
      const from = Number(url.searchParams.get("pageToken") ?? 0);
      const to = from + Math.min(500, Number(url.searchParams.get("maxResults") ?? 100));
      return json({
        messages: found.sort((a, b) => b.at - a.at).slice(from, to).map(({ id }) => ({ id })),
        ...(to < found.length && { nextPageToken: String(to) }),
      });
    }
    if (this.slowMs) vi.setSystemTime(Date.now() + this.slowMs);
    const mail = this.mails.find(({ id }) => url.pathname.endsWith(`/messages/${id}`));
    if (!mail) return json({}, 404);
    if (this.broken.has(mail.id)) return json({ error: "private words" }, this.broken.get(mail.id));
    return json({
      labelIds: mail.sent ? ["SENT"] : ["INBOX"],
      internalDate: String(mail.at),
      snippet: (mail.text ?? "").slice(0, 100),
      payload: {
        mimeType: "text/plain",
        body: { data: Buffer.from(mail.text ?? "").toString("base64url") },
        headers: Object.entries({ From: mail.from, To: mail.to, Subject: mail.subject ?? "Hi", "Message-ID": `<${mail.id}@mail.test>`, ...mail.headers }).map(
          ([name, value]) => ({ name, value }),
        ),
      },
    });
  }) as unknown as typeof fetch;
}

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let google: FakeGoogle;
let claude: { sortReply: ReturnType<typeof vi.fn<SalesClaude["sortReply"]>>; findSales: ReturnType<typeof vi.fn<SalesClaude["findSales"]>> };
let errors: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  reports.reportOpsNotice.mockReset().mockResolvedValue(undefined);
  google = new FakeGoogle();
  api.salesMail = createSalesMail(ENV, google.fetch);
  claude = {
    sortReply: vi.fn<SalesClaude["sortReply"]>().mockResolvedValue({ label: "question", summary: "Asked how fast payouts are" }),
    findSales: vi.fn<SalesClaude["findSales"]>().mockImplementation(async (mails) => mails.map(() => null)),
  };
  api.salesClaude = claude;
  admin = await signUpAdmin(api);
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  errors.mockRestore();
});

const as = () => ({ token: admin.token });
const board = async (): Promise<SalesBoard> => (await api.call(adminGetSales, as())).body;
const add = async (email: string, extra = {}): Promise<SalesPerson> =>
  (await api.call(adminAddSalesPeople, { ...as(), method: "POST", body: { people: [{ track: "host", org: "Night Market", email, ...extra }] } })).body.people[0];
const start = async () => new URL((await api.call(adminStartSalesMailbox, { ...as(), method: "POST" })).body.url);
const finish = (state: string, token = admin.token) => api.call(adminConnectSalesMailbox, { token, method: "POST", body: { code: "a-code", state } });
async function connect() {
  const res = await finish((await start()).searchParams.get("state")!);
  expect(res.status).toBe(201);
  api.deferred.length = 0;
}
const run = async () => {
  const res = await api.call(runSalesMailCron, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  expect(res.status).toBe(200);
  return res.body;
};
let made = 0;
const theirs = (from: string, at: number, extra: Partial<Mail> = {}): Mail => ({ id: `m${++made}`, from, to: US, at, text: "How fast are payouts?", ...extra });
/** Something this mailbox wrote to them long before, so that what they write is read. */
const wroteTo = (...to: string[]): Mail[] => to.map((address) => ours(address, Date.now() - 400 * 24 * HOUR));
const ours = (to: string, at: number, extra: Partial<Mail> = {}): Mail => ({ id: `m${++made}`, from: US, to, at, sent: true, text: "Sell your tickets with us", ...extra });

describe("linking a mailbox", () => {
  it("is admins only, and off until it's set up", async () => {
    const member = await api.signUp();
    const calls = [
      [adminStartSalesMailbox, { method: "POST" }],
      [adminConnectSalesMailbox, { method: "POST", body: { code: "c", state: "s" } }],
      [adminDisconnectSalesMailbox, { method: "DELETE", params: { mailboxId: "x" } }],
      [adminAnswerSalesFound, { method: "POST", params: { foundId: "x" }, body: { track: null } }],
    ] as const;
    for (const [handler, options] of calls) {
      expect((await api.call(handler as typeof adminGetSales, { ...options, token: member.token } as never)).status).toBe(403);
      expect((await api.call(handler as typeof adminGetSales, options as never)).status).toBe(401);
    }
    expect((await api.call(runSalesMailCron, {})).status).toBe(401);

    api.salesMail = undefined;
    expect((await board()).mail).toBeUndefined();
    expect((await api.call(adminStartSalesMailbox, { ...as(), method: "POST" })).status).toBe(503);
    expect(await run()).toMatchObject({ mailboxes: 0 });
    expect(google.calls).toEqual([]);
  });

  it("asks Google to read only, and keeps the token encrypted", async () => {
    const url = await start();
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/gmail.readonly");
    expect(url.searchParams.get("redirect_uri")).toBe("https://sheltuh.test/admin/sales/connected");
    expect((await finish(url.searchParams.get("state")!)).status).toBe(201);
    const [row] = await api.db.query<{ email: string; refresh_token_encrypted: string }>(`select * from private.sales_mailboxes`);
    expect(row.email).toBe(US);
    expect(row.refresh_token_encrypted).not.toContain("refresh-secret");
    expect(JSON.stringify(await board())).not.toContain(row.refresh_token_encrypted);
    expect((await board()).mail).toMatchObject({ sorting: true, mailboxes: [{ email: US, problem: null }] });
  });

  it("refuses another admin's link, a changed or old one, another domain, and one without permission", async () => {
    const state = (await start()).searchParams.get("state")!;
    const other = await signUpAdmin(api);
    expect((await finish(state, other.token)).status).toBe(400);
    expect((await finish(`${state}x`)).status).toBe(400);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
    expect((await finish(state)).status).toBe(400);
    vi.useRealTimers();
    expect(google.calls).toEqual([]);

    google.scope = "openid";
    expect((await finish((await start()).searchParams.get("state")!)).body.error).toContain("permission");
    google.scope = GMAIL_SCOPE;
    google.address = "someone@gmail.test";
    expect((await finish((await start()).searchParams.get("state")!)).body.error).toContain("@sheltuh.test");
    expect(google.calls.at(-1)!.url).toContain("/revoke");
    expect((await board()).mail!.mailboxes).toEqual([]);
  });

  it("disconnecting takes back Google's permission and keeps what was logged", async () => {
    const person = await add("hi@night.test");
    google.mails = [ours("hi@night.test", Date.now() - HOUR)];
    await connect();
    await run();
    const [box] = (await board()).mail!.mailboxes;
    expect((await api.call(adminDisconnectSalesMailbox, { ...as(), method: "DELETE", params: { mailboxId: box.id } })).body).toEqual({ revoked: true });
    expect(google.calls.at(-1)).toMatchObject({ method: "POST", body: "token=refresh-secret" });
    expect(await board()).toMatchObject({ mail: { mailboxes: [] }, log: [{ personId: person.id, kind: "email" }] });
  });

  it("the sales role links its own mailbox and disconnects only that one; an admin disconnects any", async () => {
    const sales = await api.signUp({ sales: true });
    const salesBoard = async (): Promise<SalesBoard> => (await api.call(adminGetSales, { token: sales.token })).body;
    // The admin's mailbox, then the sales role's own, each through Google's page as whoever started it.
    await connect();
    google.address = "dana@sheltuh.test";
    const started = new URL((await api.call(adminStartSalesMailbox, { token: sales.token, method: "POST" })).body.url);
    expect((await finish(started.searchParams.get("state")!, sales.token)).status).toBe(201);
    api.deferred.length = 0;
    const boxes = (await salesBoard()).mail!.mailboxes;
    const theirs = boxes.find(({ email }) => email === US)!;
    const own = boxes.find(({ email }) => email === "dana@sheltuh.test")!;
    expect([theirs.connectedBy, own.connectedBy]).toEqual([admin.userId, sales.userId]);

    const disconnect = (mailboxId: string, token: string) => api.call(adminDisconnectSalesMailbox, { token, method: "DELETE", params: { mailboxId } });
    const revokes = () => google.calls.filter(({ url }) => url.includes("/revoke")).length;
    const before = revokes();
    expect((await disconnect(theirs.id, sales.token)).status).toBe(404);
    expect(revokes()).toBe(before);
    expect((await salesBoard()).mail!.mailboxes.map(({ email }) => email)).toEqual(["dana@sheltuh.test", US].sort());

    expect((await disconnect(own.id, sales.token)).body).toEqual({ revoked: true });
    // Already gone is fine, for either.
    expect((await disconnect(own.id, sales.token)).body).toEqual({ revoked: true });
    expect((await salesBoard()).mail!.mailboxes.map(({ email }) => email)).toEqual([US]);

    // An admin disconnects the sales role's too.
    google.address = "dana@sheltuh.test";
    expect((await finish(new URL((await api.call(adminStartSalesMailbox, { token: sales.token, method: "POST" })).body.url).searchParams.get("state")!, sales.token)).status).toBe(201);
    api.deferred.length = 0;
    const again = (await board()).mail!.mailboxes.find(({ email }) => email === "dana@sheltuh.test")!;
    expect((await disconnect(again.id, admin.token)).body).toEqual({ revoked: true });
    expect((await disconnect(theirs.id, admin.token)).body).toEqual({ revoked: true });
    expect((await board()).mail!.mailboxes).toEqual([]);
  });
});

describe("reading emails", () => {
  it("logs what we sent and what came back, once, and has Claude sum up the reply", async () => {
    const person = await add("hi@night.test");
    google.mails = [
      ours("Night Market <hi@night.test>", Date.now() - 3 * HOUR),
      theirs('"Sam" <Hi@Night.test>', Date.now() - 2 * HOUR, { text: "How fast are payouts?\n\nOn Fri, 25 Dec 2026 at 7:00 pm, Us <us@x.test> wrote:\n> Sell your tickets" }),
      // Gmail's search also finds these: another sender whose name is the address, and a longer address.
      theirs('"hi@night.test" <other@else.test>', Date.now() - HOUR),
      theirs("shi@night.test", Date.now() - HOUR),
    ];
    await connect();
    expect(await run()).toMatchObject({ mailboxes: 1, logged: 2, sorted: 1, failed: 0 });
    expect(await run()).toMatchObject({ logged: 0, sorted: 0 });
    const now = await board();
    expect(now.people[0]).toMatchObject({ id: person.id, stage: "talking" });
    expect(now.log.map(({ kind, note }) => [kind, note])).toEqual([["email", ""], ["reply", "Has a question: Asked how fast payouts are"]]);
    expect(claude.sortReply).toHaveBeenCalledExactlyOnceWith("How fast are payouts?");
    const stored = JSON.stringify(await api.db.query(`select * from private.sales_log`));
    expect(stored).not.toContain("How fast are payouts?");
  });

  it("the same email in two mailboxes is one entry", async () => {
    await add("hi@night.test");
    google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR)];
    await connect();
    google.address = "second@sheltuh.test";
    await connect();
    expect(await run()).toMatchObject({ mailboxes: 2, logged: 1 });
  });

  it("an email logged by hand isn't counted twice, whichever comes first", async () => {
    const person = await add("hi@night.test");
    const byHand = (note = "") => api.call(adminLogSales, { ...as(), method: "POST", params: { personId: person.id }, body: { kind: "email", note } });
    await byHand("Sent the short one");
    google.mails = [ours("hi@night.test", Date.now() - 60_000)];
    await connect();
    await run();
    expect((await board()).log).toMatchObject([{ kind: "email", note: "Sent the short one" }]);
    expect((await byHand()).status).toBe(201);
    expect((await board()).log).toHaveLength(1);
  });

  it("one removed by an admin doesn't come back, nor someone deleted", async () => {
    const person = await add("hi@night.test");
    google.mails = [ours("hi@night.test", Date.now() - HOUR)];
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "host", org: "", summary: "" })));
    await connect();
    await run();
    await api.call(adminDeleteSalesLog, { ...as(), method: "DELETE", params: { entryId: (await board()).log[0].id } });
    await run();
    expect((await board()).log).toEqual([]);
    await api.call(adminDeleteSalesPerson, { ...as(), method: "DELETE", params: { personId: person.id } });
    await api.db.query(`update private.sales_mailboxes set searched_at = null`);
    await run();
    expect(await board()).toMatchObject({ people: [], mail: { found: [] } });
  });

  it("automatic replies and bounces aren't replies; asking to stop marks do not contact", async () => {
    const away = await add("away@night.test");
    const gone = await add("gone@night.test", { org: "Gone" });
    const stop = await add("stop@night.test", { org: "Stop" });
    const sent = Date.now() - 3 * HOUR;
    google.mails = [
      ...["away", "gone", "stop"].map((name) => ours(`${name}@night.test`, sent)),
      theirs("away@night.test", sent + HOUR, { headers: { "Auto-Submitted": "auto-replied" } }),
      theirs("Mail <mailer-daemon@googlemail.com>", sent + HOUR, { headers: { "X-Failed-Recipients": "gone@night.test", "Auto-Submitted": "auto-replied" } }),
      theirs("stop@night.test", sent + HOUR, { text: "Please take me off your list" }),
    ];
    claude.sortReply.mockResolvedValue({ label: "stop", summary: "Wants no more emails" });
    await connect();
    await run();
    const people = new Map((await board()).people.map((p) => [p.id, p]));
    expect(people.get(away.id)).toMatchObject({ stage: "contacted", doNotContact: false });
    expect(people.get(gone.id)).toMatchObject({ stage: "contacted", nextStep: "Their email bounced. Find another address" });
    expect(people.get(stop.id)).toMatchObject({ doNotContact: true });
    expect(claude.sortReply).toHaveBeenCalledOnce();
  });

  it("someone closed who writes back is open again, and a date set after an old email stays", async () => {
    const closed = await add("closed@night.test");
    const dated = await add("dated@night.test", { org: "Dated" });
    const change = (id: string, body: object) => api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: id }, body });
    await change(closed.id, { stage: "closed", closeReason: "no_fit" });
    await change(dated.id, { nextDate: "2027-02-01", nextStep: "Call" });
    google.mails = [...wroteTo("closed@night.test"), theirs("closed@night.test", Date.now() + 1000), ours("dated@night.test", Date.now() - HOUR)];
    await connect();
    await run();
    const people = new Map((await board()).people.map((p) => [p.id, p]));
    expect(people.get(closed.id)!.stage).toBe("talking");
    expect(people.get(dated.id)).toMatchObject({ stage: "contacted", nextDate: "2027-02-01", nextStep: "Call" });
  });

  it("a changed address is read from the start", async () => {
    const person = await add("old@night.test");
    google.mails = [ours("new@night.test", Date.now() - 48 * HOUR)];
    await connect();
    await run();
    expect((await board()).log).toEqual([]);
    await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: person.id }, body: { email: "new@night.test" } });
    await run();
    expect((await board()).log).toHaveLength(1);
  });
});

describe("a reply from someone closed that turns out to be automatic", () => {
  const FROM = "closed@night.test";
  const change = (personId: string, body: object) => api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId }, body });
  const record = async (personId: string): Promise<SalesRecord> => (await api.call(adminGetSalesPerson, { ...as(), params: { personId } })).body;
  const updatedAt = async (id: string) => (await api.db.query<{ at: string }>(`select updated_at::text as at from private.sales_people where id = $1`, [id]))[0].at;
  /** Closed two days ago as "not now", with a reminder. */
  async function closed() {
    const { id } = await add(FROM);
    const asked = await change(id, { stage: "closed", closeReason: "not_now", closeNote: "After summer", askAgainOn: addDays(salesDay(Date.now()), 60) });
    expect(asked.status).toBe(200);
    expect((await change(id, { nextStep: "Send the new prices", nextDate: addDays(salesDay(Date.now()), 30) })).status).toBe(200);
    await api.db.query(`update private.sales_moves set moved_at = now() - interval '2 days' where person_id = $1`, [id]);
    await api.db.query(`update private.sales_people set updated_at = now() - interval '2 days' where id = $1`, [id]);
    google.mails = wroteTo(FROM);
    await connect();
    await run();
    return { id, before: await record(id), at: await updatedAt(id) };
  }
  const away = () => claude.sortReply.mockResolvedValue({ label: "automatic", summary: "Away until Monday" });
  const claudeDown = () => claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_529"));

  it("leaves them closed exactly as they were, and a real one still opens them", async () => {
    const { id, before, at } = await closed();
    expect(before.person).toMatchObject({ stage: "closed", closeReason: "not_now", closeNote: "After summer", nextStep: "Send the new prices" });
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2));
    away();
    await run();
    const after = await record(id);
    expect(after.person).toEqual(before.person);
    expect(after.moves).toEqual(before.moves);
    expect(after.log.at(-1)).toMatchObject({ kind: "note", note: "Automatic reply: Away until Monday" });
    expect(await updatedAt(id)).toBe(at);

    // Sent before the automatic one, but read after it.
    claude.sortReply.mockResolvedValue({ label: "interested", summary: "Wants to start" });
    google.mails.push(theirs(FROM, Date.now() - 0.75 * HOUR));
    await run();
    expect((await record(id)).person).toMatchObject({ stage: "talking", closeReason: "", askAgainOn: null, activity: { replied: true } });
  });

  it("opens them while Claude is down, and closes them again once it has sorted it", async () => {
    const { id, before } = await closed();
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2));
    claudeDown();
    await run();
    expect((await record(id)).person).toMatchObject({ stage: "talking", nextDate: null, askAgainOn: null });
    // A second one meanwhile.
    google.mails.push(theirs(FROM, Date.now() - HOUR / 4));
    await run();
    // Notes aren't a change of where they are.
    await change(id, { notes: "Prefers email" });
    away();
    await run();
    const after = await record(id);
    expect(after.person).toEqual({ ...before.person, notes: "Prefers email" });
    expect(after.moves).toEqual(before.moves);
  });

  it("a real one sent between two automatic ones, read after both, still opens them", async () => {
    const { id, before, at } = await closed();
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2), theirs(FROM, Date.now() - HOUR / 4));
    away();
    await run();
    expect((await record(id)).person).toEqual(before.person);
    expect(await updatedAt(id)).toBe(at);
    claude.sortReply.mockResolvedValue({ label: "interested", summary: "Wants to start" });
    google.mails.push(theirs(FROM, Date.now() - HOUR / 3));
    await run();
    expect((await record(id)).person).toMatchObject({ stage: "talking", activity: { replied: true } });
  });

  it("what we sent them in between still counts, as it does for anyone closed", async () => {
    const { id, before } = await closed();
    const sent = Date.now() - HOUR / 3;
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2), ours(FROM, sent), theirs(FROM, Date.now() - HOUR / 4));
    away();
    await run();
    const { person, moves } = await record(id);
    expect([person.stage, person.askAgainOn, moves]).toEqual(["closed", before.person.askAgainOn, before.moves]);
    expect(Date.parse(await updatedAt(id))).toBe(sent);
  });

  it("stays open when another reply is a real one, whichever is sorted first", async () => {
    const { id } = await closed();
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2, { text: "I am away" }), theirs(FROM, Date.now() - HOUR / 4, { text: "Tell me more" }));
    claude.sortReply.mockImplementation(async (text) => (text.includes("away") ? { label: "automatic", summary: "Away" } : { label: "question", summary: "Wants more" }));
    await run();
    expect((await record(id)).person).toMatchObject({ stage: "talking", activity: { replied: true } });
  });

  it.each([
    ["a call before the day they said", "call", false, "closed"],
    ["a call on the day they said", "call", true, "contacted"],
    ["a meeting", "meeting", false, "talking"],
    ["a reply", "reply", false, "talking"],
  ])("%s logged in between counts as it does for anyone closed", async (_what, kind, due, stage) => {
    const { id } = await closed();
    if (due) await api.db.query(`update private.sales_people set ask_again_on = (now() at time zone 'Australia/Melbourne')::date where id = $1`, [id]);
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2));
    claudeDown();
    await run();
    const logged = await api.call(adminLogSales, { ...as(), method: "POST", params: { personId: id }, body: { kind, note: "Spoke about March" } });
    expect(logged.status).toBe(201);
    away();
    await run();
    expect((await record(id)).person.stage).toBe(stage);
  });

  it.each([
    ["moved them", { stage: "talking", step: "agreed" }],
    ["set a reminder", { nextStep: "Ring them", nextDate: "2027-05-01" }],
    ["closed them for another reason", { stage: "closed", closeReason: "no_fit" }],
    ["marked them contacted", { stage: "contacted" }],
  ])("an admin who %s in between wins", async (_what, body) => {
    const { id } = await closed();
    google.mails.push(theirs(FROM, Date.now() - HOUR / 2));
    claudeDown();
    await run();
    const changed = await change(id, body);
    expect([changed.status, changed.body]).toMatchObject([200, body]);
    away();
    await run();
    const { person } = await record(id);
    // Only a reminder on someone still just talking: they go back to Contacted, as anyone does, and keep it.
    const stage = "nextStep" in body ? "contacted" : body.stage;
    expect(person).toMatchObject({ ...body, stage, askAgainOn: null });
  });
});

describe("replies Claude isn't given", () => {
  const reply = async (email: string, text: string) => {
    google.mails.push(...wroteTo(email), theirs(email, Date.now() - HOUR / 2, { text }));
  };

  it("someone linked to an account, at whatever address", async () => {
    const { organiserId } = await approvedOrganiser(api, admin);
    const { id } = await add("sam@night.test");
    const linked = await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: id }, body: { organiserId, was: { organiserId: null } } });
    expect(linked.status).toBe(200);
    await reply("sam@night.test", "Jo Smith says her order never arrived");
    await connect();
    await run();
    expect((await board()).log.filter(({ kind }) => kind === "reply")).toHaveLength(1);
    expect(claude.sortReply).not.toHaveBeenCalled();
    expect(google.calls.filter(({ url }) => url.includes("format=full"))).toEqual([]);
  });

  it("nor someone linked, or marked, while the run was on its way to theirs", async () => {
    const { organiserId } = await approvedOrganiser(api, admin);
    const [linked, marked] = [await add("a@night.test"), await add("b@night.test", { org: "B" })];
    await reply("a@night.test", "One");
    await reply("b@night.test", "Two");
    await connect();
    const db = api.db;
    api = new TestApi({
      query: async <T,>(text: string, params?: unknown[], options?: Parameters<typeof db.query>[2]) => {
        const rows = await db.query<T>(text, params, options);
        if (text.includes("select l.id, l.gmail_id")) {
          expect(rows).toHaveLength(2);
          await db.query(`update private.sales_people set organiser_id = $2 where id = $1`, [linked.id, organiserId]);
          await db.query(`update private.sales_people set do_not_contact = true where id = $1`, [marked.id]);
        }
        return rows;
      },
    });
    api.salesMail = createSalesMail(ENV, google.fetch);
    api.salesClaude = claude;
    await run();
    api = new TestApi(db);
    expect(claude.sortReply).not.toHaveBeenCalled();
  });
});

describe("asking us to stop, while the reply is being read", () => {
  const FROM = "stop@night.test";
  const people = () => api.db.query(`select email, do_not_contact from private.sales_people order by email`);
  /** They write "stop", and `during` happens while Claude reads it. */
  async function reads(during: (personId: string) => Promise<unknown>) {
    const { id } = await add(FROM);
    google.mails = [...wroteTo(FROM), theirs(FROM, Date.now() - HOUR, { text: "Please stop emailing me" })];
    claude.sortReply.mockImplementation(async () => {
      await during(id);
      return { label: "stop", summary: "Asked for no more emails" };
    });
    await connect();
    await run();
    expect(claude.sortReply).toHaveBeenCalledOnce();
    const again = await api.call(adminAddSalesPeople, { ...as(), method: "POST", body: { people: [{ track: "host", email: FROM }] } });
    return { status: again.status, skipped: again.body.skipped };
  }
  const change = (id: string, body: object) => api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: id }, body });
  const remove = (id: string) => api.call(adminDeleteSalesPerson, { ...as(), method: "DELETE", params: { personId: id } });

  it("they're deleted: the address is remembered", async () => {
    expect(await reads(remove)).toEqual({ status: 409, skipped: undefined });
    expect(await people()).toEqual([]);
  });

  it.each([[1, 0], [2, 1]])("a stop the database ended as a deadlock is tried once more (ended %i×, mailboxes failed: %i)", async (times, failed) => {
    const db = api.db;
    const { id } = await add(FROM);
    google.mails = [...wroteTo(FROM), theirs(FROM, Date.now() - HOUR, { text: "Please stop emailing me" })];
    claude.sortReply.mockImplementation(async () => {
      await db.query(`update private.sales_people set email = 'new@night.test' where id = $1`, [id]);
      return { label: "stop", summary: "Asked for no more emails" };
    });
    await connect();
    let tries = 0;
    api = new TestApi({
      query: async <T,>(text: string, params?: unknown[], options?: Parameters<typeof db.query>[2]) => {
        if (text.includes("stop_sales_address") && ++tries <= times) throw Object.assign(new Error("deadlock detected"), { code: "40P01" });
        return db.query<T>(text, params, options);
      },
    });
    api.salesMail = createSalesMail(ENV, google.fetch);
    api.salesClaude = claude;
    const result = await run();
    api = new TestApi(db);
    expect([tries, result.failed]).toEqual([2, failed]);
    const kept = await db.query(`select 1 from private.sales_found where stopped and address_hash = private.sales_address_hash($1)`, [FROM]);
    expect([await people(), kept.length]).toEqual([[{ email: "new@night.test", do_not_contact: failed === 0 }], 1 - failed]);
  });

  it("they're given another address: they're marked, and the one that wrote is remembered", async () => {
    expect(await reads((id) => change(id, { email: "new@night.test" }))).toEqual({ status: 409, skipped: undefined });
    expect(await people()).toEqual([{ email: "new@night.test", do_not_contact: true }]);
  });

  it("they're deleted and added again: the new one is marked", async () => {
    const again = await reads(async (id) => {
      await remove(id);
      await add(FROM);
    });
    expect(again).toEqual({ status: 201, skipped: 1 });
    expect(await people()).toEqual([{ email: FROM, do_not_contact: true }]);
  });
});

describe("one inbox written two ways", () => {
  it("isn't offered when the person is in the tracker, and can't be added from an offer", async () => {
    google.mails = [ours("sam.lee@gmail.com", Date.now() - HOUR)];
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "host", org: "Night", summary: "" })));
    await connect();
    await run();
    const [{ id }] = (await board()).mail!.found;
    const person = await add("samlee@gmail.com");
    await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: person.id }, body: { doNotContact: true } });
    expect((await board()).mail!.found).toEqual([]);
    expect((await api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId: id }, body: { track: "host" } })).status).toBe(204);
    expect((await board()).people.map(({ email }) => email)).toEqual(["samlee@gmail.com"]);
  });
});

describe("when something is down", () => {
  it("a reply Claude can't sort is still logged, and given up on after three tries", async () => {
    await add("hi@night.test");
    google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR)];
    claude.sortReply.mockRejectedValue(new Error("private words"));
    await connect();
    for (let i = 0; i < 5; i += 1) expect(await run()).toMatchObject({ failed: 0 });
    expect(claude.sortReply).toHaveBeenCalledTimes(3);
    expect(await board()).toMatchObject({ people: [{ stage: "talking" }], log: [{ kind: "reply", note: "" }] });
    expect(JSON.stringify(errors.mock.calls)).not.toContain("private words");
  });

  it("Gmail down is tried again; a mailbox Google refuses waits to be linked again", async () => {
    await add("hi@night.test");
    google.mails = [ours("hi@night.test", Date.now() - HOUR)];
    await connect();
    google.down = true;
    expect(await run()).toMatchObject({ failed: 1 });
    expect((await board()).mail!.mailboxes[0].problem).toBe("failed");
    google.down = false;
    expect(await run()).toMatchObject({ failed: 0, logged: 1 });
    expect((await board()).mail!.mailboxes[0].problem).toBeNull();

    google.revokedToken = true;
    await run();
    expect((await board()).mail!.mailboxes[0].problem).toBe("reconnect");
    expect(await run()).toMatchObject({ mailboxes: 0 });
    google.revokedToken = false;
    await connect();
    expect(await run()).toMatchObject({ mailboxes: 1, failed: 0 });
    const logged = JSON.stringify(errors.mock.calls);
    for (const secret of [US, "hi@night.test", "refresh-secret", "private words"]) expect(logged).not.toContain(secret);
  });

  it("a mailbox another run holds is left alone", async () => {
    await connect();
    await api.db.query(`update private.sales_mailboxes set leased_until = now() + interval '1 minute'`);
    expect(await run()).toMatchObject({ mailboxes: 0 });
  });
});

describe("someone's other addresses", () => {
  const other = (personId: string, email: string, label = "") =>
    api.call(adminAddSalesEmail, { ...as(), method: "POST", params: { personId }, body: { email, label } });
  const entries = async () => (await board()).log.map(({ personId, kind }) => `${personId} ${kind}`);

  it("what we send to any of them, and what comes back from any, is theirs, and an email to two of them is one", async () => {
    const person = await add("sam@night.test");
    await other(person.id, "jo@night.test", "Manager");
    google.mails = [
      ours("Jo <jo@night.test>", Date.now() - 4 * HOUR),
      theirs("jo@night.test", Date.now() - 3 * HOUR),
      ours("sam@night.test, jo@night.test", Date.now() - 2 * HOUR),
    ];
    await connect();
    expect(await run()).toMatchObject({ logged: 3, sorted: 1, failed: 0 });
    expect(await entries()).toEqual([`${person.id} email`, `${person.id} reply`, `${person.id} email`]);
    expect((await board()).people[0].stage).toBe("talking");
  });

  it("an answer from one we never wrote to counts when we wrote to another of theirs", async () => {
    const person = await add("sam@night.test");
    await other(person.id, "jo@night.test");
    google.mails = [...wroteTo("sam@night.test"), theirs("jo@night.test", Date.now() - HOUR)];
    await connect();
    await run();
    expect((await entries()).filter((entry) => entry.endsWith("reply"))).toEqual([`${person.id} reply`]);
  });

  it("one added later is read from the start", async () => {
    const person = await add("sam@night.test");
    google.mails = [ours("jo@night.test", Date.now() - 48 * HOUR)];
    await connect();
    await run();
    expect(await entries()).toEqual([]);
    await other(person.id, "jo@night.test");
    await run();
    expect(await entries()).toEqual([`${person.id} email`]);
  });

  it("a bounce from one of them is theirs", async () => {
    const person = await add("sam@night.test");
    await other(person.id, "jo@night.test");
    google.mails = [
      ...wroteTo("jo@night.test"),
      theirs("Mail Delivery Subsystem <mailer-daemon@googlemail.com>", Date.now() - HOUR, { headers: { "X-Failed-Recipients": "jo@night.test" } }),
    ];
    await connect();
    await run();
    expect((await board()).log.map(({ personId, note }) => [personId, note])).toEqual([[person.id, "Our email to them bounced"]]);
  });

  it("one asking us to stop marks them and only them", async () => {
    const person = await add("sam@night.test");
    await add("hi@quiet.test", { org: "Quiet Bar" });
    await other(person.id, "jo@night.test");
    google.mails = [...wroteTo("jo@night.test"), theirs("jo@night.test", Date.now() - HOUR, { text: "Please stop emailing me" })];
    claude.sortReply.mockResolvedValue({ label: "stop", summary: "Asked for no more emails" });
    await connect();
    await run();
    expect((await board()).people.map(({ email, doNotContact }) => [email, doNotContact])).toEqual([
      ["sam@night.test", true],
      ["hi@quiet.test", false],
    ]);
  });

  it("isn't offered as someone new, nor added from an offer made before it was theirs", async () => {
    google.mails = [ours("jo@night.test", Date.now() - HOUR)];
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "host", org: "Night", summary: "" })));
    await connect();
    await run();
    const [{ id }] = (await board()).mail!.found;
    const person = await add("sam@night.test");
    await other(person.id, "Jo@Night.test");
    expect((await board()).mail!.found).toEqual([]);
    expect((await api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId: id }, body: { track: "host" } })).status).toBe(204);
    expect((await board()).people.map(({ email }) => email)).toEqual(["sam@night.test"]);

    google.mails.push(ours("jo@night.test", Date.now() - 60_000), ours("new@hall.test", Date.now() - 60_000));
    claude.findSales.mockClear();
    await run();
    expect(claude.findSales.mock.calls.flat(2)).toHaveLength(1);
  });
});

describe("sales emails to people who aren't in the tracker", () => {
  it("offers only sales, never a member or a buyer, and doesn't tell Claude who they're to", async () => {
    const member = await api.signUp();
    const [{ email: memberEmail }] = await api.db.query<{ email: string }>(`select email from auth.users where id = $1`, [member.userId]);
    const at = Date.now() - HOUR;
    google.mails = [
      ours("Kim Ho <kim@brew.test>", at, { subject: "Sponsoring our next event" }),
      ours("plumber@pipes.test", at, { subject: "The leak" }),
      ours(memberEmail, at),
      ours("colleague@sheltuh.test", at),
      ours("one@list.test, two@list.test", at),
    ];
    claude.findSales.mockImplementation(async (mails) =>
      mails.map((mail) => (mail.subject.startsWith("Sponsoring") ? { track: "sponsor", org: "Brew Co", summary: "Asked them to sponsor an event" } : null)),
    );
    await connect();
    expect(await run()).toMatchObject({ found: 1 });
    expect(claude.findSales.mock.calls[0][0].map((mail) => mail.subject).sort()).toEqual(["Sponsoring our next event", "The leak"]);
    // Not who it was to: no address, name or domain.
    expect(JSON.stringify(claude.findSales.mock.calls)).not.toMatch(/kim|brew/i);
    const { found } = (await board()).mail!;
    expect(found).toMatchObject([{ email: "kim@brew.test", name: "Kim Ho", org: "Brew Co", track: "sponsor", summary: "Asked them to sponsor an event" }]);
    expect(JSON.stringify(await api.db.query(`select * from private.sales_found`))).not.toContain("plumber");

    const answer = (track: string | null) => api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId: found[0].id }, body: { track } });
    expect((await answer("nope")).status).toBe(400);
    expect((await answer("sponsor")).status).toBe(204);
    expect((await answer("sponsor")).status).toBe(404);
    expect(JSON.stringify(await api.db.query(`select * from private.sales_found`))).not.toContain("kim@brew.test");
    await run();
    expect(await board()).toMatchObject({ people: [{ org: "Brew Co", track: "sponsor", stage: "contacted" }], log: [{ kind: "email" }], mail: { found: [] } });
    expect(claude.findSales).toHaveBeenCalledOnce();
  });

  it("one that isn't sales isn't offered again", async () => {
    google.mails = [ours("kim@brew.test", Date.now() - HOUR)];
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "host", org: "", summary: "" })));
    await connect();
    await run();
    const [{ id }] = (await board()).mail!.found;
    await api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId: id }, body: { track: null } });
    await run();
    expect(await board()).toMatchObject({ people: [], mail: { found: [] } });
    expect(claude.findSales).toHaveBeenCalledOnce();
  });
});

describe("nothing is left out", () => {
  const kinds = async () => (await board()).log.map(({ personId, kind }) => `${personId} ${kind}`).sort();
  /** Everyone in the tracker counts as read up to now. */
  const readUpToNow = async () => void (await run());

  it("an email to several contacts is logged for each, and for one added later", async () => {
    const [a, b] = [await add("a@night.test"), await add("b@night.test", { org: "B" })];
    google.mails = [ours("a@night.test, b@night.test, c@night.test", Date.now() - HOUR)];
    await connect();
    await run();
    expect(await kinds()).toEqual([`${a.id} email`, `${b.id} email`].sort());
    const c = await add("c@night.test", { org: "C" });
    expect(await run()).toMatchObject({ logged: 1 });
    expect(await kinds()).toEqual([`${a.id} email`, `${b.id} email`, `${c.id} email`].sort());
    expect(new Set((await board()).log.map((entry) => entry.emailKey)).size).toBe(1);
  });

  it("also when they're searched for in different groups", async () => {
    const people = await Promise.all(Array.from({ length: 20 }, (_, i) => add(`p${i}@night.test`, { org: `P${i}` })));
    await connect();
    await readUpToNow();
    google.mails = [ours(people.map((p) => p.email).join(", "), Date.now())];
    expect(await run()).toMatchObject({ logged: 20 });
    expect(await run()).toMatchObject({ logged: 0 });
  });

  it("a long history is read to its end", async () => {
    await add("hi@night.test");
    const start = Date.now() - 300 * 24 * HOUR;
    google.mails = [...wroteTo("hi@night.test"), ...Array.from({ length: 450 }, (_, i) => theirs("hi@night.test", start + i * HOUR))];
    claude.sortReply.mockResolvedValue({ label: "other", summary: "" });
    await connect();
    expect(await run()).toMatchObject({ logged: 450 });
    // Then only what's new, once none is waiting to be sorted.
    await api.db.query(`update private.sales_log set unsorted = false`);
    google.calls.length = 0;
    expect(await run()).toMatchObject({ logged: 0 });
    expect(google.calls.filter(({ url }) => url.includes("format=metadata"))).toEqual([]);
  });

  it("one too long for a run carries on where it stopped, and isn't called checked until it's done", async () => {
    await add("hi@night.test");
    const start = Date.now() - 300 * 24 * HOUR;
    google.mails = [...wroteTo("hi@night.test"), ...Array.from({ length: 450 }, (_, i) => theirs("hi@night.test", start + i * HOUR))];
    google.mails.push(theirs("Mail <mailer-daemon@googlemail.com>", Date.now() - HOUR, { headers: { "X-Failed-Recipients": "hi@night.test" } }));
    api.salesClaude = undefined;
    await connect();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    google.slowMs = 200;
    const logged: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      logged.push((await run()).logged);
      const done = logged.reduce((a, b) => a + b, 0) === 451;
      expect((await board()).mail!.mailboxes[0].checkedAt === null).toBe(!done);
      if (done) break;
    }
    expect(logged.length).toBeGreaterThan(2);
    expect(logged.every((n) => n > 0)).toBe(true);
    expect((await board()).log).toHaveLength(451);
  });

  it("old sent mail is looked through to its end, 40 people a run", async () => {
    const start = Date.now() - 80 * 24 * HOUR;
    google.mails = [
      ...Array.from({ length: 60 }, (_, i) => ours(`old${i}@list.test`, start + i * HOUR)),
      // Newer mail that would fill a search on its own.
      ...Array.from({ length: 300 }, (_, i) => ours("same@list.test", start + 1000 * HOUR + i * HOUR)),
    ];
    await connect();
    for (let i = 0; i < 4; i += 1) await run();
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.sales_found`);
    expect(n).toBe(61);
    expect(claude.findSales.mock.calls.flatMap(([mails]) => mails)).toHaveLength(61);
  });

  it("a bounce isn't missed when time ran out before it", async () => {
    const person = await add("gone@night.test");
    await connect();
    await readUpToNow();
    await api.db.query(`update private.sales_mailboxes set checked_at = now() - interval '5 hours'`);
    google.mails = [
      ...wroteTo("gone@night.test"),
      theirs("Mail <mailer-daemon@googlemail.com>", Date.now() - 4 * HOUR, { headers: { "X-Failed-Recipients": "gone@night.test" } }),
      ours("gone@night.test", Date.now() - 60_000),
    ];
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    google.slowMs = 60_000;
    await run();
    expect(await kinds()).toEqual([`${person.id} email`]);
    google.slowMs = 0;
    await run();
    expect(await kinds()).toEqual([`${person.id} email`, `${person.id} note`]);
  });

  it("a mailbox that never finishes doesn't keep the others waiting", async () => {
    await connect();
    google.address = "second@sheltuh.test";
    await connect();
    await api.db.query(`update private.sales_mailboxes set checked_at = now() - interval '1 day' where email = $1`, [US]);
    await add("hi@night.test");
    google.mails = [ours("hi@night.test", Date.now() - HOUR)];
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    google.slowMs = 60_000;
    expect(await run()).toMatchObject({ mailboxes: 1 });
    expect(await run()).toMatchObject({ mailboxes: 1 });
    const checks = await api.db.query(`select distinct mailbox_id from private.sales_mail_checks`);
    expect(checks).toHaveLength(2);
  });
});

describe("the site's own emails", () => {
  it("refuses the site's own mailbox, and stops reading one that becomes it", async () => {
    api.siteAddresses = [US];
    const res = await finish((await start()).searchParams.get("state")!);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("tickets");
    expect(google.calls.at(-1)!.url).toContain("/revoke");
    expect((await board()).mail!.mailboxes).toEqual([]);

    api.siteAddresses = [];
    await connect();
    api.siteAddresses = [US];
    google.mails = [ours("fan@else.test", Date.now() - HOUR, { subject: "Your tickets" })];
    google.calls.length = 0;
    await run();
    expect(google.calls).toEqual([]);
    expect(claude.findSales).not.toHaveBeenCalled();
    expect((await board()).mail!.mailboxes[0].problem).toBe("reconnect");
  });
});

describe("mail that isn't sales", () => {
  const SITE = "support@sheltuh.test";
  const kinds = async () => (await board()).log.map(({ kind }) => kind);

  it("from the site's address, or written to it, is left alone even without the mark", async () => {
    api.siteAddresses = [SITE];
    await add("hi@night.test");
    // The mailbox is a person's own, the site's address an alias of it: both send from here.
    google.mails = [
      ours("hi@night.test", Date.now() - 6 * HOUR, { subject: "Your tickets", headers: { "Auto-Submitted": "auto-generated" } }),
      ours("other@else.test", Date.now() - 6 * HOUR, { subject: "Your tickets", headers: { "Auto-Submitted": "auto-generated" } }),
      ours("hi@night.test", Date.now() - 5 * HOUR, { from: `Sheltüh <${SITE}>`, subject: "Your tickets" }),
      ours("fan@else.test", Date.now() - 5 * HOUR, { from: SITE, subject: "Your tickets" }),
      ours("hi@night.test", Date.now() - 4 * HOUR),
      theirs("hi@night.test", Date.now() - 3 * HOUR, { to: SITE, text: "My order is wrong" }),
    ];
    await connect();
    await run();
    expect(await kinds()).toEqual(["email"]);
    expect(claude.sortReply).not.toHaveBeenCalled();
    expect(claude.findSales).not.toHaveBeenCalled();
  });

  it.each(["In-Reply-To", "References"])("an answer we sent (%s) isn't looked at for sales", async (header) => {
    google.mails = [ours("dentist@teeth.test", Date.now() - HOUR, { headers: { [header]: "<x@teeth.test>" } })];
    await connect();
    await run();
    expect(claude.findSales).not.toHaveBeenCalled();
  });

  it.each([{ stage: "won" }, { doNotContact: true }])("a reply from someone with %o is logged but not read", async (change) => {
    const person = await add("hi@night.test");
    await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: person.id }, body: change });
    google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR)];
    await connect();
    await run();
    expect((await board()).log).toMatchObject([{ kind: "reply", note: "" }]);
    expect(claude.sortReply).not.toHaveBeenCalled();
    expect(google.calls.some(({ url }) => url.includes("format=full"))).toBe(false);
  });

  it.each(["contact", "sign-in"])("an organiser's email from their %s address is logged but not read", async (which) => {
    const host = await approvedOrganiser(api, admin);
    const [{ contact, login }] = await api.db.query<{ contact: string; login: string }>(
      `update public.organisers o set contact_email = 'Boo.king@gmail.com' from auth.users u where o.id = $1 and u.id = o.owner_user_id returning o.contact_email as contact, u.email as login`,
      [host.organiserId],
    );
    expect(contact).not.toBe(login);
    // Another way of writing the same Gmail address.
    const address = which === "contact" ? "booking@gmail.com" : login;
    await add(address);
    google.mails = [...wroteTo(address), theirs(address, Date.now() - HOUR, { text: "My order is wrong" })];
    await connect();
    await run();
    expect(await kinds()).toEqual(["reply"]);
    expect(claude.sortReply).not.toHaveBeenCalled();
    expect(google.calls.some(({ url }) => url.includes("format=full"))).toBe(false);
  });

  it("a reply still waiting from an address they no longer have isn't read", async () => {
    const person = await add("old@night.test");
    google.mails = [...wroteTo("old@night.test"), theirs("old@night.test", Date.now() - HOUR)];
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_529"));
    await connect();
    await run();
    await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: person.id }, body: { email: "new@night.test" } });
    google.calls.length = 0;
    await run();
    expect(google.calls.some(({ url }) => url.includes("format=full"))).toBe(false);
  });

  describe("in the mailbox that also sends the site's emails, whose old ones look written by hand", () => {
    const TYPED = { "Message-ID": "<CAabc123@mail.gmail.com>" };
    beforeEach(() => {
      api.siteAddresses = [SITE];
      api.smtpLogin = US;
    });

    it("they don't count as us writing to someone, nor their bounces", async () => {
      await add("fan@night.test");
      google.mails = [
        ours("fan@night.test", Date.now() - 5 * HOUR, { subject: "Your tickets" }),
        theirs("fan@night.test", Date.now() - 4 * HOUR, { text: "My order is wrong" }),
        theirs("Mail <mailer-daemon@googlemail.com>", Date.now() - 4 * HOUR, { headers: { "X-Failed-Recipients": "fan@night.test" } }),
      ];
      await connect();
      await run();
      expect(await kinds()).toEqual([]);
      expect(claude.sortReply).not.toHaveBeenCalled();
    });

    it("an email typed in Gmail does", async () => {
      await add("hi@night.test");
      google.mails = [ours("hi@night.test", Date.now() - 5 * HOUR, { headers: TYPED }), theirs("hi@night.test", Date.now() - 4 * HOUR)];
      await connect();
      await run();
      expect(await kinds()).toEqual(["email", "reply"]);
    });

    it("new people are looked for only from when it was linked, also after it's linked again", async () => {
      google.mails = [ours("before@else.test", Date.now() - 1000, { headers: TYPED })];
      await connect();
      await api.db.query(`update private.sales_mailboxes set connected_at = now()`);
      await run();
      expect(claude.findSales).not.toHaveBeenCalled();
      const later = (address: string, id: string) => ours(address, Date.now() + 1000, { headers: { "Message-ID": `<${id}@mail.gmail.com>` } });
      google.mails.push(later("after@else.test", "CAafter"));
      await run();
      expect(claude.findSales).toHaveBeenCalledOnce();
      // Linked again a while later: what was sent in between is still looked at.
      google.mails.push(later("between@else.test", "CAbetween"));
      await api.db.query(`update private.sales_mailboxes set connected_at = now() + interval '1 hour'`);
      await run();
      expect(claude.findSales).toHaveBeenCalledTimes(2);
    });
  });

  it("someone this mailbox never wrote to isn't logged, until it does", async () => {
    await add("bank@money.test");
    google.mails = [
      theirs("bank@money.test", Date.now() - 5 * HOUR),
      ours("bank@money.test", Date.now() - 4 * HOUR, { headers: { "Auto-Submitted": "auto-generated" } }),
      theirs("bank@money.test", Date.now() - 3 * HOUR),
    ];
    await connect();
    await run();
    expect(await kinds()).toEqual([]);
    expect(claude.sortReply).not.toHaveBeenCalled();
    google.mails.push(ours("bank@money.test", Date.now() - 2000), theirs("bank@money.test", Date.now()));
    await run();
    expect(await kinds()).toEqual(["email", "reply"]);
    // Only what came after: not the ones from before we wrote.
    await run();
    expect(await kinds()).toEqual(["email", "reply"]);
  });

  it("a bounce counts only from Google itself", async () => {
    await add("hi@night.test");
    google.mails = [...wroteTo("hi@night.test"), theirs("Mail Delivery Subsystem <mailer-daemon@night.test>", Date.now() - HOUR, { headers: { "X-Failed-Recipients": "hi@night.test" } })];
    await connect();
    await run();
    expect(await kinds()).toEqual([]);
  });
});

describe("Claude being down", () => {
  const stopReply = () => (google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR, { text: "stop" })]);

  it("doesn't use up a reply's tries, and it's sorted once Claude is back", async () => {
    const person = await add("hi@night.test");
    stopReply();
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_429"));
    await connect();
    for (let i = 0; i < 5; i += 1) expect(await run()).toMatchObject({ failed: 1, logged: i === 0 ? 1 : 0 });
    // The emails were read: only Claude's part is missing.
    expect((await board()).mail!.mailboxes[0]).toMatchObject({ problem: null, checkedAt: expect.any(String), stale: false });
    claude.sortReply.mockResolvedValue({ label: "stop", summary: "Wants no more emails" });
    expect(await run()).toMatchObject({ failed: 0, sorted: 1 });
    expect((await board()).people).toMatchObject([{ id: person.id, doNotContact: true }]);
  });

  it("stops asking for the rest of that run", async () => {
    for (let i = 0; i < 12; i += 1) await add(`p${i}@night.test`, { org: `P${i}` });
    google.mails = [...wroteTo(...Array.from({ length: 12 }, (_, i) => `p${i}@night.test`)), ...Array.from({ length: 12 }, (_, i) => theirs(`p${i}@night.test`, Date.now() - HOUR)), ours("new@else.test", Date.now() - HOUR)];
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_529"));
    await connect();
    await run();
    expect(claude.sortReply.mock.calls.length).toBeLessThanOrEqual(4);
    expect(claude.findSales).not.toHaveBeenCalled();
  });

  it("a request it won't take counts against the reply only when it takes others", async () => {
    await add("bad@night.test");
    google.mails = [...wroteTo("bad@night.test", "good@night.test"), theirs("bad@night.test", Date.now() - HOUR, { text: "odd one" })];
    claude.sortReply.mockImplementation(async (text) => {
      if (text === "odd one") throw new SalesClaudeError("refused", "http_400");
      return { label: "question", summary: "Asked something" };
    });
    await connect();
    claude.findSales.mockRejectedValue(new SalesClaudeError("refused", "http_400"));
    for (let i = 0; i < 4; i += 1) expect(await run()).toMatchObject({ failed: 1 });
    const tries = async () => (await api.db.query<{ sort_tries: number }>(`select max(sort_tries) as sort_tries from private.sales_log`))[0].sort_tries;
    expect(await tries()).toBe(0);
    claude.findSales.mockImplementation(async (mails) => mails.map(() => null));
    await add("good@night.test", { org: "Good" });
    google.mails.push(theirs("good@night.test", Date.now() - HOUR));
    expect(await run()).toMatchObject({ failed: 0, sorted: 1 });
    expect(await tries()).toBe(1);
  });
});

describe("emails Claude can't handle", () => {
  const sent = (subjects: string[]) => subjects.map((subject, i) => ours(`p${i}@brew${i}.test`, Date.now() - HOUR, { subject }));
  const refuseOdd = (error: () => Error) =>
    claude.findSales.mockImplementation(async (mails) => {
      if (mails.some((mail) => mail.subject === "Odd")) throw error();
      return mails.map(() => ({ track: "host", org: "", summary: "" }));
    });
  const states = async () => (await api.db.query<{ state: string }>(`select state from private.sales_found order by state`)).map((row) => row.state);

  it.each([
    ["it won't take", () => new SalesClaudeError("refused", "http_400")],
    ["it won't answer", () => new Error("Claude stopped early (refusal)")],
    ["it takes too long over", () => new SalesClaudeError("timeout", "timeout")],
  ])("several at the front %s don't stop the rest", async (_, error) => {
    google.mails = sent(["Odd", "Odd", "Odd", "Odd", "Fine", "Fine"]);
    refuseOdd(error);
    await connect();
    expect(await run()).toMatchObject({ found: 2, failed: 0 });
    expect(await states()).toEqual(["done", "done", "done", "done", "offered", "offered"]);
    claude.findSales.mockClear();
    await run();
    expect(claude.findSales).not.toHaveBeenCalled();
  });

  it("nor when they're all there is", async () => {
    google.mails = sent(["Odd", "Odd", "Odd"]);
    refuseOdd(() => new SalesClaudeError("refused", "http_400"));
    await connect();
    expect(await run()).toMatchObject({ found: 0, failed: 0 });
    expect(await states()).toEqual(["done", "done", "done"]);
  });

  it("sales are still looked for after only refused replies", async () => {
    await add("bad@night.test");
    google.mails = [...wroteTo("bad@night.test"), theirs("bad@night.test", Date.now() - HOUR), ...sent(["Fine"])];
    claude.sortReply.mockRejectedValue(new SalesClaudeError("refused", "http_400"));
    refuseOdd(() => new Error());
    await connect();
    expect(await run()).toMatchObject({ found: 1, failed: 0 });
  });

  it("credit running out half way doesn't write the rest off", async () => {
    google.mails = sent(Array.from({ length: 30 }, () => "Fine"));
    let calls = 0;
    claude.findSales.mockImplementation(async (mails) => {
      calls += 1;
      if (calls > 1) throw new SalesClaudeError("refused", "http_400");
      return mails.map(() => ({ track: "host", org: "", summary: "" }));
    });
    await connect();
    expect(await run()).toMatchObject({ found: 20, failed: 1 });
    expect(await states()).toHaveLength(20);
    // And it isn't asked about each of them to find that out.
    expect(calls).toBeLessThanOrEqual(4);
    refuseOdd(() => new Error());
    await run();
    expect(await states()).toHaveLength(30);
  });

  it("a run has a most it asks", async () => {
    google.mails = sent(Array.from({ length: 40 }, () => "Odd"));
    refuseOdd(() => new Error("Claude left out an email"));
    await connect();
    await run();
    expect(claude.findSales.mock.calls.length).toBeLessThanOrEqual(62);
    for (let i = 0; i < 3; i += 1) await run();
    expect(await states()).toHaveLength(40);
  });

  it("when batches keep timing out until the run's time is up, the next asks about one at a time", async () => {
    google.mails = sent(["Odd", ...Array.from({ length: 7 }, () => "Fine")]);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    claude.findSales.mockImplementation(async (mails) => {
      if (mails.length > 1) {
        vi.setSystemTime(Date.now() + 25_000);
        throw new SalesClaudeError("timeout", "timeout");
      }
      return mails.map(() => ({ track: "host", org: "", summary: "" }));
    });
    await connect();
    expect(await run()).toMatchObject({ found: 0, failed: 1 });
    expect(await run()).toMatchObject({ found: 8, failed: 0 });
  });
});

describe("one bad email", () => {
  it("that Gmail can't give doesn't stop the others from being read or sorted", async () => {
    await add("hi@night.test");
    const [bad, good] = [theirs("hi@night.test", Date.now() - 3 * HOUR), theirs("hi@night.test", Date.now() - 2 * HOUR)];
    google.mails = [...wroteTo("hi@night.test"), bad, good];
    google.broken.set(bad.id, 500);
    await connect();
    expect(await run()).toMatchObject({ failed: 0, logged: 1, sorted: 1 });
    expect((await board()).mail!.mailboxes[0].checkedAt).not.toBeNull();
  });

  it("whose text can't be read is given up on after three tries", async () => {
    await add("hi@night.test");
    const [bad, good] = [theirs("hi@night.test", Date.now() - 2 * HOUR), theirs("hi@night.test", Date.now() - HOUR)];
    google.mails = [...wroteTo("hi@night.test"), bad, good];
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "timeout"));
    await connect();
    await run();
    google.broken.set(bad.id, 500);
    claude.sortReply.mockResolvedValue({ label: "question", summary: "Asked something" });
    expect(await run()).toMatchObject({ failed: 0, sorted: 1 });
    for (let i = 0; i < 3; i += 1) await run();
    const reads = google.calls.filter(({ url }) => url.includes(`${bad.id}?format=full`)).length;
    await run();
    expect(google.calls.filter(({ url }) => url.includes(`${bad.id}?format=full`))).toHaveLength(reads);
  });

  it("that stops the whole run while it's opened still counts as a try", async () => {
    await add("hi@night.test");
    google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR)];
    let triesAtOpening = -1;
    claude.sortReply.mockImplementation(async () => {
      [{ sort_tries: triesAtOpening }] = await api.db.query<{ sort_tries: number }>(`select sort_tries from private.sales_log`);
      return { label: "other", summary: "" };
    });
    await connect();
    await run();
    expect(triesAtOpening).toBe(1);
  });

  it("in a batch Claude won't answer doesn't hold up the rest, and isn't sent for ever", async () => {
    google.mails = [
      ...Array.from({ length: 9 }, (_, i) => ours(`p${i}@brew${i}.test`, Date.now() - HOUR)),
      ours("odd@odd.test", Date.now() - HOUR, { subject: "Odd" }),
    ];
    claude.findSales.mockImplementation(async (mails) => {
      if (mails.some((mail) => mail.subject === "Odd")) throw new Error("Claude stopped early (refusal)");
      return mails.map(() => ({ track: "host", org: "", summary: "" }));
    });
    await connect();
    expect(await run()).toMatchObject({ found: 9, failed: 0 });
    claude.findSales.mockClear();
    await run();
    expect(claude.findSales).not.toHaveBeenCalled();
  });

  it("when Claude answers nothing at all, nothing is written off", async () => {
    google.mails = Array.from({ length: 8 }, (_, i) => ours(`p${i}@brew${i}.test`, Date.now() - HOUR));
    claude.findSales.mockRejectedValue(new Error("Claude left out an email"));
    await connect();
    expect(await run()).toMatchObject({ found: 0, failed: 1 });
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "host", org: "", summary: "" })));
    expect(await run()).toMatchObject({ found: 8, failed: 0 });
  });
});

describe("Gmail addresses written another way", () => {
  it("are one person: not offered when they're in the tracker, or answered already", async () => {
    await add("sam.lee@gmail.com");
    google.mails = [ours("samlee@gmail.com", Date.now() - HOUR), ours("kim.ho@gmail.com", Date.now() - 2 * HOUR)];
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "host", org: "", summary: "" })));
    await connect();
    await run();
    const { found } = (await board()).mail!;
    expect(found.map((one) => one.email)).toEqual(["kim.ho@gmail.com"]);
    await api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId: found[0].id }, body: { track: null } });
    google.mails.push(ours("kimho@gmail.com", Date.now()));
    await run();
    expect((await board()).mail!.found).toEqual([]);
    expect(claude.findSales).toHaveBeenCalledOnce();
  });
});

describe("newsletters", () => {
  it.each([["List-Unsubscribe", "<https://x.test/u>"], ["List-Id", "News <news.night.test>"], ["Precedence", "bulk"]])(
    "with %s don't open someone closed again",
    async (header, value) => {
      const person = await add("closed@night.test");
      await api.call(adminUpdateSalesPerson, { ...as(), method: "PATCH", params: { personId: person.id }, body: { stage: "closed", closeReason: "no_fit" } });
      google.mails = [...wroteTo("closed@night.test"), theirs("closed@night.test", Date.now() + 1000, { headers: { [header]: value } })];
      await connect();
      await run();
      expect(await board()).toMatchObject({ people: [{ stage: "closed" }], log: [{ kind: "note" }] });
      expect(claude.sortReply).not.toHaveBeenCalled();
    },
  );

  it("a reply through the team's own group address is still a reply, and a sent email with an unsubscribe link still counts", async () => {
    await add("hi@night.test");
    google.mails = [
      ours("hi@night.test", Date.now() - 2 * HOUR, { headers: { "List-Unsubscribe": "<https://x.test/u>" } }),
      theirs("hi@night.test", Date.now() - HOUR, { headers: { "List-ID": "<hello.sheltuh.test>", Precedence: "list", "List-Unsubscribe": "<mailto:x@sheltuh.test>" } }),
    ];
    await connect();
    await run();
    expect((await board()).log.map(({ kind }) => kind)).toEqual(["email", "reply"]);
  });
});

describe("lasting failures", () => {
  it("are shown and reported once the last good check is over an hour old", async () => {
    await connect();
    await run();
    const checked = (ago: string) => api.db.query(`update private.sales_mailboxes set checked_at = now() - $1::interval`, [ago]);
    google.down = true;
    await checked("50 minutes");
    await run();
    expect((await board()).mail!.mailboxes[0]).toMatchObject({ problem: "failed", stale: false });
    expect(reports.reportOpsNotice).not.toHaveBeenCalled();
    await checked("65 minutes");
    await run();
    expect((await board()).mail!.mailboxes[0]).toMatchObject({ problem: "failed", stale: true });
    expect(reports.reportOpsNotice).toHaveBeenCalledOnce();
    expect(JSON.stringify(reports.reportOpsNotice.mock.calls)).not.toContain("@");
    // Once a day is enough.
    await checked("5 hours");
    await run();
    expect(reports.reportOpsNotice).toHaveBeenCalledOnce();
    google.down = false;
    await run();
    expect((await board()).mail!.mailboxes[0]).toMatchObject({ problem: null, stale: false });
  });

  it("Claude's are told apart from missing emails, and reported once a day", async () => {
    await add("hi@night.test");
    google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR)];
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_429"));
    await connect();
    await run();
    expect((await board()).mail!.sortingDownSince).toBeNull();
    expect(reports.reportOpsNotice).not.toHaveBeenCalled();
    await api.db.query(`update private.sales_mailboxes set sorting_failed_since = now() - interval '2 hours'`);
    for (let i = 0; i < 3; i += 1) await run();
    expect((await board()).mail).toMatchObject({ sortingDownSince: expect.any(String), mailboxes: [{ problem: null, stale: false }] });
    expect(reports.reportOpsNotice).toHaveBeenCalledOnce();
    claude.sortReply.mockResolvedValue({ label: "other", summary: "" });
    await run();
    expect((await board()).mail!.sortingDownSince).toBeNull();
  });

  it("a first read isn't finished while people are left for the next run", async () => {
    await api.call(adminAddSalesPeople, { ...as(), method: "POST", body: { people: Array.from({ length: 61 }, (_, i) => ({ track: "host", email: `p${i}@night.test` })) } });
    await connect();
    await run();
    expect((await board()).mail!.mailboxes[0].checkedAt).toBeNull();
    await run();
    expect((await board()).mail!.mailboxes[0].checkedAt).not.toBeNull();
  });

  it("one that was never read counts from when it was connected", async () => {
    await connect();
    google.down = true;
    await run();
    expect((await board()).mail!.mailboxes[0].stale).toBe(false);
    await api.db.query(`update private.sales_mailboxes set connected_at = now() - interval '2 hours'`);
    expect((await board()).mail!.mailboxes[0]).toMatchObject({ checkedAt: null, stale: true });
  });

  it("a mailbox Google refuses is reported once", async () => {
    await connect();
    google.revokedToken = true;
    await run();
    await run();
    expect(reports.reportOpsNotice).toHaveBeenCalledOnce();
  });

  it("an access token refused once is tried again, not a reason to connect again", async () => {
    await connect();
    google.unauthorised = true;
    await run();
    expect((await board()).mail!.mailboxes[0].problem).toBe("failed");
    google.unauthorised = false;
    expect(await run()).toMatchObject({ mailboxes: 1, failed: 0 });
  });
});

describe("adding and deleting people", () => {
  const offer = async () => {
    google.mails = [ours("Kim <kim@brew.test>", Date.now() - HOUR)];
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "sponsor", org: "Brew Co", summary: "Asked them" })));
    await connect();
    await run();
    return (await board()).mail!.found[0].id;
  };

  it("someone found in Gmail has their emails read straight away", async () => {
    const foundId = await offer();
    api.deferred.length = 0;
    expect((await api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId }, body: { track: "sponsor" } })).status).toBe(204);
    await api.runDeferred();
    expect(await board()).toMatchObject({ people: [{ stage: "contacted" }], log: [{ kind: "email" }] });
  });

  it("leaving someone out reads nothing", async () => {
    const foundId = await offer();
    api.deferred.length = 0;
    await api.call(adminAnswerSalesFound, { ...as(), method: "POST", params: { foundId }, body: { track: null } });
    expect(api.deferred).toEqual([]);
  });

  it.each(["on", "off"])("someone deleted with the link %s isn't offered again, and their details are gone", async (link) => {
    await offer();
    const person = await add("kim@brew.test");
    const mail = api.salesMail;
    if (link === "off") api.salesMail = undefined;
    await api.call(adminDeleteSalesPerson, { ...as(), method: "DELETE", params: { personId: person.id } });
    api.salesMail = mail;
    expect((await board()).mail!.found).toEqual([]);
    expect(await api.db.query(`select state, email, name, org, track, summary from private.sales_found`)).toEqual([
      { state: "done", email: "", name: "", org: "", track: null, summary: "" },
    ]);
  });

  it("disconnecting a mailbox takes back what was only found in it", async () => {
    await offer();
    const [box] = (await board()).mail!.mailboxes;
    await api.call(adminDisconnectSalesMailbox, { ...as(), method: "DELETE", params: { mailboxId: box.id } });
    expect((await board()).mail!.found).toEqual([]);
    expect(await api.db.query(`select 1 from private.sales_found`)).toEqual([]);
  });

  it("says when Google still has our permission", async () => {
    await connect();
    const [box] = (await board()).mail!.mailboxes;
    google.cantRevoke = true;
    const res = await api.call(adminDisconnectSalesMailbox, { ...as(), method: "DELETE", params: { mailboxId: box.id } });
    expect(res.body).toEqual({ revoked: false });
    expect((await board()).mail!.mailboxes).toEqual([]);
  });

  it("a reply still waiting is sorted after the mailbox is disconnected and connected again", async () => {
    await add("hi@night.test");
    google.mails = [...wroteTo("hi@night.test"), theirs("hi@night.test", Date.now() - HOUR)];
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_401"));
    await connect();
    await run();
    const [box] = (await board()).mail!.mailboxes;
    await api.call(adminDisconnectSalesMailbox, { ...as(), method: "DELETE", params: { mailboxId: box.id } });
    claude.sortReply.mockResolvedValue({ label: "question", summary: "Asked how fast payouts are" });
    await connect();
    expect(await run()).toMatchObject({ logged: 0, sorted: 1 });
    expect((await board()).log).toMatchObject([{ note: "Has a question: Asked how fast payouts are" }]);
  });
});

describe("whose emails each mailbox is searched for: by who added them (searchedIn)", () => {
  const SALES_BOX = "dana@sheltuh.test";
  let sales: { token: string; userId: string };
  beforeEach(async () => {
    sales = await api.signUp({ sales: true });
  });

  const addAs = async (token: string, email: string): Promise<SalesPerson> => {
    const res = await api.call(adminAddSalesPeople, { token, method: "POST", body: { people: [{ track: "host", org: "Night Market", email }] } });
    expect(res.status).toBe(201);
    return res.body.people[0];
  };
  const connectAs = async (token: string, address: string) => {
    google.address = address;
    const url = new URL((await api.call(adminStartSalesMailbox, { token, method: "POST" })).body.url);
    expect((await finish(url.searchParams.get("state")!, token)).status).toBe(201);
    api.deferred.length = 0;
  };
  const pairs = async (sql: string) => (await api.db.query<{ pair: string }>(sql)).map(({ pair }) => pair);
  /** Each mailbox and whom it was searched for. */
  const searched = () =>
    pairs(`select b.email || ' ' || p.email as pair from private.sales_mail_checks c
             join private.sales_mailboxes b on b.id = c.mailbox_id join private.sales_people p on p.id = c.person_id order by 1`);
  /** What each mailbox logged, for whom. */
  const logged = () =>
    pairs(`select b.email || ' ' || p.email || ' ' || l.kind as pair from private.sales_log l
             join private.sales_mailboxes b on b.id = l.mailbox_id join private.sales_people p on p.id = l.person_id order by 1`);
  /** Whether Gmail was ever asked about this address. */
  const askedAbout = (address: string) => google.calls.some(({ url }) => (new URL(url).searchParams.get("q") ?? "").includes(address));
  const mailWith = (...addresses: string[]) => [...wroteTo(...addresses), ...addresses.map((address) => theirs(address, Date.now() - HOUR))];

  it("someone the sales role added is never looked for in an admin's mailbox, only in its own; an admin's only in the admin's", async () => {
    await connect();
    await addAs(sales.token, "friend@outside.test");
    await addAs(admin.token, "hi@night.test");
    google.mails = mailWith("friend@outside.test", "hi@night.test");
    // Their reply: what we wrote is from before the first year read.
    expect(await run()).toMatchObject({ mailboxes: 1, logged: 1, failed: 0 });
    expect(askedAbout("friend@outside.test")).toBe(false);
    expect(await searched()).toEqual([`${US} hi@night.test`]);
    expect((await api.call(adminGetSales, { token: sales.token })).body.log).toHaveLength(1);

    await connectAs(sales.token, SALES_BOX);
    expect(await run()).toMatchObject({ mailboxes: 2, failed: 0 });
    expect(await searched()).toEqual([`${SALES_BOX} friend@outside.test`, `${US} hi@night.test`]);
    expect(await logged()).toEqual([`${SALES_BOX} friend@outside.test reply`, `${US} hi@night.test reply`]);
  });

  it("an admin's mailbox is searched for anyone an admin added; a sales account's only for whom it added itself", async () => {
    const otherAdmin = await signUpAdmin(api);
    const otherSales = await api.signUp({ sales: true });
    await addAs(admin.token, "a@night.test");
    await addAs(otherAdmin.token, "b@night.test");
    await addAs(sales.token, "c@night.test");
    await addAs(otherSales.token, "d@night.test");
    google.mails = mailWith("a@night.test", "b@night.test", "c@night.test", "d@night.test");
    await connectAs(admin.token, US);
    await connectAs(sales.token, SALES_BOX);
    expect(await run()).toMatchObject({ mailboxes: 2, failed: 0 });
    expect(await searched()).toEqual([`${SALES_BOX} c@night.test`, `${US} a@night.test`, `${US} b@night.test`]);
    expect(askedAbout("d@night.test")).toBe(false);
  });

  it("bounces and replies are only those of people the mailbox is searched for", async () => {
    await connect();
    await addAs(sales.token, "friend@outside.test");
    await addAs(admin.token, "hi@night.test");
    const bounce = (address: string) =>
      theirs("Mail Delivery Subsystem <mailer-daemon@googlemail.com>", Date.now() - HOUR, { headers: { "X-Failed-Recipients": address } });
    google.mails = [...wroteTo("friend@outside.test", "hi@night.test"), theirs("friend@outside.test", Date.now() - 2 * HOUR), bounce("friend@outside.test"), bounce("hi@night.test")];
    expect(await run()).toMatchObject({ logged: 1, sorted: 0 });
    // A bounce is logged as a note.
    expect(await logged()).toEqual([`${US} hi@night.test note`]);
    expect(claude.sortReply).not.toHaveBeenCalled();
  });

  it("a mailbox whose linker has left the team, is banned or deleted isn't read; nor anyone added by someone who has left", async () => {
    const otherAdmin = await signUpAdmin(api);
    await connectAs(sales.token, SALES_BOX);
    await connectAs(admin.token, US);
    await addAs(sales.token, "c@night.test");
    await addAs(otherAdmin.token, "b@night.test");
    google.mails = mailWith("b@night.test", "c@night.test");
    const set = (userId: string, change: string) => api.db.query(`update auth.users set ${change} where id = $1`, [userId]);
    const tokenCalls = () => google.calls.filter(({ url }) => new URL(url).pathname === "/token").length;

    // The sales account loses its role; the other admin becomes a sales account.
    await set(sales.userId, `raw_app_meta_data = raw_app_meta_data - 'role'`);
    await set(otherAdmin.userId, `raw_app_meta_data = '{"role": "sales"}'::jsonb`);
    const before = tokenCalls();
    expect(await run()).toMatchObject({ mailboxes: 1, logged: 0, failed: 0 });
    // Only the admin's own mailbox was opened.
    expect(tokenCalls() - before).toBe(1);
    expect(await searched()).toEqual([]);

    await set(sales.userId, `raw_app_meta_data = '{"role": "sales"}'::jsonb`);
    for (const change of ["banned_until = now() + interval '1 day'", "deleted_at = now()"]) {
      await set(sales.userId, change);
      expect(await run()).toMatchObject({ mailboxes: 1, logged: 0 });
      await set(sales.userId, "banned_until = null, deleted_at = null");
    }
    expect(await searched()).toEqual([]);

    // Back on the team, both are read again.
    await set(otherAdmin.userId, `raw_app_meta_data = '{"role": "admin"}'::jsonb`);
    expect(await run()).toMatchObject({ mailboxes: 2, failed: 0 });
    expect(await searched()).toEqual([`${SALES_BOX} c@night.test`, `${US} b@night.test`]);
  });

  it("an account on the team without a confirmed email is off it, as on the board: its mailbox isn't opened, nor its people read", async () => {
    const unconfirmed = await api.signUp({ sales: true, email: "sam.wu@sheltuh.test" });
    await connectAs(unconfirmed.token, "sam@sheltuh.test");
    await connectAs(admin.token, US);
    await addAs(unconfirmed.token, "c@night.test");
    await addAs(admin.token, "a@night.test");
    google.mails = mailWith("a@night.test", "c@night.test");
    const tokenCalls = () => google.calls.filter(({ url }) => new URL(url).pathname === "/token").length;
    await api.db.query(`update auth.users set email_confirmed_at = null where id = $1`, [unconfirmed.userId]);
    // Not on the board's team either.
    expect((await api.call(adminGetSalesCrm, { token: admin.token })).body.admins.map(({ id }: { id: string }) => id)).not.toContain(unconfirmed.userId);

    const before = tokenCalls();
    expect(await run()).toMatchObject({ mailboxes: 1, failed: 0 });
    // Only the admin's mailbox was opened, and only for whom the admin added.
    expect(tokenCalls() - before).toBe(1);
    expect(await searched()).toEqual([`${US} a@night.test`]);
    expect(askedAbout("c@night.test")).toBe(false);

    // Confirmed, it's on the team again: both are read.
    await api.db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [unconfirmed.userId]);
    expect(await run()).toMatchObject({ mailboxes: 2, failed: 0 });
    expect(await searched()).toEqual([`${US} a@night.test`, "sam@sheltuh.test c@night.test"]);
  });

  it("a reply waiting to be sorted isn't sorted once who added them has left the team", async () => {
    const otherAdmin = await signUpAdmin(api);
    await addAs(otherAdmin.token, "b@night.test");
    google.mails = mailWith("b@night.test");
    claude.sortReply.mockRejectedValue(new SalesClaudeError("unavailable", "http_401"));
    await connect();
    expect(await run()).toMatchObject({ logged: 1, sorted: 0 });
    await api.db.query(`update auth.users set raw_app_meta_data = raw_app_meta_data - 'role' where id = $1`, [otherAdmin.userId]);
    claude.sortReply.mockResolvedValue({ label: "question", summary: "Asked how fast payouts are" });
    expect(await run()).toMatchObject({ sorted: 0 });
    expect(claude.sortReply).toHaveBeenCalledTimes(1);
  });

  it("a sales account sees and answers only offers found in a mailbox it linked; an admin sees and answers all", async () => {
    claude.findSales.mockImplementation(async (mails) => mails.map(() => ({ track: "sponsor", org: "Brew Co", summary: "Asked them" })));
    google.mails = [ours("Kim <kim@brew.test>", Date.now() - HOUR)];
    await connectAs(admin.token, US);
    await run();
    // Sent before the admin's mailbox was last searched, so only the sales account's, read 90 days back, finds it.
    google.mails.push(ours("Lee <lee@cafe.test>", Date.now() - 3 * HOUR));
    await connectAs(sales.token, SALES_BOX);
    await run();
    const offers = async (token: string) => {
      const crm = (await api.call(adminGetSalesCrm, { token })).body;
      const old = (await api.call(adminGetSales, { token })).body;
      // The page before the pipeline's answer has the same.
      expect(old.mail.found).toEqual(crm.mail.found);
      return new Map<string, string>(crm.mail.found.map(({ id, email }: { id: string; email: string }) => [email, id]));
    };
    const all = await offers(admin.token);
    expect([...all.keys()].sort()).toEqual(["kim@brew.test", "lee@cafe.test"]);
    expect([...(await offers(sales.token)).keys()]).toEqual(["lee@cafe.test"]);
    // An admin is told which mailbox each came from; the sales account, which sees only its own, isn't sent it.
    const foundIn = async (token: string) =>
      ((await api.call(adminGetSalesCrm, { token })).body.mail.found as { email: string; foundIn?: string | null }[])
        .map(({ email, ...offer }) => [email, "foundIn" in offer ? offer.foundIn : "left out"])
        .sort();
    expect(await foundIn(admin.token)).toEqual([
      ["kim@brew.test", US],
      ["lee@cafe.test", SALES_BOX],
    ]);
    expect(await foundIn(sales.token)).toEqual([["lee@cafe.test", "left out"]]);
    // One from before the mailbox was kept: not known.
    await api.db.query(`update private.sales_found set mailbox_id = null where email = 'kim@brew.test'`);
    expect((await foundIn(admin.token))[0]).toEqual(["kim@brew.test", null]);

    const answer = (token: string, foundId: string, track: string | null) =>
      api.call(adminAnswerSalesFound, { token, method: "POST", params: { foundId }, body: { track } });
    for (const track of ["sponsor", null]) {
      const refused = await answer(sales.token, all.get("kim@brew.test")!, track);
      expect([refused.status, refused.body.error]).toEqual([404, "That one’s already done."]);
    }
    expect([...(await offers(admin.token)).keys()].sort()).toEqual(["kim@brew.test", "lee@cafe.test"]);
    expect(await api.db.query(`select 1 from private.sales_people`)).toEqual([]);

    api.deferred.length = 0;
    expect((await answer(sales.token, all.get("lee@cafe.test")!, "sponsor")).status).toBe(204);
    // Added by it from its own mailbox: read there straight away, and not in the admin's.
    await api.runDeferred();
    expect(await searched()).toEqual([`${SALES_BOX} lee@cafe.test`]);
    expect((await offers(sales.token)).size).toBe(0);
    expect((await answer(admin.token, all.get("kim@brew.test")!, null)).status).toBe(204);
    expect((await offers(admin.token)).size).toBe(0);
  });
});
