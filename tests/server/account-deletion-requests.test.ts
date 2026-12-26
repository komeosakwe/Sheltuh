import { readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE_ACCOUNT_CONFIRM, HOST_REPLY_DAYS } from "@/lib/account-deletion";
import {
  ACCOUNT_DELETION_REQUEST_RATE_LIMIT,
  cancelAccountDeletion,
  deleteMe,
  getAccountDeletion,
  requestAccountDeletion,
  TRY_AGAIN_SECONDS,
} from "@/lib/server/handlers/account-deletion";
import type { Db } from "@/lib/server/db";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { drainEmailOutbox } from "@/lib/server/email-outbox";
import { formatTicketDate } from "@/lib/server/ticket-email";
import { TestApi } from "./helpers/api";
import { application, approvedOrganiser, draftEvent, signUpAdmin } from "./helpers/fixtures";
import { member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// Host account deletion requests (docs/architecture.md, "Account deletion", "Host requests";
// supabase/migrations/20261231000300_account_deletion_requests.sql).

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: Awaited<ReturnType<typeof signUpAdmin>>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
}, 120_000);

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  vi.stubEnv("ACCOUNT_DELETION", "1");
  vi.spyOn(console, "info").mockImplementation(() => {});
  admin = await signUpAdmin(api);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const request = (token?: string, a: TestApi = api) => a.call(requestAccountDeletion, { token, method: "POST" });
const cancel = (token?: string, a: TestApi = api) => a.call(cancelAccountDeletion, { token, method: "POST" });
const preview = (token?: string) => api.call(getAccountDeletion, { token });

/** An approved organiser with a draft event: a host (private.delete_account answers `host`). Its own emails already sent. */
async function host(displayName = "Static Collective") {
  const organiser = await approvedOrganiser(api, admin, { displayName });
  await draftEvent(api, organiser);
  await api.runDeferred();
  api.sendEmail.mockClear();
  return organiser;
}

/** An application with a Stripe account and no events: a host too, and one support can turn into a non-host. */
async function stripeOnlyHost() {
  const user = await api.signUp();
  const applied = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, displayName: "Stripe Only" } });
  expect(applied.status).toBe(201);
  const organiserId = applied.body.organiserId as string;
  await api.db.query(`update public.organisers set stripe_account_id = $2 where id = $1`, [organiserId, `acct_${organiserId.slice(0, 8)}`]);
  await api.runDeferred();
  api.sendEmail.mockClear();
  return { ...user, organiserId };
}

type RequestRow = { id: string; user_id: string | null; status: string; requested_at: string; resolved_at: string | null };

async function requestsOf(userId?: string): Promise<RequestRow[]> {
  return api.db.query<RequestRow>(
    `select id::text as id, user_id, status, requested_at::text as requested_at, resolved_at::text as resolved_at
       from private.account_deletion_requests where $1::uuid is null or user_id = $1 order by id`,
    [userId ?? null],
  );
}

async function jobs(): Promise<{ status: string; request_id: string }[]> {
  return api.db.query(
    `select status, account_deletion_request_id::text as request_id from private.email_outbox
      where kind = 'account_deletion_request' order by id`,
  );
}

async function hitsOf(userId: string): Promise<number> {
  const [row] = await api.db.query<{ hits: number }>(
    `select hits from private.rate_limits where user_id = $1 and bucket = 'account_deletion_requests'`,
    [userId],
  );
  return row?.hits ?? 0;
}

const sentTo = () => api.sendEmail.mock.calls.map(([m]) => m.to).sort();

/** Support's last step (private.complete_account_deletion). */
async function complete(userId: string): Promise<{ result: string; email: string | null }> {
  const [row] = await api.db.query<{ result: string; email: string | null }>(
    `select result, email from private.complete_account_deletion($1)`,
    [userId],
  );
  return row;
}

async function accountExists(userId: string): Promise<boolean> {
  return (await api.db.query(`select 1 from auth.users where id = $1`, [userId])).length === 1;
}

async function platformEmailHits(): Promise<number> {
  const [row] = await api.db.query<{ hits: number }>(
    `select hits from private.platform_rate_limits where bucket = 'account_deletion_request_emails'`,
  );
  return row?.hits ?? 0;
}

// ---------------------------------------------------------------------------
// POST /api/me/account-deletion
// ---------------------------------------------------------------------------

