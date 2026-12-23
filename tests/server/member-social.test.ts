import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { listMemberBeenTo, listMyBeenTo } from "@/lib/server/handlers/been-to";
import { createBlock, deleteBlock } from "@/lib/server/handlers/blocks";
import { getGoingSummary, getMyGoing, listGoingAttendees, putMyGoing } from "@/lib/server/handlers/going";
import {
  approveFollowRequest,
  declineAllFollowRequests,
  declineFollowRequest,
  followMember,
  getMySocialCounts,
  listMyFollowedMembers,
  listMyFollowers,
  listMyFollowRequests,
  MEMBER_FOLLOW_LIMITS,
  removeFollower,
  unfollowMember,
} from "@/lib/server/handlers/member-follows";
import { getMyPrivacy, PRIVACY_RATE_LIMIT, putMyPrivacy } from "@/lib/server/handlers/member-privacy";
import { getMemberProfile } from "@/lib/server/handlers/member-profiles";
import { getMessages, listConversations, startConversation } from "@/lib/server/handlers/messages";
import { deleteMyProfile, putMyProfile } from "@/lib/server/handlers/profiles";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { goingMember, member, suspend, type Member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

// Member privacy, following members and Been to: docs/architecture.md;
// supabase/migrations/20261223000000_member_social.sql.

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;

const FREE = [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 }];

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin, { ticketTypes: FREE });
});

type Person = Member & { profileId: string };

async function visible(m: Member): Promise<Person> {
  const [row] = await api.db.query<{ public_id: string }>(
    `update public.profiles set profile_visible = true where user_id = $1 returning public_id`,
    [m.userId],
  );
  return { ...m, profileId: row.public_id };
}
/** A member whose profile others can open. */
const person = async (displayName: string) => visible(await member(api, { displayName }));

const privacy = (m: { token: string }, body?: unknown) =>
  body === undefined ? api.call(getMyPrivacy, { token: m.token }) : api.call(putMyPrivacy, { token: m.token, method: "PUT", body });
const view = (viewer: { token: string }, p: { profileId: string }) =>
  api.call(getMemberProfile, { token: viewer.token, params: { profileId: p.profileId } });
const attendees = (viewer: { token: string }) =>
  api.call(listGoingAttendees, { token: viewer.token, params: { eventId: event.eventId } });
const names = (res: { body: { items: { displayName: string }[] } }) => res.body.items.map((i) => i.displayName);
const follow = (from: { token: string }, to: { profileId: string }) =>
  api.call(followMember, { token: from.token, params: { profileId: to.profileId }, method: "POST" });
const unfollow = (from: { token: string }, to: { profileId: string }) =>
  api.call(unfollowMember, { token: from.token, params: { profileId: to.profileId }, method: "DELETE" });
const approve = (m: { token: string }, from: { profileId: string }) =>
  api.call(approveFollowRequest, { token: m.token, params: { profileId: from.profileId }, method: "PUT" });
const decline = (m: { token: string }, from: { profileId: string }) =>
  api.call(declineFollowRequest, { token: m.token, params: { profileId: from.profileId }, method: "DELETE" });
const followers = (m: { token: string }) => api.call(listMyFollowers, { token: m.token });
const following = (m: { token: string }) => api.call(listMyFollowedMembers, { token: m.token });
const requests = (m: { token: string }) => api.call(listMyFollowRequests, { token: m.token });
const counts = async (m: { token: string }) => (await api.call(getMySocialCounts, { token: m.token })).body;
const block = (from: { token: string }, to: { profileId: string }) =>
  api.call(createBlock, { token: from.token, method: "POST", body: { profileId: to.profileId } });
const followRows = () => api.db.query<{ status: string; withdrawn: boolean }>(`select status, withdrawn from private.member_follows`);

const linkOrder = (orderId: string, m: { userId: string }) =>
  api.db.query(`insert into private.order_accounts (order_id, user_id) values ($1, $2)`, [orderId, m.userId]);

/** An event that's over, where `m`'s ticket was scanned (or not), bought signed in (or, not `linked`, only with their email). */
async function pastEvent(m: Member, options: { scanned?: boolean; title?: string; daysAgo?: number; linked?: boolean } = {}) {
  const past = await publishedEvent(api, organiser, admin, { ticketTypes: FREE, title: options.title ?? "Past night" });
  const orderId = await insertOrder(api, past, m.email);
  if (options.linked ?? true) await linkOrder(orderId, m);
  if (options.scanned ?? true) {
    await api.db.query(`update public.tickets set checked_in_at = now() - make_interval(days => $2) where order_id = $1`, [
      orderId,
      options.daysAgo ?? 40,
    ]);
  }
  await api.db.query(
    `update public.events set starts_at = now() - make_interval(days => $2, hours => 3), ends_at = now() - make_interval(days => $2)
      where id = $1`,
    [past.eventId, options.daysAgo ?? 40],
  );
  return { ...past, orderId };
}
const beenTo = (viewer: { token: string }, p: { profileId: string }) =>
  api.call(listMemberBeenTo, { token: viewer.token, params: { profileId: p.profileId } });
const myBeenTo = (m: { token: string }) => api.call(listMyBeenTo, { token: m.token });

// ---------------------------------------------------------------------------

