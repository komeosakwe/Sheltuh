import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/server/http";
import {
  cancelMyAccountDeletion,
  getMyAccountDeletion,
  requestMyAccountDeletion,
  requestOutcome,
} from "@/lib/server/handlers/account-deletion";
import { TestApi } from "./helpers/api";
import { approvedOrganiser } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * /account/delete's API (docs/architecture.md, "Account deletion requests"):
 * GET and POST /api/me/account-deletion over
 * private.request_account_deletion. A request is only recorded; support
 * deletes the account by hand.
 */

let api: TestApi;
let reset: () => Promise<void>;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
});

const get = (token: string | undefined) => api.call(getMyAccountDeletion, { token });
const post = (token: string | undefined) => api.call(requestMyAccountDeletion, { token, method: "POST" });
const cancel = (token: string | undefined) => api.call(cancelMyAccountDeletion, { token, method: "POST" });

interface RequestRow {
  user_id: string | null;
  status: string;
  requested_at: Date;
  resolved_at: Date | null;
}

const rows = (userId?: string) =>
  api.db.query<RequestRow>(
    `select user_id, status, requested_at, resolved_at from private.account_deletion_requests
      where $1::uuid is null or user_id = $1 order by id`,
    [userId ?? null],
  );

describe("account deletion requests", () => {
  it("need a signed-in caller, and record nothing for a signed-out one", async () => {
    expect((await get(undefined)).status).toBe(401);
    expect((await post(undefined)).status).toBe(401);
    expect((await post("not-a-real-token")).status).toBe(401);
    expect(await rows()).toEqual([]);
  });

  it("records one open request for the caller, private and uncached, and GET shows it on a revisit", async () => {
    const m = await api.signUp();
    const before = await get(m.token);
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ requested: false });
    expect(before.headers.get("cache-control")).toBe("private, no-store");

    const res = await post(m.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({ requested: true, requestedAt: expect.any(String) });
    const [row] = await rows(m.userId);
    expect(row).toMatchObject({ user_id: m.userId, status: "open", resolved_at: null });
    expect(res.body.requestedAt).toBe(new Date(row.requested_at).toISOString());

    const after = await get(m.token);
    expect(after.body).toEqual({ requested: true, requestedAt: res.body.requestedAt });
  });

  it("is idempotent: asking again (also at once) answers the same open request", async () => {
    const m = await api.signUp();
    const first = await post(m.token);
    const again = await Promise.all(Array.from({ length: 4 }, () => post(m.token)));
    for (const res of again) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual(first.body);
    }
    expect(await rows(m.userId)).toHaveLength(1);

    const other = await api.signUp();
    const concurrent = await Promise.all(Array.from({ length: 5 }, () => post(other.token)));
    expect(new Set(concurrent.map((r) => r.body.requestedAt)).size).toBe(1);
    expect(await rows(other.userId)).toHaveLength(1);
  });

  it("doesn't need a verified email", async () => {
    const unverified = await api.signUp({ emailVerified: false });
    expect((await post(unverified.token)).status).toBe(200);
    expect(await rows(unverified.userId)).toHaveLength(1);
  });

  it("other people can't see or make anyone else's request: each caller only ever gets their own", async () => {
    const a = await api.signUp();
    const b = await api.signUp();
    await post(a.token);
    expect((await get(b.token)).body).toEqual({ requested: false });
    // B asking makes B's own request; A's is untouched.
    const own = await post(b.token);
    expect(own.status).toBe(200);
    expect((await rows(a.userId)).map((r) => r.user_id)).toEqual([a.userId]);
    expect((await rows(b.userId)).map((r) => r.user_id)).toEqual([b.userId]);
    // The handlers take no id from the request: a body or query naming A changes nothing.
    const sneaky = await api.call(requestMyAccountDeletion, { token: b.token, method: "POST", body: { userId: a.userId } });
    expect(sneaky.body).toEqual(own.body);
    const peek = await api.call(getMyAccountDeletion, { token: b.token, query: { userId: a.userId } });
    expect(peek.body).toEqual(own.body);
    expect(await rows()).toHaveLength(2);
  });

  it("a request support closed is no longer shown, and the person can ask again", async () => {
    const m = await api.signUp();
    await post(m.token);
    await api.db.query(
      `update private.account_deletion_requests set status = 'withdrawn', resolved_at = now() where user_id = $1 and status = 'open'`,
      [m.userId],
    );
    expect((await get(m.token)).body).toEqual({ requested: false });
    expect((await post(m.token)).body.requested).toBe(true);
    expect((await rows(m.userId)).map((r) => r.status)).toEqual(["withdrawn", "open"]);
  });

  it("support's call: complete_account_deletion takes the account from the request, completes it and deletes the user, returning the email", async () => {
    const m = await api.signUp();
    const other = await api.signUp();
    await post(m.token);
    await post(other.token);
    const [{ id }] = await api.db.query<{ id: string }>(
      `select id from private.account_deletion_requests where user_id = $1`,
      [m.userId],
    );
    // docs/supabase-setup.md, "Account deletion requests": this exact call.
    const [done] = await api.db.query<{ result: string; email: string | null }>(
      `select * from private.complete_account_deletion($1)`,
      [id],
    );
    expect(done).toEqual({ result: "deleted", email: m.email });
    expect(await api.db.query(`select id from auth.users where id = $1`, [m.userId])).toEqual([]);
    // The FK's set-null kept the row, completed, with no user; the open-has-user check held.
    const [row] = await api.db.query<RequestRow>(
      `select user_id, status, requested_at, resolved_at from private.account_deletion_requests where id = $1`,
      [id],
    );
    expect(row).toMatchObject({ user_id: null, status: "completed" });
    expect(row.resolved_at).not.toBeNull();
    // Only that request's account: the other person's account and request are untouched.
    expect(await api.db.query(`select id from auth.users where id = $1`, [other.userId])).toHaveLength(1);
    expect((await rows(other.userId)).map((r) => r.status)).toEqual(["open"]);
    // Again: no longer open.
    const [again] = await api.db.query<{ result: string; email: string | null }>(
      `select * from private.complete_account_deletion($1)`,
      [id],
    );
    expect(again).toEqual({ result: "not_open", email: null });
    const [missing] = await api.db.query<{ result: string }>(`select * from private.complete_account_deletion(-1)`);
    expect(missing.result).toBe("not_found");
  });

  it("an organiser's owner is refused by name, with nothing changed", async () => {
    const admin = await api.signUp({ admin: true });
    const owner = await approvedOrganiser(api, admin);
    await post(owner.token);
    const [{ id }] = await api.db.query<{ id: string }>(
      `select id from private.account_deletion_requests where user_id = $1`,
      [owner.userId],
    );
    const [res] = await api.db.query<{ result: string; email: string | null }>(
      `select * from private.complete_account_deletion($1)`,
      [id],
    );
    expect(res.result).toBe("organiser_owner");
    expect(res.email).toEqual(expect.stringContaining("@"));
    expect((await rows(owner.userId)).map((r) => r.status)).toEqual(["open"]);
    expect(await api.db.query(`select id from auth.users where id = $1`, [owner.userId])).toHaveLength(1);
  });

  it("an account deleted some other way (the dashboard) isn't blocked: its open request becomes completed", async () => {
    const m = await api.signUp();
    await post(m.token);
    await api.db.query(`delete from auth.users where id = $1`, [m.userId]);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ user_id: null, status: "completed" });
    expect(all[0].resolved_at).not.toBeNull();
    // A withdrawn request keeps its status when the account goes later.
    const w = await api.signUp();
    await post(w.token);
    await cancel(w.token);
    await api.db.query(`delete from auth.users where id = $1`, [w.userId]);
    expect((await rows()).map((r) => r.status)).toEqual(["completed", "withdrawn"]);
    // The invariant itself stays: an open request can't be made to lose its account by hand either way.
    const o = await api.signUp();
    await post(o.token);
    await api.db.query(`update private.account_deletion_requests set user_id = null where user_id = $1`, [o.userId]);
    expect((await rows()).map((r) => r.status)).toEqual(["completed", "withdrawn", "completed"]);
    await expect(
      api.db.query(`insert into private.account_deletion_requests (user_id, status) values (null, 'open')`),
    ).rejects.toThrow();
  });

  it("Cancel my request: withdraws the caller's own open request only, idempotently; they can ask again", async () => {
    expect((await cancel(undefined)).status).toBe(401);
    const a = await api.signUp();
    const b = await api.signUp();
    await post(a.token);
    await post(b.token);
    const res = await cancel(a.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({ requested: false });
    expect((await get(a.token)).body).toEqual({ requested: false });
    const [row] = await rows(a.userId);
    expect(row.status).toBe("withdrawn");
    expect(row.resolved_at).not.toBeNull();
    // B's is untouched, and a second cancel changes nothing.
    expect((await rows(b.userId)).map((r) => r.status)).toEqual(["open"]);
    expect((await cancel(a.token)).body).toEqual({ requested: false });
    expect(await rows(a.userId)).toHaveLength(1);
    // Nothing open: support's call finds nothing to delete.
    const [{ id }] = await api.db.query<{ id: string }>(`select id from private.account_deletion_requests where user_id = $1`, [a.userId]);
    expect((await api.db.query<{ result: string }>(`select * from private.complete_account_deletion($1)`, [id]))[0].result).toBe("not_open");
    expect((await post(a.token)).body.requested).toBe(true);
    expect((await rows(a.userId)).map((r) => r.status)).toEqual(["withdrawn", "open"]);
  });

  it("the account deleted mid-call is a 401 and records nothing", async () => {
    const m = await api.signUp();
    await api.db.query(`delete from auth.users where id = $1`, [m.userId]);
    expect((await post(m.token)).status).toBe(401);
    expect(await rows()).toEqual([]);
  });

  it("never makes up a time: an 'exists' closed before its read (no requested_at) is no open request", () => {
    expect(requestOutcome({ result: "exists", requested_at: null })).toEqual({ requested: false });
    expect(requestOutcome({ result: "exists", requested_at: "2026-12-02T01:00:00.000Z" })).toEqual({
      requested: true,
      requestedAt: "2026-12-02T01:00:00.000Z",
    });
    expect(() => requestOutcome({ result: "user_unavailable", requested_at: null })).toThrow(HttpError);
  });

  it("the runbook's audit-log clean-up matches the account exactly: ann's entries, never joann's", async () => {
    // A stand-in for Supabase's auth.audit_log_entries (not in the test stubs): payload is json, as GoTrue's.
    await api.db.query(`create table auth.audit_log_entries (id uuid primary key default gen_random_uuid(), payload json)`);
    try {
      const ann = "11111111-1111-4111-8111-111111111111";
      const joann = "22222222-2222-4222-8222-222222222222";
      await api.db.query(
        `insert into auth.audit_log_entries (payload) values
           (json_build_object('action', 'login', 'actor_id', $1::text, 'actor_username', 'Ann@Example.com', 'traits', json_build_object('provider', 'email'))),
           (json_build_object('action', 'user_modified', 'actor_id', '33333333-3333-4333-8333-333333333333', 'actor_username', 'admin@sheltuh.test',
                              'traits', json_build_object('user_id', $1::text, 'user_email', 'ann@example.com'))),
           (json_build_object('action', 'login', 'actor_id', $2::text, 'actor_username', 'joann@example.com', 'traits', json_build_object('provider', 'email'))),
           (json_build_object('action', 'user_modified', 'actor_id', '33333333-3333-4333-8333-333333333333', 'actor_username', 'admin@sheltuh.test',
                              'traits', json_build_object('user_id', $2::text, 'user_email', 'joann@example.com')))`,
        [ann, joann],
      );
      // docs/supabase-setup.md, "Account deletion requests": the same predicate, with the placeholders filled in.
      const where = `payload->>'actor_id' = $1
          or payload->'traits'->>'user_id' = $1
          or lower(payload->>'actor_username') = lower($2)
          or lower(payload->'traits'->>'user_email') = lower($2)`;
      const [{ count }] = await api.db.query<{ count: number }>(
        `select count(*)::int as count from auth.audit_log_entries where ${where}`,
        [ann, "ann@example.com"],
      );
      expect(count).toBe(2);
      await api.db.query(`delete from auth.audit_log_entries where ${where}`, [ann, "ann@example.com"]);
      const left = await api.db.query<{ who: string }>(
        `select coalesce(payload->'traits'->>'user_email', payload->>'actor_username') as who from auth.audit_log_entries order by 1`,
      );
      expect(left.map((r) => r.who)).toEqual(["joann@example.com", "joann@example.com"]);
    } finally {
      await api.db.query(`drop table auth.audit_log_entries`);
    }
  });

  it("the table and function are shut to the Data API", async () => {
    const [grants] = await api.db.query<{ client: boolean; rls: boolean }>(
      `select bool_or(has_table_privilege(r, 'private.account_deletion_requests', 'select,insert,update,delete')) as client,
              (select relrowsecurity from pg_class where oid = 'private.account_deletion_requests'::regclass) as rls
         from unnest(array['anon', 'authenticated']) r`,
    );
    expect(grants).toEqual({ client: false, rls: true });
    const [fn] = await api.db.query<{ client: boolean }>(
      `select bool_or(has_function_privilege(r, f, 'execute')) as client
         from unnest(array['anon', 'authenticated']) r,
              unnest(array['private.request_account_deletion(uuid)', 'private.withdraw_account_deletion(uuid)',
                           'private.complete_account_deletion(bigint)']) f`,
    );
    expect(fn.client).toBe(false);
  });
});
