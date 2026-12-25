import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesBoard, SalesPerson } from "@/lib/sales";
import { adminAddSalesPeople, adminDeleteSalesLog, adminDeleteSalesPerson, adminGetSales, adminLogSales, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import {
  adminAnswerSalesFound,
  adminConnectSalesMailbox,
  adminDisconnectSalesMailbox,
  adminStartSalesMailbox,
  runSalesMailCron,
} from "@/lib/server/handlers/sales-mail";
import type { SalesClaude } from "@/lib/server/sales-claude";
import { createSalesMail, GMAIL_SCOPE } from "@/lib/server/sales-mail";
import { CRON_SECRET, TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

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

/** Just enough Google: sign-in, and a mailbox whose search matches addresses, `in:sent`, mailer-daemon and `after:`. */
class FakeGoogle {
  mails: Mail[] = [];
  address = US;
  scope = GMAIL_SCOPE;
  revokedToken = false;
  down = false;
  readonly calls: { url: string; method: string; body: string }[] = [];

  fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    this.calls.push({ url: input, method: init.method ?? "GET", body: String(init.body ?? "") });
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    if (url.pathname === "/token") {
      if (this.revokedToken) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "access", refresh_token: "refresh-secret", scope: this.scope });
    }
    if (url.pathname === "/revoke") return json({});
    if (this.down) return json({ error: "private words" }, 503);
    if (url.pathname.endsWith("/profile")) return json({ emailAddress: this.address });
    if (url.pathname.endsWith("/messages")) {
      const q = url.searchParams.get("q") ?? "";
      const after = Number(/after:(\d+)/.exec(q)?.[1]) * 1000;
      const who = [...q.matchAll(/from:"([^"]+)"/g)].map((m) => m[1]);
      const found = this.mails.filter((mail) => {
        if (mail.at < after) return false;
        if (q.includes("in:sent")) return mail.sent;
        if (q.includes("from:mailer-daemon")) return mail.from.includes("mailer-daemon");
        return who.some((address) => `${mail.from} ${mail.to}`.toLowerCase().includes(address));
      });
      return json({ messages: found.sort((a, b) => b.at - a.at).map(({ id }) => ({ id })) });
    }
    const mail = this.mails.find(({ id }) => url.pathname.endsWith(`/messages/${id}`));
    if (!mail) return json({}, 404);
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
afterEach(() => errors.mockRestore());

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
    expect((await api.call(adminDisconnectSalesMailbox, { ...as(), method: "DELETE", params: { mailboxId: box.id } })).status).toBe(204);
    expect(google.calls.at(-1)).toMatchObject({ method: "POST", body: "token=refresh-secret" });
    expect(await board()).toMatchObject({ mail: { mailboxes: [] }, log: [{ personId: person.id, kind: "email" }] });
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
    google.mails = [theirs("hi@night.test", Date.now() - HOUR)];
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
    await change(closed.id, { stage: "closed" });
    await change(dated.id, { nextDate: "2027-02-01", nextStep: "Call" });
    google.mails = [theirs("closed@night.test", Date.now() + 1000), ours("dated@night.test", Date.now() - HOUR)];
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

describe("when something is down", () => {
  it("a reply Claude can't sort is still logged, and given up on after three tries", async () => {
    await add("hi@night.test");
    google.mails = [theirs("hi@night.test", Date.now() - HOUR)];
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

describe("sales emails to people who aren't in the tracker", () => {
  it("offers only sales, never a member or a buyer, and gives Claude the domain, not the address", async () => {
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
      mails.map((mail) => (mail.domain === "brew.test" ? { track: "sponsor", org: "Brew Co", summary: "Asked them to sponsor an event" } : null)),
    );
    await connect();
    expect(await run()).toMatchObject({ found: 1 });
    expect(claude.findSales.mock.calls[0][0].map((mail) => mail.domain).sort()).toEqual(["brew.test", "pipes.test"]);
    expect(JSON.stringify(claude.findSales.mock.calls)).not.toContain("kim@brew.test");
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