describe("POST /api/me/account-deletion", () => {
  it("401 signed out, and nothing is written", async () => {
    const res = await request(undefined);
    expect(res.status).toBe(401);
    expect(await requestsOf()).toEqual([]);
  });

  it("a host: 200 with when it was made, private; one open request and one admin email job; the preview shows it", async () => {
    const h = await host();
    const res = await request(h.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(Object.keys(res.body)).toEqual(["requestedAt"]);
    expect(new Date(res.body.requestedAt).toISOString()).toBe(res.body.requestedAt);
    const [row] = await requestsOf(h.userId);
    expect(row).toMatchObject({ status: "open", resolved_at: null });
    expect(new Date(row.requested_at).toISOString()).toBe(res.body.requestedAt);
    expect(await jobs()).toEqual([{ status: "pending", request_id: row.id }]);
    const shown = (await preview(h.token)).body;
    expect(shown.host).toEqual({ name: "Static Collective", requestedAt: res.body.requestedAt });
    expect(shown.requestedAt).toBe(res.body.requestedAt);
  });

  it("asking again answers the same request: no second row, no second email, and the allowance isn't used again", async () => {
    const h = await host();
    const first = await request(h.token);
    await api.runDeferred();
    api.sendEmail.mockClear();
    for (let i = 0; i < ACCOUNT_DELETION_REQUEST_RATE_LIMIT.hits + 2; i++) {
      const again = await request(h.token);
      expect([again.status, again.body]).toEqual([200, first.body]);
    }
    expect(await requestsOf(h.userId)).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
    expect(await hitsOf(h.userId)).toBe(1);
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
  });

  it("a host by a Stripe account alone (no events) can ask too", async () => {
    const h = await stripeOnlyHost();
    expect((await request(h.token)).status).toBe(200);
    expect((await preview(h.token)).body.mode).toBe("host");
  });

  it("409 `delete_instead` for a member and for an application with nothing behind it; nothing written, no allowance used", async () => {
    const m = await member(api);
    const applicant = await api.signUp();
    expect((await api.call(applyAsOrganiser, { token: applicant.token, body: application })).status).toBe(201);
    for (const who of [m, applicant]) {
      const res = await request(who.token);
      expect([res.status, res.body.code]).toEqual([409, "delete_instead"]);
      expect(await hitsOf(who.userId)).toBe(0);
    }
    expect(await requestsOf()).toEqual([]);
    expect(await jobs()).toEqual([]);
  });

  it("409 `admin_account` for an admin, even one who owns a host page; nothing written", async () => {
    const h = await host();
    await api.db.query(`update auth.users set raw_app_meta_data = '{"role":"admin"}'::jsonb where id = $1`, [h.userId]);
    for (const who of [admin, h]) {
      const res = await request(who.token);
      expect([res.status, res.body.code]).toEqual([409, "admin_account"]);
    }
    expect(await requestsOf()).toEqual([]);
  });

  it(`429 past ${ACCOUNT_DELETION_REQUEST_RATE_LIMIT.hits} new requests a day, with Retry-After; an open one still answers`, async () => {
    const h = await host();
    for (let i = 0; i < ACCOUNT_DELETION_REQUEST_RATE_LIMIT.hits; i++) {
      expect((await request(h.token)).status).toBe(200);
      expect((await cancel(h.token)).status).toBe(200);
    }
    const refused = await request(h.token);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe(String(24 * 60 * 60));
    expect(await requestsOf(h.userId)).toHaveLength(ACCOUNT_DELETION_REQUEST_RATE_LIMIT.hits);
    expect((await requestsOf(h.userId)).every((r) => r.status === "withdrawn")).toBe(true);
    // The allowance resets with its window.
    await api.db.query(`update private.rate_limits set window_started_at = now() - interval '25 hours' where user_id = $1`, [h.userId]);
    const opened = await request(h.token);
    expect(opened.status).toBe(200);
    // Allowance used up again: the open request is still what it answers.
    await api.db.query(`update private.rate_limits set hits = $2 where user_id = $1`, [h.userId, ACCOUNT_DELETION_REQUEST_RATE_LIMIT.hits + 1]);
    expect(await request(h.token)).toMatchObject({ status: 200, body: opened.body });
  });

  it("401 when the account was deleted mid-call (the function finds no account)", async () => {
    const [row] = await api.db.query<{ result: string; requested_at: string | null }>(
      `select * from private.request_account_deletion($1, 5, '1 day')`,
      [crypto.randomUUID()],
    );
    expect(row).toEqual({ result: "user_unavailable", requested_at: null });
  });

  it("503 `try_again` with Retry-After on lock trouble; any other error is a 500", async () => {
    const h = await host();
    const failing = (code: string) => {
      const db: Db = {
        query: async (text, params) => {
          if (text.includes("request_account_deletion")) throw Object.assign(new Error("simulated"), { code });
          return api.db.query(text, params);
        },
      };
      return new TestApi(db);
    };
    for (const code of ["40P01", "40001", "55P03"]) {
      const a = failing(code);
      // The same caller, on a TestApi over the failing database.
      const token = a.tokenFor({ userId: h.userId, email: h.email, emailVerified: true, isAdmin: false });
      const res = await request(token, a);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "try_again", String(TRY_AGAIN_SECONDS)]);
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = failing("XX000");
    const token = a.tokenFor({ userId: h.userId, email: h.email, emailVerified: true, isAdmin: false });
    expect((await request(token, a)).status).toBe(500);
    expect(await requestsOf()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The admins' email
// ---------------------------------------------------------------------------

describe("the admins' email", () => {
  it("goes after the response to every admin account: the organiser's name and the dates, never the host's email or id", async () => {
    const second = await signUpAdmin(api);
    const h = await host("Static Collective");
    const res = await request(h.token);
    expect(api.sendEmail).not.toHaveBeenCalled();
    await api.runDeferred();
    expect(sentTo()).toEqual([admin.email, second.email].sort());
    const [message] = api.sendEmail.mock.calls[0];
    expect(message.subject).toBe("Host asked to delete their account");
    expect(message.text).toContain("Organiser: Static Collective");
    const requestedAt = res.body.requestedAt as string;
    const replyBy = new Date(new Date(requestedAt).getTime() + HOST_REPLY_DAYS * 86_400_000).toISOString();
    const [{ id }] = await requestsOf(h.userId);
    expect(message.text).toContain(`Request ${id}. They asked on ${formatTicketDate(requestedAt)}`);
    expect(message.html).toContain(`Request ${id}.`);
    expect(message.text).toContain(`we told them we’d reply by ${formatTicketDate(replyBy)}`);
    expect(message.text).not.toMatch(/done by|then delete/);
    for (const part of [message.subject, message.text, message.html]) {
      expect(part).not.toContain(h.email);
      expect(part).not.toContain(h.userId);
    }
    expect(await jobs()).toEqual([{ status: "sent", request_id: expect.any(String) }]);
    // The job itself holds nothing about the person.
    const [job] = await api.db.query<{ job: string }>(
      `select row_to_json(j)::text as job from private.email_outbox j where j.kind = 'account_deletion_request'`,
    );
    expect(job.job).not.toContain("@");
    expect(job.job).not.toContain(h.userId);
  });

  it("goes to ADMIN_NOTIFY_EMAILS instead when it's set", async () => {
    api.adminNotifyEmails = ["ops@sheltuh.test", "kome@sheltuh.test"];
    const h = await host();
    await request(h.token);
    await api.runDeferred();
    expect(sentTo()).toEqual(["kome@sheltuh.test", "ops@sheltuh.test"]);
  });

  it("isn't sent once the host cancels first: the waiting job is dropped", async () => {
    const h = await host();
    await request(h.token);
    expect((await cancel(h.token)).status).toBe(200);
    expect(await jobs()).toEqual([]);
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
  });

  it("a job a worker had taken when the request closed is skipped by the sender, not sent", async () => {
    const h = await host();
    await request(h.token);
    // A worker leased it and died (the lease expired): the trigger leaves a job that isn't pending to its sender.
    await api.db.query(
      `update private.email_outbox set status = 'sending', lease_token = gen_random_uuid(), lease_expires_at = now() - interval '1 second',
              attempts = 1 where kind = 'account_deletion_request'`,
    );
    await cancel(h.token);
    expect(await jobs()).toEqual([{ status: "sending", request_id: expect.any(String) }]);
    const summary = await drainEmailOutbox(api.deps, { kind: "account_deletion_request" });
    expect(summary).toMatchObject({ claimed: 1, sent: 0 });
    expect(api.sendEmail).not.toHaveBeenCalled();
    expect(await jobs()).toEqual([{ status: "failed", request_id: expect.any(String) }]);
  });

  it("is leased only by name (a previous release never takes it), and the cron's full drain sends it", async () => {
    const h = await host();
    await request(h.token);
    const lease = (kind: string | null) =>
      api.db.query<{ job_kind: string }>(`select job_kind from private.lease_outbox_jobs(10, '2 minutes', 6, null, $1)`, [kind]);
    expect((await lease(null)).map((j) => j.job_kind)).not.toContain("account_deletion_request");
    await drainEmailOutbox(api.deps);
    expect(sentTo()).toEqual([admin.email]);
    expect(await jobs()).toEqual([{ status: "sent", request_id: expect.any(String) }]);
  });

  it("the outbox ties the kind to its key: no job of it without a request, and no other key with it", async () => {
    const h = await host();
    await request(h.token);
    const [{ id }] = await requestsOf(h.userId);
    await expect(api.db.query(`insert into private.email_outbox (kind) values ('account_deletion_request')`)).rejects.toMatchObject({
      code: "23514",
    });
    await expect(
      api.db.query(`insert into private.email_outbox (kind, account_deletion_request_id, organiser_id) values ('account_deletion_request', $1, $2)`, [
        id,
        h.organiserId,
      ]),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      api.db.query(`insert into private.email_outbox (kind, organiser_id, account_deletion_request_id) values ('organiser_review', $1, $2)`, [
        h.organiserId,
        id,
      ]),
    ).rejects.toMatchObject({ code: "23514" });
    // One job per request, ever.
    await expect(
      api.db.query(`insert into private.email_outbox (kind, account_deletion_request_id) values ('account_deletion_request', $1)`, [id]),
    ).rejects.toMatchObject({ code: "23505" });
  });
});

// ---------------------------------------------------------------------------
// POST /api/me/account-deletion/cancel
// ---------------------------------------------------------------------------

describe("the admins' email caps", () => {
  it("20 a day platform-wide: past that a new request is still made (200, in the queue) but emails nobody", async () => {
    const h = await host();
    await request(h.token);
    expect(await platformEmailHits()).toBe(1);
    await cancel(h.token);
    // The cap used up by others.
    await api.db.query(`update private.platform_rate_limits set hits = 20 where bucket = 'account_deletion_request_emails'`);
    const other = await host("Other Collective");
    const res = await request(other.token);
    expect(res.status).toBe(200);
    expect((await requestsOf(other.userId)).map((r) => r.status)).toEqual(["open"]);
    expect(await jobs()).toEqual([]);
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
    // Its window over, the next new request emails again.
    await api.db.query(
      `update private.platform_rate_limits set window_started_at = now() - interval '25 hours' where bucket = 'account_deletion_request_emails'`,
    );
    const third = await host("Third Collective");
    expect((await request(third.token)).status).toBe(200);
    await api.runDeferred();
    expect(sentTo()).toEqual([admin.email]);
  });

  it("a request held back by a recent cancel doesn't use the platform cap, and asking again for an open one never does", async () => {
    const h = await host();
    await request(h.token);
    await cancel(h.token);
    await request(h.token);
    await request(h.token);
    expect(await platformEmailHits()).toBe(1);
    expect(await jobs()).toEqual([]);
  });
});

describe("POST /api/me/account-deletion/cancel", () => {
  it("401 signed out", async () => {
    expect((await cancel(undefined)).status).toBe(401);
  });

  it("withdraws the open request: 200 `{requestedAt: null}`, private; the preview shows none; idempotent", async () => {
    const h = await host();
    await request(h.token);
    const res = await cancel(h.token);
    expect([res.status, res.body, res.headers.get("cache-control")]).toEqual([200, { requestedAt: null }, "private, no-store"]);
    const [row] = await requestsOf(h.userId);
    expect(row.status).toBe("withdrawn");
    expect(row.resolved_at).not.toBeNull();
    expect((await preview(h.token)).body.host).toEqual({ name: "Static Collective", requestedAt: null });
    expect(await cancel(h.token)).toMatchObject({ status: 200, body: { requestedAt: null } });
    expect(await requestsOf(h.userId)).toEqual([row]);
  });

  it("asking again after cancelling makes a new request; within 24 hours of the cancel it emails nobody, later it does", async () => {
    const h = await host();
    await request(h.token);
    await api.runDeferred();
    await cancel(h.token);
    api.sendEmail.mockClear();
    expect((await request(h.token)).status).toBe(200);
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["withdrawn", "open"]);
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
    // The first request's job is the only one (sent); the new open request has none.
    expect(await jobs()).toEqual([{ status: "sent", request_id: (await requestsOf(h.userId))[0].id }]);
    // A withdrawal more than 24 hours old doesn't hold the email back.
    const other = await host("Other Collective");
    await api.db.query(
      `insert into private.account_deletion_requests (user_id, status, requested_at, resolved_at)
       values ($1, 'withdrawn', now() - interval '3 days', now() - interval '25 hours')`,
      [other.userId],
    );
    expect((await request(other.token)).status).toBe(200);
    await api.runDeferred();
    expect(sentTo()).toEqual([admin.email]);
  });

  it("503 `try_again` with Retry-After on lock trouble; any other error is a 500", async () => {
    const h = await host();
    await request(h.token);
    const failing = (code: string) =>
      new TestApi({
        query: async (text, params) => {
          if (text.includes("withdraw_account_deletion")) throw Object.assign(new Error("simulated"), { code });
          return api.db.query(text, params);
        },
      } satisfies Db);
    for (const code of ["40P01", "40001", "55P03"]) {
      const a = failing(code);
      const token = a.tokenFor({ userId: h.userId, email: h.email, emailVerified: true, isAdmin: false });
      const res = await cancel(token, a);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "try_again", String(TRY_AGAIN_SECONDS)]);
      expect(res.body.error).toBe("We couldn't cancel your request just now. Try again in a moment.");
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = failing("XX000");
    const token = a.tokenFor({ userId: h.userId, email: h.email, emailVerified: true, isAdmin: false });
    expect((await cancel(token, a)).status).toBe(500);
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["open"]);
  });

  it("only ever the caller's own: another host's cancel, or a member's, leaves it open", async () => {
    const h = await host("Static Collective");
    const other = await host("Other Collective");
    const m = await member(api);
    await request(h.token);
    for (const who of [other, m]) expect(await cancel(who.token)).toMatchObject({ status: 200, body: { requestedAt: null } });
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["open"]);
  });
});

// ---------------------------------------------------------------------------
// The table's rules, and the deletion closing a request
// ---------------------------------------------------------------------------

describe("switched off (ACCOUNT_DELETION unset, or anything but 1)", () => {
  it.each([undefined, "", "0", "true"])("%j: every route refuses a member and a host, and nothing changes", async (value) => {
    const h = await stripeOnlyHost();
    const member = await api.signUp();
    expect((await request(h.token)).status).toBe(200);
    vi.stubEnv("ACCOUNT_DELETION", value);
    for (const token of [member.token, h.token]) {
      const answers = [
        await api.call(getAccountDeletion, { token }),
        await api.call(deleteMe, { token, method: "DELETE", body: { confirm: DELETE_ACCOUNT_CONFIRM } }),
        await request(token),
        await cancel(token),
      ];
      expect(answers.map((r) => [r.status, r.body.code])).toEqual(answers.map(() => [503, "account_deletion_unavailable"]));
      expect(answers[1].body.error).toContain("support@sheltuh.com.au");
    }
    expect((await api.call(getAccountDeletion, {})).status).toBe(401);
    expect(await api.db.query(`select 1 from auth.users where id = any($1)`, [[member.userId, h.userId]])).toHaveLength(2);
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["open"]);
  });
});

