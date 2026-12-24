import { beforeAll, expect, it } from "vitest";
import { listMyBeenTo } from "@/lib/server/handlers/been-to";
import { getMyGoing, listGoingAttendees } from "@/lib/server/handlers/going";
import { followMember, getMySocialCounts, listMyFollowers } from "@/lib/server/handlers/member-follows";
import { getMyPrivacy, putMyPrivacy } from "@/lib/server/handlers/member-privacy";
import { getMemberProfile } from "@/lib/server/handlers/member-profiles";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { goingMember, type GoingMember } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// The new app before 20261231000400_member_social.sql is applied: what
// existed before works as it did, and the new routes say they aren't there
// yet. The database is the real one with the file's tables taken away.

let api: TestApi;
let event: EventRecord;
let m: GoingMember;
let profileId: string;

beforeAll(async () => {
  api = new TestApi((await createTestDb()).db);
  const admin = await signUpAdmin(api);
  event = await publishedEvent(api, await approvedOrganiser(api, admin), admin, {
    ticketTypes: [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 }],
  });
  await api.db.query(`drop table private.member_privacy, private.member_follows`);
  m = await goingMember(api, event, { displayName: "Ada" });
  [{ public_id: profileId }] = await api.db.query<{ public_id: string }>(
    `update public.profiles set profile_visible = true where user_id = $1 returning public_id`,
    [m.userId],
  );
});

it("the Who's Going list, the caller's own going and profiles still work, without the new fields", async () => {
  const viewer = await goingMember(api, event, { displayName: "Ben" });
  const params = { eventId: event.eventId };
  const list = await api.call(listGoingAttendees, { token: viewer.token, params });
  expect(list.body.items.map((i: { displayName: string }) => i.displayName)).toEqual(["Ada", "Ben"]);
  expect((await api.call(getMyGoing, { token: m.token, params })).body).toEqual({ going: true, eligible: true, hasProfile: true });
  const profile = await api.call(getMemberProfile, { token: viewer.token, params: { profileId } });
  expect(profile.body).toMatchObject({ displayName: "Ada", canMessage: true, upcomingEvents: [{ eventId: event.eventId }] });
  for (const field of ["follow", "followerCount", "beenToCount", "goingHidden"]) expect(profile.body).not.toHaveProperty(field);
});

it("the new routes answer 503 with a code", async () => {
  const token = m.token;
  const answers = [
    await api.call(getMyPrivacy, { token }),
    await api.call(putMyPrivacy, { token, method: "PUT", body: { showAsGoing: false } }),
    await api.call(getMySocialCounts, { token }),
    await api.call(listMyFollowers, { token }),
    await api.call(listMyBeenTo, { token }),
    await api.call(followMember, { token, method: "POST", params: { profileId } }),
  ];
  expect(answers.map((r) => [r.status, r.body.code])).toEqual(answers.map(() => [503, "member_social_unavailable"]));
});
