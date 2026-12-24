import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { adminGetMemberProfile, getMemberProfile } from "@/lib/server/handlers/member-profiles";
import { deleteMyCover, getMemberCover, getMyCover } from "@/lib/server/handlers/profile-covers";
import { getMyProfile, patchMyProfile } from "@/lib/server/handlers/profiles";
import { adminGetReport, adminGetReportCover, adminListReports, adminResolveReport, createReport } from "@/lib/server/handlers/reports";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// The new app before 20261231000500_profile_extras_event_reports.sql is
// applied: what existed before works as it did, and the new parts say they
// aren't there yet. The database is the real one with the file's tables and
// columns taken away.

let api: TestApi;

beforeAll(async () => {
  api = new TestApi((await createTestDb()).db);
  await api.db.query(`drop table private.profile_covers, private.profile_extras, private.user_report_additions`);
  await api.db.query(`alter table private.user_reports drop column reported_event_title, drop column reported_cover_sha256, drop column reported_links`);
  // resolve_report as it was: its definition in the file that made it.
  await api.db.query(`drop function private.resolve_report_seen(uuid, uuid, text, text, integer)`);
  const before = readFileSync("supabase/migrations/20261003000000_messages.sql", "utf8");
  const definition = before.match(/^create function (private\.resolve_report\([\s\S]*?^\$\$;)/m);
  await api.db.query(`create or replace function ${definition![1]}`);
});

it("profiles and the report queue work without the new fields; the new parts answer 503 or 404", async () => {
  const admin = await signUpAdmin(api);
  const m = await member(api, { displayName: "Ada" });
  const viewer = await member(api);
  const patched = await api.call(patchMyProfile, { token: m.token, method: "PATCH", body: { bio: "Hi", profileVisible: true } });
  expect(patched.status).toBe(200);
  const { profileId } = patched.body;
  const params = { profileId };
  const bodies = [
    patched.body,
    (await api.call(getMyProfile, { token: m.token })).body,
    (await api.call(getMemberProfile, { token: viewer.token, params })).body,
    (await api.call(adminGetMemberProfile, { token: admin.token, params })).body,
  ];
  for (const body of bodies) {
    expect(body).toMatchObject({ profileId, bio: "Hi" });
    for (const field of ["interests", "links", "hasCover"]) expect(body).not.toHaveProperty(field);
  }
  expect((await api.call(adminListReports, { token: admin.token })).body).toEqual({ items: [] });

  // A report is read and closed as before, by the function as it was, whatever count a new client sends.
  const [{ id: reportId }] = await api.db.query<{ id: string }>(
    `insert into private.user_reports (reporter_id, reported_user_id, target_type, reason, reported_display_name)
     values ($1, $2, 'profile', 'spam', 'Ada') returning id`,
    [viewer.userId, m.userId],
  );
  expect((await api.call(adminGetReport, { token: admin.token, params: { reportId } })).body).toMatchObject({ reportId, status: "open" });
  const closed = await api.call(adminResolveReport, {
    token: admin.token,
    method: "POST",
    params: { reportId },
    body: { action: "dismiss", additionsSeen: 0 },
  });
  expect([closed.status, closed.body.status]).toEqual([200, "dismissed"]);

  const unavailable = [
    await api.call(patchMyProfile, { token: m.token, method: "PATCH", body: { bio: "Changed", interests: ["art"] } }),
    await api.call(deleteMyCover, { token: m.token, method: "DELETE" }),
    await api.call(createReport, { token: m.token, method: "POST", body: { eventId: crypto.randomUUID(), reason: "scam" } }),
  ];
  expect(unavailable.map((r) => [r.status, r.body.code])).toEqual(unavailable.map(() => [503, "profile_extras_unavailable"]));
  expect((await api.call(getMyProfile, { token: m.token })).body.bio).toBe("Hi");
  expect((await api.call(getMyCover, { token: m.token })).status).toBe(404);
  expect((await api.call(getMemberCover, { token: viewer.token, params })).status).toBe(404);
  expect((await api.call(adminGetReportCover, { token: admin.token, params: { reportId: crypto.randomUUID() } })).status).toBe(404);
});