describe("the requests table", () => {
  it("one open request per account, and an open request names its account", async () => {
    const h = await host();
    await request(h.token);
    await expect(api.db.query(`insert into private.account_deletion_requests (user_id) values ($1)`, [h.userId])).rejects.toMatchObject({
      code: "23505",
    });
    await expect(api.db.query(`insert into private.account_deletion_requests (user_id) values (null)`)).rejects.toMatchObject({
      code: "23514",
    });
  });

  it("a closed request stays closed; requested_at never changes; user_id only ever becomes null", async () => {
    const h = await host();
    const other = await member(api);
    await request(h.token);
    const [{ id }] = await requestsOf(h.userId);
    await expect(
      api.db.query(`update private.account_deletion_requests set requested_at = now() - interval '1 day' where id = $1`, [id]),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(api.db.query(`update private.account_deletion_requests set user_id = $2 where id = $1`, [id, other.userId])).rejects.toMatchObject({
      code: "23514",
    });
    await cancel(h.token);
    for (const set of [`status = 'open', resolved_at = null`, `status = 'completed'`, `resolved_at = now() + interval '1 hour'`]) {
      await expect(api.db.query(`update private.account_deletion_requests set ${set} where id = $1`, [id])).rejects.toMatchObject({
        code: "23514",
      });
    }
  });

  it("support's procedure: the host closed, complete_account_deletion deletes the account and completes its request, dropping a waiting email", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    const [{ id }] = await requestsOf(h.userId);
    // Still a host: refused as delete_account refuses it, and nothing changes.
    expect(await complete(h.userId)).toEqual({ result: "host", email: null });
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["open"]);
    expect(await jobs()).toEqual([{ status: "pending", request_id: id }]);
    // Support closes the host (here: no Stripe account any more), then completes the request.
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    expect(await complete(h.userId)).toEqual({ result: "deleted", email: h.email });
    expect(await accountExists(h.userId)).toBe(false);
    const [row] = await api.db.query<RequestRow>(
      `select id::text as id, user_id, status, requested_at::text as requested_at, resolved_at::text as resolved_at
         from private.account_deletion_requests where id = $1`,
      [id],
    );
    expect(row).toMatchObject({ user_id: null, status: "completed" });
    expect(row.resolved_at).not.toBeNull();
    expect(await jobs()).toEqual([]);
  });

  it("the runbook's closing script (docs/supabase-setup.md) fails unless the account was deleted", async () => {
    const docs = readFileSync(path.resolve(import.meta.dirname, "../../docs/supabase-setup.md"), "utf8");
    const closing = docs.split("do $$").find((block) => block.includes("from private.complete_account_deletion("));
    if (!closing) throw new Error("The closing script isn't in docs/supabase-setup.md");
    const run = (userId: string) => api.db.query(`do $$${closing.slice(0, closing.indexOf("end $$;"))}end $$`.replaceAll("<user_id>", userId));
    const h = await stripeOnlyHost();
    // Nobody asked, then still a host: an error each time, and nothing deleted.
    await expect(run(h.userId)).rejects.toThrow("Not deleted (not_requested)");
    await request(h.token);
    await expect(run(h.userId)).rejects.toThrow("Not deleted (host)");
    expect(await accountExists(h.userId)).toBe(true);
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    await run(h.userId);
    expect(await accountExists(h.userId)).toBe(false);
    await expect(run(h.userId)).rejects.toThrow("Not deleted (gone)");
  });

  it("DELETE /api/me of an account with an open request (no longer a host) is a 204 and completes it", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    await api.runDeferred();
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    // Support closed the host page: delete mode, and the open request is still shown, so it can be cancelled.
    const shown = (await preview(h.token)).body;
    expect(shown.mode).toBe("delete");
    expect(shown.host).toBeUndefined();
    expect(shown.requestedAt).toBe(new Date((await requestsOf(h.userId))[0].requested_at).toISOString());
    const res = await api.call(deleteMe, { token: h.token, body: { confirm: DELETE_ACCOUNT_CONFIRM }, method: "DELETE" });
    expect(res.status).toBe(204);
    expect((await requestsOf()).map((r) => [r.user_id, r.status])).toEqual([[null, "completed"]]);
    // The sent email's job stays as the record that it went.
    expect(await jobs()).toEqual([{ status: "sent", request_id: expect.any(String) }]);
  });

  it("after a cancel, support's completion deletes nothing (`not_requested`); the member's own later deletion leaves it withdrawn", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    await cancel(h.token);
    // Support had already closed the host page: the account is no longer a host, and still it isn't deleted.
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    expect(await complete(h.userId)).toEqual({ result: "not_requested", email: null });
    expect(await accountExists(h.userId)).toBe(true);
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["withdrawn"]);
    // The person deletes it themselves later (now allowed): the withdrawn row loses its account id and stays withdrawn.
    const res = await api.call(deleteMe, { token: h.token, body: { confirm: DELETE_ACCOUNT_CONFIRM }, method: "DELETE" });
    expect(res.status).toBe(204);
    expect((await requestsOf()).map((r) => [r.user_id, r.status])).toEqual([[null, "withdrawn"]]);
  });
});