describe("GET/PUT /me/privacy", () => {
  it("starts with the defaults: Been to off, so no existing member's history is shown", async () => {
    const m = await member(api);
    const res = await privacy(m);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({ showAsGoing: true, showBeenTo: false, openFollows: true });
    // The database's defaults are the same: a first change leaves the others at them.
    expect((await privacy(m, { openFollows: false })).body).toEqual({ showAsGoing: true, showBeenTo: false, openFollows: false });
  });

  it("changes only what's sent, for this member only", async () => {
    const m = await member(api);
    const other = await member(api);
    await privacy(m, { showAsGoing: false });
    expect((await privacy(m, { showBeenTo: true })).body).toEqual({ showAsGoing: false, showBeenTo: true, openFollows: true });
    expect((await privacy(m)).body).toEqual({ showAsGoing: false, showBeenTo: true, openFollows: true });
    expect((await privacy(other)).body.showAsGoing).toBe(true);
  });

  it("401 signed out; 400 for nothing, or anything but true and false", async () => {
    expect((await api.call(getMyPrivacy, {})).status).toBe(401);
    expect((await api.call(putMyPrivacy, { method: "PUT", body: { showAsGoing: false } })).status).toBe(401);
    const m = await member(api);
    expect((await privacy(m, {})).status).toBe(400);
    for (const bad of [null, "false", 0]) {
      const res = await privacy(m, { showBeenTo: true, showAsGoing: bad });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors).toEqual({ showAsGoing: "Must be true or false." });
    }
    expect((await privacy(m)).body.showBeenTo).toBe(false);
  });

  it("works without a profile or a confirmed email, and while suspended: hiding is never gated", async () => {
    const m = await member(api, { emailVerified: false, profile: false });
    await suspend(api, m);
    expect((await privacy(m, { showAsGoing: false })).body.showAsGoing).toBe(false);
  });

  it("limits turning things on, never turning them off", async () => {
    const m = await member(api);
    await api.db.query(
      `insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, 'member_privacy', now(), $2)`,
      [m.userId, PRIVACY_RATE_LIMIT.hits],
    );
    const res = await privacy(m, { showBeenTo: true });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3600");
    expect((await privacy(m, { showAsGoing: false })).status).toBe(200);
  });

  it("outlives the profile: recreating one doesn't turn an opted-out member back on", async () => {
    const m = await goingMember(api, event);
    await privacy(m, { showAsGoing: false });
    await api.call(deleteMyProfile, { token: m.token, method: "DELETE" });
    await api.call(putMyProfile, { token: m.token, method: "PUT", body: { displayName: "Back", adultConfirmed: true } });
    await api.call(putMyGoing, { token: m.token, params: { eventId: event.eventId }, method: "PUT" });
    expect(names(await attendees(await member(api)))).toEqual([]);
  });
});

