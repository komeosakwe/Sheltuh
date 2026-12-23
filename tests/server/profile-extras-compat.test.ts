import { beforeAll, expect, it } from "vitest";
import { adminGetMemberProfile, getMemberProfile } from "@/lib/server/handlers/member-profiles";
import { deleteMyCover, getMemberCover, getMyCover } from "@/lib/server/handlers/profile-covers";
import { getMyProfile, patchMyProfile } from "@/lib/server/handlers/profiles";
import { adminGetReportCover, adminListReports, createReport } from "@/lib/server/handlers/reports";
import { TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// The new app before 20261223000100_profile_extras_event_reports.sql is
// applied: what existed before works as it did, and the new parts say they
// aren't there yet. The database is the real one with the file's tables and
// columns taken away.

let api: TestApi;

beforeAll(async () => {
  api = new TestApi((await createTestDb()).db);
  await api.db.query(`drop table private.profile_covers, private.profile_extras, private.user_report_additions`);
  await api.db.query(`alter table private.user_reports drop column reported_event_title, drop column reported_cover_sha256, drop column reported_links`);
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