// ---------------------------------------------------------------------------
// Support's completion (private.complete_account_deletion)
// ---------------------------------------------------------------------------

describe("complete_account_deletion", () => {
  it("an open request whose host page is closed: `deleted` with the confirmed email, the request completed", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    expect(await complete(h.userId)).toEqual({ result: "deleted", email: h.email });
    expect((await requestsOf()).map((r) => [r.user_id, r.status])).toEqual([[null, "completed"]]);
    // Again: the account is gone.
    expect(await complete(h.userId)).toEqual({ result: "gone", email: null });
  });

  it("`not_requested` for an account that never asked (a member, or a host): nothing deleted", async () => {
    const m = await member(api);
    const h = await host();
    for (const who of [m, h]) {
      expect(await complete(who.userId)).toEqual({ result: "not_requested", email: null });
      expect(await accountExists(who.userId)).toBe(true);
    }
    expect(await requestsOf()).toEqual([]);
  });

  it("`gone` for an account that doesn't exist; a null id is a 22023", async () => {
    expect(await complete(crypto.randomUUID())).toEqual({ result: "gone", email: null });
    await expect(api.db.query(`select * from private.complete_account_deletion(null)`)).rejects.toMatchObject({ code: "22023" });
  });

  it("an admin with an open request (made before the role): `admin`, nothing deleted, the request stays open", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    await api.db.query(`update auth.users set raw_app_meta_data = '{"role":"admin"}' where id = $1`, [h.userId]);
    expect(await complete(h.userId)).toEqual({ result: "admin", email: null });
    expect(await accountExists(h.userId)).toBe(true);
    expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["open"]);
  });
});