describe("Show me as going, off", () => {
  it("takes them off every list at once, themselves included, and keeps them in the count; on brings them back", async () => {
    const [ada, ben, cy] = [
      await goingMember(api, event, { displayName: "Ada" }),
      await goingMember(api, event, { displayName: "Ben" }),
      await goingMember(api, event, { displayName: "Cy" }),
    ];
    await privacy(ada, { showAsGoing: false });
    for (const viewer of [ada, ben, cy]) expect(names(await attendees(viewer))).toEqual(["Ben", "Cy"]);
    const summary = await api.call(getGoingSummary, { params: { eventId: event.eventId } });
    expect(summary.body.count).toBe(3);
    await privacy(ada, { showAsGoing: true });
    expect(names(await attendees(ben))).toEqual(["Ada", "Ben", "Cy"]);
  });

  it("an event opt-in (the checkout tick) while it's off counts them, says so, and shows nobody", async () => {
    const m = await member(api);
    await insertOrder(api, event, m.email);
    await privacy(m, { showAsGoing: false });
    const params = { eventId: event.eventId };
    const put = await api.call(putMyGoing, { token: m.token, params, method: "PUT" });
    expect(put.status).toBe(200);
    expect(put.body).toEqual({ going: true, eligible: true, hasProfile: true, goingHidden: true });
    expect((await api.call(getMyGoing, { token: m.token, params })).body.goingHidden).toBe(true);
    expect(names(await attendees(await member(api)))).toEqual([]);
  });

  it("on adds nobody to a list they didn't join", async () => {
    const m = await member(api);
    await insertOrder(api, event, m.email);
    await privacy(m, { showAsGoing: true });
    expect(names(await attendees(await member(api)))).toEqual([]);
  });

  it("empties their profile's plans for others, not for themselves", async () => {
    const m = await visible(await goingMember(api, event));
    const viewer = await member(api);
    expect((await view(viewer, m)).body.upcomingEvents).toHaveLength(1);
    expect((await view(viewer, m)).body).not.toHaveProperty("goingHidden");
    await privacy(m, { showAsGoing: false });
    expect((await view(viewer, m)).body).toMatchObject({ upcomingEvents: [], goingHidden: true });
    expect((await view(m, m)).body).toMatchObject({ upcomingEvents: [{ eventId: event.eventId }], goingHidden: true, isYou: true });
  });

  it("an attendeeId kept from before neither messages nor blocks them, and the answers don't say they're going", async () => {
    const hidden = await visible(await goingMember(api, event));
    const viewer = await goingMember(api, event);
    const [{ id: attendeeId }] = await api.db.query<{ id: string }>(`select id from public.event_attendees where user_id = $1`, [
      hidden.userId,
    ]);
    expect((await view(viewer, hidden)).body.canMessage).toBe(true);
    await privacy(hidden, { showAsGoing: false });
    expect((await view(viewer, hidden)).body.canMessage).toBe(false);
    const send = (body: Record<string, unknown>) =>
      api.call(startConversation, { token: viewer.token, method: "POST", body: { ...body, body: "Hi there" } });
    const unknown = await send({ attendeeId: crypto.randomUUID() });
    const kept = await send({ attendeeId });
    expect([kept.status, kept.body]).toEqual([404, unknown.body]);
    // By profile: the same answer as for a visible member going to nothing.
    const stranger = await person("Stranger");
    const byProfile = await send({ profileId: hidden.profileId });
    expect([byProfile.status, byProfile.body]).toEqual([403, (await send({ profileId: stranger.profileId })).body]);
    expect((await api.call(createBlock, { token: viewer.token, method: "POST", body: { attendeeId } })).status).toBe(404);
  });

  it("an existing conversation stops saying they're going to the event, for the other member only", async () => {
    const hidden = await goingMember(api, event);
    const other = await goingMember(api, event);
    const [{ id: attendeeId }] = await api.db.query<{ id: string }>(`select id from public.event_attendees where user_id = $1`, [
      hidden.userId,
    ]);
    const started = await api.call(startConversation, { token: other.token, method: "POST", body: { attendeeId, body: "Hi there" } });
    const { conversationId } = started.body;
    const eventSeenBy = async (m: { token: string }) => {
      const [listed] = (await api.call(listConversations, { token: m.token })).body.items;
      const opened = (await api.call(getMessages, { token: m.token, params: { conversationId } })).body.conversation;
      expect(listed.conversationId).toBe(conversationId);
      expect(opened.event).toEqual(listed.event);
      return listed.event?.slug;
    };
    expect(await eventSeenBy(other)).toBe(event.slug);
    await privacy(hidden, { showAsGoing: false });
    expect(await eventSeenBy(other)).toBeUndefined();
    expect(await eventSeenBy(hidden)).toBe(event.slug);
    await privacy(hidden, { showAsGoing: true });
    expect(await eventSeenBy(other)).toBe(event.slug);
  });

  it("a blocked or suspended pair's 404 comes before what either's setting or plans would say", async () => {
    const target = await visible(await goingMember(api, event));
    const [{ id: attendeeId }] = await api.db.query<{ id: string }>(`select id from public.event_attendees where user_id = $1`, [
      target.userId,
    ]);
    const send = (from: { token: string }, to: { attendeeId?: string; profileId?: string }) =>
      api.call(startConversation, { token: from.token, method: "POST", body: { ...to, body: "Hi there" } });
    const hiddenSender = await visible(await goingMember(api, event));
    await privacy(hiddenSender, { showAsGoing: false });
    const notGoing = await person("Not going");
    expect([(await send(hiddenSender, { attendeeId })).status, (await send(notGoing, { attendeeId })).status]).toEqual([409, 403]);
    await block(target, hiddenSender);
    await block(target, notGoing);
    const unknown = await send(notGoing, { attendeeId: crypto.randomUUID() });
    for (const from of [hiddenSender, notGoing]) {
      for (const to of [{ attendeeId }, { profileId: target.profileId }]) {
        const res = await send(from, to);
        expect([res.status, res.body]).toEqual([404, unknown.body]);
      }
    }
    await suspend(api, target);
    expect((await send(await person("Later"), { attendeeId })).status).toBe(404);
  });

  it("they can't start a request either, which would say they're going", async () => {
    const hidden = await goingMember(api, event);
    const other = await visible(await goingMember(api, event));
    const stranger = await person("Stranger");
    await privacy(hidden, { showAsGoing: false });
    expect((await view(hidden, other)).body.canMessage).toBe(false);
    const [{ id: attendeeId }] = await api.db.query<{ id: string }>(`select id from public.event_attendees where user_id = $1`, [
      other.userId,
    ]);
    for (const target of [{ attendeeId }, { profileId: other.profileId }, { profileId: stranger.profileId }]) {
      const res = await api.call(startConversation, { token: hidden.token, method: "POST", body: { ...target, body: "Hi there" } });
      expect([res.status, res.body.code]).toEqual([409, "going_hidden"]);
    }
  });
});

