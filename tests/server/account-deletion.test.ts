import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getMyAccountDeletion, requestMyAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { TestApi } from "./helpers/api";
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

  it("support's procedure: completing the request and deleting the account in one transaction keeps a row with no user id", async () => {
    const m = await api.signUp();
    await post(m.token);
    // An open request can't lose its user: deleting the account first is refused.
    await expect(api.db.query(`delete from auth.users where id = $1`, [m.userId])).rejects.toThrow();
    // docs/supabase-setup.md, "Account deletion requests": these exact statements.
    await api.db.query(
      `update private.account_deletion_requests set status = 'completed', resolved_at = now()
        where user_id = $1 and status = 'open'`,
      [m.userId],
    );
    await api.db.query(`delete from auth.users where id = $1`, [m.userId]);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ user_id: null, status: "completed" });
    expect(all[0].resolved_at).not.toBeNull();
  });

  it("the account deleted mid-call is a 401 and records nothing", async () => {
    const m = await api.signUp();
    await api.db.query(`delete from auth.users where id = $1`, [m.userId]);
    expect((await post(m.token)).status).toBe(401);
    expect(await rows()).toEqual([]);
  });

  it("the table and function are shut to the Data API", async () => {
    const [grants] = await api.db.query<{ client: boolean; rls: boolean }>(
      `select bool_or(has_table_privilege(r, 'private.account_deletion_requests', 'select,insert,update,delete')) as client,
              (select relrowsecurity from pg_class where oid = 'private.account_deletion_requests'::regclass) as rls
         from unnest(array['anon', 'authenticated']) r`,
    );
    expect(grants).toEqual({ client: false, rls: true });
    const [fn] = await api.db.query<{ client: boolean }>(
      `select bool_or(has_function_privilege(r, 'private.request_account_deletion(uuid)', 'execute')) as client
         from unnest(array['anon', 'authenticated']) r`,
    );
    expect(fn.client).toBe(false);
  });
});
