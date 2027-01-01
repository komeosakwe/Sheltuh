import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE_ACCOUNT_CONFIRM } from "@/lib/account-deletion";
import { deleteMe, getAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { getMe } from "@/lib/server/handlers/me";
import { TestApi } from "./helpers/api";
import { member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// The app deployed before either of its two migrations (20270101000000_account_deletion.sql, then
// 20270101000100_account_deletion_email.sql): deletion is refused as if switched off, the rest of the account works,
// and it's picked up once the missing one is applied, with no restart. The host requests' migration
// (20270101000300_account_deletion_requests.sql) needs both, so it's left out with either, and so are the files
// after it (event chat's redefines account_closed_by_support).

const MIGRATIONS = ["20270101000000_account_deletion.sql", "20270101000100_account_deletion_email.sql"];
const REQUESTS = "20270101000300_account_deletion_requests.sql";
const LATER = [
  "20270107000000_event_chat.sql",
  "20270107000100_retention_jobs_event_media.sql",
  "20270108000000_event_album.sql",
];

beforeEach(() => {
  vi.stubEnv("ACCOUNT_DELETION", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(MIGRATIONS)("account deletion before %s", (migration) => {
  let api: TestApi;
  let applyMissing: () => Promise<void>;

  beforeAll(async () => {
    const testDb = await createTestDb({ without: [migration, REQUESTS, ...LATER] });
    applyMissing = testDb.applyMissing;
    api = new TestApi(testDb.db);
  }, 120_000);

  it("switched on but not migrated: 503 `account_deletion_unavailable`, nothing changed; then it works once applied", async () => {
    const m = await member(api, { email: "early@example.com" });
    const del = () => api.call(deleteMe, { token: m.token, method: "DELETE", body: { confirm: DELETE_ACCOUNT_CONFIRM } });

    for (const res of [await api.call(getAccountDeletion, { token: m.token }), await del()]) {
      expect([res.status, res.body.code]).toEqual([503, "account_deletion_unavailable"]);
    }
    expect(await api.db.query(`select 1 from auth.users where id = $1`, [m.userId])).toHaveLength(1);
    // The rest of the account is unaffected.
    expect((await api.call(getMe, { token: m.token })).status).toBe(200);

    await applyMissing();
    expect((await api.call(getAccountDeletion, { token: m.token })).body).toMatchObject({ mode: "delete", recentSignIn: true });
    expect((await del()).status).toBe(204);
    expect(await api.db.query(`select 1 from auth.users where id = $1`, [m.userId])).toEqual([]);
    expect(await api.db.query(`select user_id from private.account_deletions`)).toEqual([{ user_id: m.userId }]);
  });
});