describe("following members", () => {
  it("follows at once when the member is open to it: lists, counts, follow back, unfollow", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    const res = await follow(ada, ben);
    expect([res.status, res.body]).toEqual([201, { status: "following", followsYou: false }]);
    const again = await follow(ada, ben);
    expect([again.status, again.body]).toEqual([200, { status: "following", followsYou: false }]);

    expect((await followers(ben)).body.items).toEqual([
      { profileId: ada.profileId, displayName: "Ada", hasAvatar: false, follow: { status: "none", followsYou: true } },
    ]);
    expect((await following(ada)).body.items).toEqual([
      { profileId: ben.profileId, displayName: "Ben", hasAvatar: false, follow: { status: "following", followsYou: false } },
    ]);
    expect(await counts(ada)).toEqual({ beenToCount: 0, followerCount: 0, followingCount: 1, followRequestCount: 0 });
    expect(await counts(ben)).toEqual({ beenToCount: 0, followerCount: 1, followingCount: 0, followRequestCount: 0 });
    expect((await view(ada, ben)).body).toMatchObject({ followerCount: 1, follow: { status: "following", followsYou: false } });
    expect((await view(ben, ben)).body).not.toHaveProperty("follow");

    expect((await follow(ben, ada)).body).toEqual({ status: "following", followsYou: true });
    expect((await unfollow(ada, ben)).status).toBe(204);
    expect((await unfollow(ada, ben)).status).toBe(204);
    expect((await view(ada, ben)).body).toMatchObject({ followerCount: 0, follow: { status: "none", followsYou: true } });
    const text = JSON.stringify([(await followers(ada)).body, (await view(ada, ben)).body]);
    for (const secret of [ada.userId, ben.userId, ada.email, ben.email]) expect(text).not.toContain(secret);
  });

  it("asks first when they approve followers; approving is idempotent", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    await privacy(ben, { openFollows: false });
    const res = await follow(ada, ben);
    expect([res.status, res.body.status]).toEqual([201, "requested"]);
    expect((await follow(ada, ben)).status).toBe(200);
    expect(names(await requests(ben))).toEqual(["Ada"]);
    expect(await counts(ben)).toMatchObject({ followerCount: 0, followRequestCount: 1 });
    expect(names(await following(ada))).toEqual([]);
    expect((await view(ada, ben)).body).toMatchObject({ followerCount: 0, follow: { status: "requested" } });

    expect((await approve(ada, ben)).status).toBe(404); // not theirs to approve
    for (let i = 0; i < 2; i += 1) {
      const ok = await approve(ben, ada);
      expect([ok.status, ok.body]).toEqual([200, { status: "none", followsYou: true }]);
    }
    expect(names(await requests(ben))).toEqual([]);
    expect(names(await following(ada))).toEqual(["Ben"]);
  });

  it("keeps existing followers when approval is turned on", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    await follow(ada, ben);
    await privacy(ben, { openFollows: false });
    expect((await follow(ada, ben)).body.status).toBe("following");
  });

  it("declines silently: the follower still sees a request, and asking again doesn't ask the member again for 30 days", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    await privacy(ben, { openFollows: false });
    await follow(ada, ben);
    expect((await decline(ben, ada)).status).toBe(204);
    expect((await approve(ben, ada)).status).toBe(404);
    expect((await view(ada, ben)).body.follow.status).toBe("requested");
    expect([(await follow(ada, ben)).status, names(await requests(ben))]).toEqual([200, []]);

    await unfollow(ada, ben);
    expect((await view(ada, ben)).body.follow.status).toBe("none");
    const again = await follow(ada, ben);
    expect([again.status, again.body.status]).toEqual([201, "requested"]);
    expect(names(await requests(ben))).toEqual([]);

    await api.db.query(`update private.member_follows set status_at = now() - interval '31 days'`);
    expect((await follow(ada, ben)).body.status).toBe("requested");
    expect(names(await requests(ben))).toEqual(["Ada"]);
    // Taken back while it's waiting: gone altogether.
    await unfollow(ada, ben);
    expect(await followRows()).toEqual([]);
  });

  it("blocking and unblocking, or a new profile on either side, doesn't get round a decline", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    await privacy(ben, { openFollows: false });
    await follow(ada, ben);
    await decline(ben, ada);
    const [before] = await api.db.query(`select status_at from private.member_follows`);

    const made = await block(ada, ben);
    expect(await followRows()).toEqual([{ status: "declined", withdrawn: true }]);
    await api.call(deleteBlock, { token: ada.token, params: { blockId: made.body.blockId }, method: "DELETE" });
    expect((await view(ada, ben)).body.follow.status).toBe("none");
    expect((await follow(ada, ben)).body.status).toBe("requested");
    expect(names(await requests(ben))).toEqual([]);

    const recreate = async (p: Person, displayName: string) => {
      await api.call(deleteMyProfile, { token: p.token, method: "DELETE" });
      expect(await followRows()).toEqual([{ status: "declined", withdrawn: true }]);
      await api.call(putMyProfile, { token: p.token, method: "PUT", body: { displayName, adultConfirmed: true } });
      return visible(p);
    };
    const newAda = await recreate(ada, "Ada again");
    expect((await follow(newAda, ben)).body.status).toBe("requested");
    const newBen = await recreate(ben, "Ben again");
    expect((await follow(newAda, newBen)).body.status).toBe("requested");
    expect(names(await requests(newBen))).toEqual([]);
    expect(await api.db.query(`select status_at from private.member_follows`)).toEqual([before]);
  });

  it("purge_social_data deletes declines taken back, 30 days on, and no others", async () => {
    const people = [await person("A"), await person("B"), await person("C"), await person("D")];
    const ben = await person("Ben");
    const rows = [
      ["declined", true, 31],
      ["declined", true, 29],
      ["declined", false, 31],
      ["accepted", false, 31],
    ] as const;
    for (const [i, [status, withdrawn, days]] of rows.entries()) {
      await api.db.query(
        `insert into private.member_follows (follower_id, followed_id, status, withdrawn, status_at)
         values ($1, $2, $3, $4, now() - make_interval(days => $5))`,
        [people[i].userId, ben.userId, status, withdrawn, days],
      );
    }
    await api.db.query(`select private.purge_social_data()`);
    const left = await api.db.query<{ follower_id: string }>(`select follower_id from private.member_follows`);
    expect(left.map((r) => r.follower_id).sort()).toEqual(people.slice(1).map((p) => p.userId).sort());
  });

  it("caps the requests waiting for one member; answering makes room, and open follows aren't capped", async () => {
    const [ada, ben, cy] = [await person("Ada"), await person("Ben"), await person("Cy")];
    await privacy(ben, { openFollows: false });
    const direct = (from: Person) =>
      api.db.query<{ result: string; created: boolean }>(`select * from private.follow_member($1, $2, 99, 1, 60, interval '1 hour')`, [
        from.userId,
        ben.profileId,
      ]);
    expect(await direct(ada)).toEqual([{ result: "requested", created: true }]);
    expect(await direct(ada)).toEqual([{ result: "requested", created: false }]);
    expect(await direct(cy)).toEqual([{ result: "requests_full", created: false }]);
    await approve(ben, ada);
    expect(await direct(cy)).toEqual([{ result: "requested", created: true }]);

    // Through the API: a 429.
    const crowd = await Promise.all(Array.from({ length: 2 }, (_, i) => person(`P${i}`)));
    const limits = MEMBER_FOLLOW_LIMITS as { maxWaitingRequests: number };
    const max = limits.maxWaitingRequests;
    limits.maxWaitingRequests = 1;
    try {
      const res = await follow(crowd[0], ben);
      expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([429, "requests_full", null]);
      expect(res.body.error).not.toMatch(/tomorrow/);
      await privacy(ben, { openFollows: true });
      expect((await follow(crowd[1], ben)).status).toBe(201);
    } finally {
      limits.maxWaitingRequests = max;
    }
  });

  it("a full queue answers someone who was declined as it answers anyone else", async () => {
    const [ada, old, ben, cy, dee] = [await person("Ada"), await person("Old"), await person("Ben"), await person("Cy"), await person("Dee")];
    await privacy(ben, { openFollows: false });
    const direct = async (from: Person) =>
      (
        await api.db.query<{ result: string; created: boolean }>(
          `select * from private.follow_member($1, $2, 99, 1, 60, interval '1 hour')`,
          [from.userId, ben.profileId],
        )
      )[0];
    for (const p of [ada, old]) {
      expect(await direct(p)).toEqual({ result: "requested", created: true });
      await decline(ben, p);
    }
    await api.db.query(`update private.member_follows set status_at = now() - interval '31 days' where follower_id = $1`, [old.userId]);
    await unfollow(ada, ben);
    expect(await direct(cy)).toEqual({ result: "requested", created: true });
    // Full: declined lately and asking again, or never asked: the same.
    const stranger = await direct(dee);
    expect(stranger).toEqual({ result: "requests_full", created: false });
    expect(await direct(ada)).toEqual(stranger);
    // Still told "requested", whether it's waiting or was declined long ago.
    expect(await direct(cy)).toEqual({ result: "requested", created: false });
    expect(await direct(old)).toEqual({ result: "requested", created: false });
    expect(names(await requests(ben))).toEqual(["Cy"]);
    // Room again: the old decline's asks anew.
    await decline(ben, cy);
    await direct(old);
    expect(names(await requests(ben))).toEqual(["Old"]);
  });

  it("declines every waiting request at once, silently, the unseen ones too, and nothing else", async () => {
    const [ada, hidden, fan, ben, cy] = [await person("Ada"), await person("Hidden"), await person("Fan"), await person("Ben"), await person("Cy")];
    await follow(fan, ben);
    for (const p of [ben, cy]) await privacy(p, { openFollows: false });
    for (const p of [ada, hidden]) await follow(p, ben);
    await follow(ada, cy);
    await follow(ben, cy);
    await api.db.query(`update public.profiles set profile_visible = false where user_id = $1`, [hidden.userId]);
    const all = (token?: string) => api.call(declineAllFollowRequests, { token, method: "DELETE" });

    expect((await all()).status).toBe(401);
    expect([(await all(ben.token)).status, (await all(ben.token)).status]).toEqual([204, 204]);
    await visible(hidden);
    expect(names(await requests(ben))).toEqual([]);
    expect(await counts(ben)).toMatchObject({ followRequestCount: 0, followerCount: 1 });
    // Theirs only: Cy's requests, and Ben's own, still wait.
    expect(names(await requests(cy)).sort()).toEqual(["Ada", "Ben"]);
    // As a single decline: they still see "requested", and asking again doesn't ask Ben again.
    expect((await view(ada, ben)).body.follow.status).toBe("requested");
    await unfollow(ada, ben);
    expect((await follow(ada, ben)).body.status).toBe("requested");
    expect(names(await requests(ben))).toEqual([]);
  });

  it("declining all while the requesters take theirs back never fails or leaves one waiting", async () => {
    const ben = await person("Ben");
    await privacy(ben, { openFollows: false });
    const crowd = await Promise.all(Array.from({ length: 5 }, (_, i) => person(`P${i}`)));
    await Promise.all(crowd.map((p) => follow(p, ben)));
    const done = await Promise.all([
      ...crowd.map((p) => unfollow(p, ben)),
      ...[1, 2].map(() => api.call(declineAllFollowRequests, { token: ben.token, method: "DELETE" })),
    ]);
    expect(done.map((r) => r.status)).toEqual(done.map(() => 204));
    expect(names(await requests(ben))).toEqual([]);
  });

  it("removes a follower", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    await follow(ada, ben);
    const remove = () => api.call(removeFollower, { token: ben.token, params: { profileId: ada.profileId }, method: "DELETE" });
    expect([(await remove()).status, (await remove()).status]).toEqual([204, 204]);
    expect(names(await followers(ben))).toEqual([]);
    expect((await view(ada, ben)).body.follow.status).toBe("none");
  });

  it("refuses with one 404 every profile they can't open: hidden, blocked either way, suspended, unknown", async () => {
    const ada = await person("Ada");
    const hidden = await member(api);
    const [{ public_id }] = await api.db.query<{ public_id: string }>(`select public_id from public.profiles where user_id = $1`, [
      hidden.userId,
    ]);
    const [blocked, blocker, banned] = [await person("Blocked"), await person("Blocker"), await person("Banned")];
    await block(ada, blocked);
    await block(blocker, ada);
    await suspend(api, banned);
    const targets = [{ profileId: public_id }, blocked, blocker, banned, { profileId: crypto.randomUUID() }, { profileId: "nope" }];
    for (const target of targets) {
      const res = await follow(ada, target);
      expect([res.status, res.body]).toEqual([404, { error: "Profile not found." }]);
      expect((await unfollow(ada, target)).status).toBe(204);
    }
    expect(await followRows()).toEqual([]);
  });

  it("needs a session, a confirmed email, no suspension, and a visible profile of their own; not yourself", async () => {
    const ben = await person("Ben");
    expect((await api.call(followMember, { params: { profileId: ben.profileId }, method: "POST" })).status).toBe(401);
    expect((await follow(await member(api, { emailVerified: false }), ben)).status).toBe(403);
    const none = await follow(await member(api, { profile: false }), ben);
    expect([none.status, none.body.code]).toEqual([409, "no_profile"]);
    const hidden = await follow(await member(api), ben);
    expect([hidden.status, hidden.body.code]).toEqual([409, "profile_hidden"]);
    const banned = await person("Banned");
    await suspend(api, banned);
    expect((await follow(banned, ben)).status).toBe(403);
    expect((await followers(banned)).status).toBe(403);
    expect((await follow(ben, ben)).status).toBe(400);
  });

  it("a block ends follows and requests both ways, however it's made, and unblocking doesn't bring them back", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    await follow(ada, ben);
    await privacy(ada, { openFollows: false });
    await follow(ben, ada);
    const res = await block(ben, ada);
    expect(await followRows()).toEqual([]);
    expect(await counts(ben)).toMatchObject({ followerCount: 0, followingCount: 0 });
    await api.call(deleteBlock, { token: ben.token, params: { blockId: res.body.blockId }, method: "DELETE" });
    expect((await view(ada, ben)).body).toMatchObject({ followerCount: 0, follow: { status: "none", followsYou: false } });
  });

  it("leaves suspended and hidden members out of lists and counts while they are, for everyone", async () => {
    const [ada, ben, cy, viewer] = [await person("Ada"), await person("Ben"), await person("Cy"), await person("Viewer")];
    await follow(ada, ben);
    await follow(cy, ben);
    await follow(ben, ada);
    await suspend(api, ada);
    await api.db.query(`update public.profiles set profile_visible = false where user_id = $1`, [cy.userId]);
    expect(names(await followers(ben))).toEqual([]);
    expect(names(await following(ben))).toEqual([]);
    expect(await counts(ben)).toMatchObject({ followerCount: 0, followingCount: 0 });
    expect((await view(viewer, ben)).body.followerCount).toBe(0);
    await api.db.query(`update public.profiles set profile_visible = true where user_id = $1`, [cy.userId]);
    expect(names(await followers(ben))).toEqual(["Cy"]);
  });

  it("caps follows and limits new ones; pages the lists", async () => {
    const [ada, ben, cy] = [await person("Ada"), await person("Ben"), await person("Cy")];
    const direct = (max: number, limit: number, to: Person) =>
      api.db.query<{ result: string; created: boolean }>(`select * from private.follow_member($1, $2, $3, 9, $4, interval '1 hour')`, [
        ada.userId,
        to.profileId,
        max,
        limit,
      ]);
    expect(await direct(1, 60, ben)).toEqual([{ result: "following", created: true }]);
    expect(await direct(1, 60, cy)).toEqual([{ result: "limit", created: false }]);
    expect(await direct(5, 1, cy)).toEqual([{ result: "rate_limited", created: false }]);
    await follow(cy, ben);
    const first = await api.call(listMyFollowers, { token: ben.token, query: { limit: "1" } });
    expect(names(first)).toEqual(["Cy"]);
    const second = await api.call(listMyFollowers, { token: ben.token, query: { limit: "1", cursor: first.body.nextCursor } });
    expect(names(second)).toEqual(["Ada"]);
    expect(second.body.nextCursor).toBeUndefined();

    await api.db.query(`update private.rate_limits set hits = $2 where user_id = $1 and bucket = 'member_follow_lists'`, [
      ben.userId,
      MEMBER_FOLLOW_LIMITS.lists.hits,
    ]);
    expect((await followers(ben)).status).toBe(429);
    expect((await following(ben)).status).toBe(429);
  });

  it("the database refuses following yourself and a status it doesn't know", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    const insert = (to: Person, status: string) =>
      api.db.query(`insert into private.member_follows (follower_id, followed_id, status) values ($1, $2, $3)`, [
        ada.userId,
        to.userId,
        status,
      ]);
    await expect(insert(ada, "accepted")).rejects.toMatchObject({ code: "23514" });
    await expect(insert(ben, "maybe")).rejects.toMatchObject({ code: "23514" });
  });
});