// ---------------------------------------------------------------------------
// Races, on a real Postgres server (TEST_DATABASE_URL): PGlite is one connection
// ---------------------------------------------------------------------------

describe.skipIf(!process.env.TEST_DATABASE_URL)("concurrency (real Postgres only)", () => {
  function connections(n: number) {
    return Array.from({ length: n }, () => postgres(serverUrl as string, { max: 1, onnotice: () => {} }));
  }

  /** Resolves once `conn`'s backend is waiting on a lock. */
  async function blocked(conn: postgres.Sql) {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid");
    return async () => {
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]);
        if (row?.wait_event_type === "Lock") return;
        if (i > 400) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
  }

  const requestSql = `select result, requested_at from private.request_account_deletion($1, 5, '1 day')`;

  it("concurrent requests are one request, with one email job; every call answers its time", async () => {
    for (let round = 0; round < 3; round++) {
      const h = await host(`Racing ${round}`);
      const results = await Promise.all([request(h.token), request(h.token), request(h.token), request(h.token)]);
      for (const res of results) expect(res.status).toBe(200);
      expect(new Set(results.map((r) => r.body.requestedAt)).size).toBe(1);
      expect(await requestsOf(h.userId)).toHaveLength(1);
    }
    expect(await jobs()).toHaveLength(3);
  });

  it("requests racing cancels: always one consistent end, an open request with its job or none open and no waiting job", async () => {
    const h = await host();
    for (let round = 0; round < 6; round++) {
      const results = await Promise.all([request(h.token), cancel(h.token), request(h.token), cancel(h.token)]);
      for (const res of results) expect([200, 429]).toContain(res.status);
      const open = (await requestsOf(h.userId)).filter((r) => r.status === "open");
      expect(open.length).toBeLessThanOrEqual(1);
      // A waiting email is only ever an open request's (a re-request within 24 hours of a cancel has none).
      const pending = (await jobs()).filter((j) => j.status === "pending");
      expect(pending.length).toBeLessThanOrEqual(open.length);
      for (const j of pending) expect(open.map((r) => r.id)).toContain(j.request_id);
      await cancel(h.token);
      await api.db.query(`delete from private.rate_limits where user_id = $1`, [h.userId]);
    }
  });

  it("a deletion committed while a request waits on the account: `user_unavailable`, no orphan request", async () => {
    const h = await stripeOnlyHost();
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    const [deleter, requester] = connections(2);
    const requesterBlocked = await blocked(requester);
    try {
      await deleter.unsafe("begin");
      const [deleted] = await deleter.unsafe(`select result from private.delete_account($1)`, [h.userId]);
      expect(deleted.result).toBe("deleted");
      const asked = requester.unsafe(requestSql, [h.userId]).then(([r]) => r.result as string);
      await requesterBlocked();
      await deleter.unsafe("commit");
      expect(await asked).toBe("user_unavailable");
      expect(await requestsOf()).toEqual([]);
      expect(await jobs()).toEqual([]);
    } finally {
      await deleter.unsafe("rollback").catch(() => {});
      await Promise.all([deleter.end(), requester.end()]);
    }
  });

  it("support's deletion waiting on a request in flight: the request commits, then the deletion completes it and drops its email", async () => {
    const h = await stripeOnlyHost();
    const [requester, support] = connections(2);
    const supportBlocked = await blocked(support);
    try {
      await requester.unsafe("begin");
      const [asked] = await requester.unsafe(requestSql, [h.userId]);
      expect(asked.result).toBe("requested");
      // Support closes the host and deletes the account in one transaction; the deletion waits on the request's lock.
      await support.unsafe("begin");
      await support.unsafe(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
      const deletion = support.unsafe(`select result from private.delete_account($1)`, [h.userId]).then(([r]) => r.result as string);
      await supportBlocked();
      await requester.unsafe("commit");
      expect(await deletion).toBe("deleted");
      await support.unsafe("commit");
      expect((await requestsOf()).map((r) => [r.user_id, r.status])).toEqual([[null, "completed"]]);
      expect(await jobs()).toEqual([]);
    } finally {
      await requester.unsafe("rollback").catch(() => {});
      await support.unsafe("rollback").catch(() => {});
      await Promise.all([requester.end(), support.end()]);
    }
  });

  it("a lock on the account held past the 5-second lock timeout: 503 `try_again`, and nothing changed", { timeout: 30_000 }, async () => {
    const h = await host();
    const [holder] = connections(1);
    try {
      await holder.unsafe("begin");
      await holder.unsafe(`select 1 from auth.users where id = $1 for update`, [h.userId]);
      const res = await request(h.token);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "try_again", String(TRY_AGAIN_SECONDS)]);
      await holder.unsafe("commit");
      expect(await requestsOf()).toEqual([]);
      expect(await hitsOf(h.userId)).toBe(0);
      expect((await request(h.token)).status).toBe(200);
    } finally {
      await holder.unsafe("rollback").catch(() => {});
      await holder.end();
    }
  });

  it("a cancel racing support's completion: either the cancel wins and nothing is deleted, or the deletion wins and the cancel finds none", async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < 8; round++) {
      const h = await stripeOnlyHost();
      await request(h.token);
      await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
      const [canceller, support] = connections(2);
      try {
        const [withdrawn, completed] = await Promise.all([
          canceller.unsafe(`select private.withdraw_account_deletion($1) as r`, [h.userId]).then(([r]) => r.r as string),
          support.unsafe(`select result from private.complete_account_deletion($1)`, [h.userId]).then(([r]) => r.result as string),
        ]);
        outcomes.add(`${withdrawn}/${completed}`);
        if (withdrawn === "withdrawn") {
          // Never "withdrawn, then deleted anyway".
          expect(completed).toBe("not_requested");
          expect(await accountExists(h.userId)).toBe(true);
          expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["withdrawn"]);
        } else {
          expect([withdrawn, completed]).toEqual(["none", "deleted"]);
          expect(await accountExists(h.userId)).toBe(false);
        }
        expect((await jobs()).filter((j) => j.status === "pending")).toEqual([]);
      } finally {
        await Promise.all([canceller.end(), support.end()]);
      }
    }
    expect([...outcomes].every((o) => o === "withdrawn/not_requested" || o === "none/deleted")).toBe(true);
  });

  it("a cancel committed while support's completion waits on it: `not_requested`, the account kept", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    const [canceller, support] = connections(2);
    const supportBlocked = await blocked(support);
    try {
      await canceller.unsafe("begin");
      const [w] = await canceller.unsafe(`select private.withdraw_account_deletion($1) as r`, [h.userId]);
      expect(w.r).toBe("withdrawn");
      const completion = support.unsafe(`select result from private.complete_account_deletion($1)`, [h.userId]).then(([r]) => r.result as string);
      await supportBlocked();
      await canceller.unsafe("commit");
      expect(await completion).toBe("not_requested");
      expect(await accountExists(h.userId)).toBe(true);
      expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["withdrawn"]);
    } finally {
      await canceller.unsafe("rollback").catch(() => {});
      await Promise.all([canceller.end(), support.end()]);
    }
  });

  it("a cancel made while support's completion is in progress waits, then finds none open once it's deleted", async () => {
    const h = await stripeOnlyHost();
    await request(h.token);
    await api.db.query(`update public.organisers set stripe_account_id = null where id = $1`, [h.organiserId]);
    const [support, canceller] = connections(2);
    const cancellerBlocked = await blocked(canceller);
    try {
      await support.unsafe("begin");
      const [done] = await support.unsafe(`select result from private.complete_account_deletion($1)`, [h.userId]);
      expect(done.result).toBe("deleted");
      const cancelled = canceller.unsafe(`select private.withdraw_account_deletion($1) as r`, [h.userId]).then(([r]) => r.r as string);
      await cancellerBlocked();
      await support.unsafe("commit");
      expect(await cancelled).toBe("none");
      expect((await requestsOf()).map((r) => [r.user_id, r.status])).toEqual([[null, "completed"]]);
    } finally {
      await support.unsafe("rollback").catch(() => {});
      await Promise.all([support.end(), canceller.end()]);
    }
  });

  it("the runbook's script holding the request past the 5-second lock timeout: the host's cancel is a 503 `try_again`, then works", { timeout: 30_000 }, async () => {
    const h = await host();
    await request(h.token);
    const [support] = connections(1);
    try {
      await support.unsafe("begin");
      // The runbook's first statement: the account, then its open request, for update.
      await support.unsafe(`select 1 from auth.users where id = $1 for update`, [h.userId]);
      const locked = await support.unsafe(
        `select 1 from private.account_deletion_requests where user_id = $1 and status = 'open' for update`,
        [h.userId],
      );
      expect(locked).toHaveLength(1);
      const res = await cancel(h.token);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([503, "try_again", String(TRY_AGAIN_SECONDS)]);
      await support.unsafe("rollback");
      expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["open"]);
      expect(await cancel(h.token)).toMatchObject({ status: 200, body: { requestedAt: null } });
      expect((await requestsOf(h.userId)).map((r) => r.status)).toEqual(["withdrawn"]);
    } finally {
      await support.unsafe("rollback").catch(() => {});
      await support.end();
    }
  });
});