describe("Been to", () => {
  it("lists the caller's ended events where their ticket was scanned, newest first, with the scan's time", async () => {
    const m = await person("Ada");
    const older = await pastEvent(m, { title: "Older", daysAgo: 60 });
    const newer = await pastEvent(m, { title: "Newer", daysAgo: 40 });
    await pastEvent(m, { title: "Didn't go", scanned: false });
    await pastEvent(await member(api), { title: "Someone else's" });
    // Scanned, but not over yet; and scanned, then refunded.
    const now = await insertOrder(api, event, m.email);
    await api.db.query(`update public.tickets set checked_in_at = now() where order_id = $1`, [now]);
    const refunded = await pastEvent(m, { title: "Refunded" });
    await api.db.query(`update public.orders set status = 'refunded' where id = $1`, [refunded.orderId]);

    const res = await myBeenTo(m);
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { event: { title: string } }) => i.event.title)).toEqual(["Newer", "Older"]);
    expect(new Date(res.body.items[0].checkedInAt).getTime()).toBeLessThan(Date.now());
    expect((await counts(m)).beenToCount).toBe(2);

    const first = await api.call(listMyBeenTo, { token: m.token, query: { limit: "1" } });
    const second = await api.call(listMyBeenTo, { token: m.token, query: { limit: "1", cursor: first.body.nextCursor } });
    expect(second.body.items.map((i: { event: { eventId: string } }) => i.event.eventId)).toEqual([older.eventId]);
    // Taken off the site: gone from the list.
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [newer.eventId]);
    expect((await myBeenTo(m)).body.items).toHaveLength(1);
  });

  it("needs a session; an unconfirmed email matches nobody's tickets", async () => {
    expect((await api.call(listMyBeenTo, {})).status).toBe(401);
    const m = await member(api, { emailVerified: false });
    await pastEvent(m);
    expect((await myBeenTo(m)).body.items).toEqual([]);
  });

  it("is shown to others only once they turn it on, with Show me as going on too, and without scan times", async () => {
    const m = await person("Ada");
    const past = await pastEvent(m);
    const viewer = await member(api);
    const unknown = await beenTo(viewer, { profileId: crypto.randomUUID() });
    const hidden = async () => {
      const res = await beenTo(viewer, m);
      expect([res.status, res.body]).toEqual([404, unknown.body]);
      expect((await view(viewer, m)).body).not.toHaveProperty("beenToCount");
    };
    await hidden();
    expect((await view(m, m)).body.beenToCount).toBe(1);

    await privacy(m, { showBeenTo: true });
    const res = await beenTo(viewer, m);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.items.map((e: { eventId: string }) => e.eventId)).toEqual([past.eventId]);
    expect((await view(viewer, m)).body.beenToCount).toBe(1);
    const text = JSON.stringify(res.body);
    for (const secret of ["checkedIn", past.orderId, m.email, m.userId]) expect(text).not.toContain(secret);

    await privacy(m, { showAsGoing: false });
    await hidden();
    await privacy(m, { showAsGoing: true, showBeenTo: false });
    await hidden();
  });

  it("leaves out events whose Who's Going was switched off, for others only", async () => {
    const m = await person("Ada");
    const past = await pastEvent(m);
    await privacy(m, { showBeenTo: true });
    await api.db.query(`update public.events set whos_going_enabled = false where id = $1`, [past.eventId]);
    const viewer = await member(api);
    expect((await beenTo(viewer, m)).body.items).toEqual([]);
    expect((await view(viewer, m)).body.beenToCount).toBe(0);
    expect((await myBeenTo(m)).body.items).toHaveLength(1);
  });

  it("shows others only events tied to the account: a ticket someone else bought with their email isn't", async () => {
    const m = await person("Ada");
    const planted = await pastEvent(m, { title: "Planted", linked: false });
    const transferred = await pastEvent(await member(api), { title: "Given to Ada", linked: false });
    await privacy(m, { showBeenTo: true });
    const viewer = await member(api);
    const seen = async () => {
      const items: { title: string }[] = (await beenTo(viewer, m)).body.items;
      expect((await view(viewer, m)).body.beenToCount).toBe(items.length);
      return items.map((e) => e.title);
    };
    expect(await seen()).toEqual([]);
    expect((await myBeenTo(m)).body.items).toHaveLength(1);

    // An accepted transfer is theirs.
    await api.db.query(
      `insert into private.ticket_transfers (ticket_code, order_id, event_id, sender_kind, sender_name, recipient_name, recipient_email,
                                             status, expires_at, decided_at, holder_name, holder_notice_at, accepted_email,
                                             accepted_user_id, issued_code, wallet_serial)
       select t.code, t.order_id, t.event_id, 'buyer', 'Sam', 'Ada', $2, 'accepted', now() + interval '1 day', now(), 'Ada', now(), $2,
              $3, 'ABCD-2345', gen_random_uuid()
         from public.tickets t where t.order_id = $1 limit 1`,
      [transferred.orderId, m.email, m.userId],
    );
    expect(await seen()).toEqual(["Given to Ada"]);
    // Bought by another account with this email: still not theirs. By their own: it is.
    await linkOrder(planted.orderId, viewer);
    expect(await seen()).toEqual(["Given to Ada"]);
    await api.db.query(`update private.order_accounts set user_id = $1`, [m.userId]);
    expect((await seen()).sort()).toEqual(["Given to Ada", "Planted"]);
  });

  it("follows the profile's gate: blocked, suspended, hidden or no profile of their own is the same 404", async () => {
    const m = await person("Ada");
    await pastEvent(m);
    await privacy(m, { showBeenTo: true });
    const blocker = await person("Ben");
    await block(m, blocker);
    expect((await beenTo(blocker, m)).status).toBe(404);
    expect((await beenTo(await member(api, { profile: false }), m)).status).toBe(404);
    expect((await beenTo(await member(api, { emailVerified: false }), m)).status).toBe(403);
    const viewer = await member(api);
    await suspend(api, m);
    expect((await beenTo(viewer, m)).status).toBe(404);
  });
});

describe("deletion", () => {
  it("deleting the profile ends its follows; deleting the account deletes every row of it", async () => {
    const [ada, ben, cy] = [await person("Ada"), await person("Ben"), await person("Cy")];
    await follow(ada, ben);
    await follow(cy, ada);
    await follow(ben, cy);
    await privacy(ada, { showBeenTo: true });
    await privacy(cy, { openFollows: false });
    await api.call(deleteMyProfile, { token: ben.token, method: "DELETE" });
    expect(await followRows()).toHaveLength(1);
    const [{ result }] = await api.db.query<{ result: string }>(`select result from private.delete_account($1)`, [ada.userId]);
    expect(result).toBe("deleted");
    expect(await followRows()).toEqual([]);
    expect(await api.db.query(`select user_id from private.member_privacy`)).toEqual([{ user_id: cy.userId }]);
  });

  it("a session outliving its account can't write a privacy row", async () => {
    const m = await member(api);
    await api.db.query(`delete from auth.users where id = $1`, [m.userId]);
    expect((await privacy(m, { showAsGoing: false })).status).toBe(401);
  });
});

describe("concurrently", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("a follow and a block of the same pair leave no follow, whichever is first", async () => {
    for (let i = 0; i < 8; i += 1) {
      const [ada, ben] = [await person("Ada"), await person("Ben")];
      const [followed, blocked] = await Promise.all([follow(ada, ben), block(ben, ada)]);
      expect([201, 404]).toContain(followed.status);
      expect(blocked.status).toBe(201);
      expect(await followRows()).toEqual([]);
    }
  });

  it("a follow and either profile's deletion leave no follow", async () => {
    for (let i = 0; i < 8; i += 1) {
      const [ada, ben] = [await person("Ada"), await person("Ben")];
      const gone = i % 2 === 0 ? ada : ben;
      const [followed, deleted] = await Promise.all([follow(ada, ben), api.call(deleteMyProfile, { token: gone.token, method: "DELETE" })]);
      expect([201, 404, 409]).toContain(followed.status);
      expect(deleted.status).toBeLessThan(300);
      expect(await followRows()).toEqual([]);
    }
  });

  it("a follow and either account's deletion never deadlock, and leave nothing", async () => {
    for (let i = 0; i < 8; i += 1) {
      const [ada, ben] = [await person("Ada"), await person("Ben")];
      const gone = i % 2 === 0 ? ada : ben;
      const [followed, deleted] = await Promise.all([
        follow(ada, ben),
        api.db.query<{ result: string }>(`select result from private.delete_account($1)`, [gone.userId]),
      ]);
      // 401: the follower's own account went first, and their session with it.
      expect([201, 401, 404, 409]).toContain(followed.status);
      expect(deleted).toEqual([{ result: "deleted" }]);
      expect(await followRows()).toEqual([]);
    }
  });

  it("the same follow twice is one row, new once", async () => {
    const [ada, ben] = [await person("Ada"), await person("Ben")];
    const results = await Promise.all([1, 2, 3, 4].map(() => follow(ada, ben)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
    expect(await followRows()).toHaveLength(1);
  });

  it("taking a request back while it's declined never leaves it visible or waiting", async () => {
    for (let i = 0; i < 6; i += 1) {
      const [ada, ben] = [await person("Ada"), await person("Ben")];
      await privacy(ben, { openFollows: false });
      await follow(ada, ben);
      await Promise.all([unfollow(ada, ben), decline(ben, ada)]);
      expect((await view(ada, ben)).body.follow.status).toBe("none");
      expect(names(await requests(ben))).toEqual([]);
    }
  });
});
