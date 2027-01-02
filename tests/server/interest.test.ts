import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { putMyExternalGoing } from "@/lib/server/handlers/external-going";
import { deleteMyGoing, getGoingSummary, listGoingAttendees } from "@/lib/server/handlers/going";
import { deleteMyInterest, getMyInterest, INTEREST_RATE_LIMIT, putMyInterest } from "@/lib/server/handlers/interest";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { goingMember, member, suspend } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

/**
 * A ticketless "I'm going" on Sheltüh-ticketed events (docs/architecture/whos-going.md,
 * "Interested (going without a ticket)";
 * supabase/migrations/20261231000000_event_interest.sql): count only, as GET
 * /events/{id}/going's `interestedCount`.
 */

const HUMANITIX = "https://events.humanitix.com/neon-static";

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let event: EventRecord;
let externalEvent: EventRecord;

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
  event = await publishedEvent(api, organiser, admin);
  externalEvent = await publishedEvent(api, organiser, admin, {
    title: "Elsewhere",
    ticketingMode: "external",
    externalTicketUrl: HUMANITIX,
    ticketTypes: [],
  });
});

const params = (e: { eventId: string } = event) => ({ eventId: e.eventId });
const put = (m: { token: string }, e: { eventId: string } = event) =>
  api.call(putMyInterest, { token: m.token, params: params(e), method: "PUT" });
const del = (m: { token: string }, e: { eventId: string } = event) =>
  api.call(deleteMyInterest, { token: m.token, params: params(e), method: "DELETE" });
const mine = (m: { token: string }, e: { eventId: string } = event) =>
  api.call(getMyInterest, { token: m.token, params: params(e) });
const summary = (e: { eventId: string } = event) => api.call(getGoingSummary, { params: params(e) });
const interestedCount = async (e: { eventId: string } = event) => (await summary(e)).body.interestedCount;
const rows = async (e: { eventId: string } = event) =>
  api.db.query<{ user_id: string }>(`select user_id from private.event_interest where event_id = $1`, [e.eventId]);

async function tap(n: number, e: { eventId: string } = event) {
  for (let i = 0; i < n; i++) expect((await put(await api.signUp(), e)).status).toBe(200);
}

async function endEvent(e: EventRecord = event) {
  await api.db.query(
    `update public.events set starts_at = now() - interval '5 hours', ends_at = now() - interval '1 hour' where id = $1`,
    [e.eventId],
  );
}

describe("tapping 'I'm going' without a ticket", () => {
  it("toggles on and off, and is idempotent either way", async () => {
    const m = await api.signUp();
    expect((await mine(m)).body).toEqual({ interested: false, open: true });
    for (let i = 0; i < 2; i++) {
      const res = await put(m);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ interested: true, open: true });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(await rows()).toEqual([{ user_id: m.userId }]);
    const got = await mine(m);
    expect(got.body).toEqual({ interested: true, open: true });
    expect(got.headers.get("cache-control")).toBe("private, no-store");
    for (let i = 0; i < 2; i++) {
      const res = await del(m);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ interested: false, open: true });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(await rows()).toEqual([]);
  });

  it("two taps at once leave one row", async () => {
    const m = await api.signUp();
    const results = await Promise.all([put(m), put(m), put(m)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await rows()).toEqual([{ user_id: m.userId }]);
  });

  it("needs a signed-in caller (401) with a verified email (403) on PUT; GET and DELETE need a sign-in only", async () => {
    expect((await api.call(putMyInterest, { params: params(), method: "PUT" })).status).toBe(401);
    expect((await api.call(getMyInterest, { params: params() })).status).toBe(401);
    expect((await api.call(deleteMyInterest, { params: params(), method: "DELETE" })).status).toBe(401);
    expect((await api.call(putMyInterest, { token: "not-a-token", params: params(), method: "PUT" })).status).toBe(401);
    const unverified = await api.signUp({ emailVerified: false });
    expect((await put(unverified)).status).toBe(403);
    expect(await rows()).toEqual([]);
    expect((await mine(unverified)).status).toBe(200);
    expect((await del(unverified)).status).toBe(200);
  });

  it("is refused for an external event (409 code external), a missing or malformed one (404)", async () => {
    const m = await api.signUp();
    const res = await put(m, externalEvent);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "external" });
    expect(await rows(externalEvent)).toEqual([]);
    expect((await put(m, { eventId: crypto.randomUUID() })).status).toBe(404);
    expect((await put(m, { eventId: "nope" })).status).toBe(404);
    expect((await mine(m, { eventId: "nope" })).status).toBe(404);
    expect((await mine(m, { eventId: crypto.randomUUID() })).status).toBe(404);
    expect((await del(m, { eventId: "nope" })).status).toBe(404);
    // Its status reads as closed, not as an error.
    expect((await mine(m, externalEvent)).body).toEqual({ interested: false, open: false });
  });

  it("is refused once the event has ended (409 code ended), keeps the old tap out of the count, and undo still works", async () => {
    const m = await api.signUp();
    expect((await put(m)).status).toBe(200);
    await tap(3);
    expect(await interestedCount()).toBe(4);
    await endEvent();
    const late = await put(await api.signUp());
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: "ended" });
    expect((await mine(m)).body).toEqual({ interested: false, open: false });
    expect(await interestedCount()).toBeNull();
    expect((await del(m)).status).toBe(200);
    expect(await rows()).toHaveLength(3);
  });

  it("is refused for an unpublished event (404); undo still works there", async () => {
    const m = await api.signUp();
    expect((await put(m)).status).toBe(200);
    await api.call(adminUnpublishEvent, { token: admin.token, params: params(), body: { reason: "x" } });
    expect((await put(await api.signUp())).status).toBe(404);
    expect((await mine(m)).status).toBe(404);
    expect((await summary()).status).toBe(404);
    const undo = await del(m);
    expect(undo.status).toBe(200);
    expect(undo.body).toEqual({ interested: false, open: false });
    expect(await rows()).toEqual([]);
  });

  it("is limited to 30 taps and undos an hour per member (429), counting both, apart from external-going's", async () => {
    const m = await api.signUp();
    for (let i = 0; i < INTEREST_RATE_LIMIT.hits; i++) {
      expect((await (i % 2 === 0 ? put(m) : del(m))).status).toBe(200);
    }
    const limited = await put(m);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect((await del(m)).status).toBe(429);
    // Its own bucket: external-going still works for this member, and another member is unaffected.
    expect((await api.call(putMyExternalGoing, { token: m.token, params: params(externalEvent), method: "PUT" })).status).toBe(200);
    expect((await put(await api.signUp())).status).toBe(200);
  });

  it("the database function refuses what the handler would, whoever calls it", async () => {
    const m = await api.signUp();
    const call = async (eventId: string, userId: string) =>
      (await api.db.query<{ r: string }>(`select private.set_event_interest($1, $2) as r`, [eventId, userId]))[0].r;
    expect(await call(event.eventId, m.userId)).toBe("interested");
    expect(await call(event.eventId, m.userId)).toBe("interested");
    expect(await call(externalEvent.eventId, m.userId)).toBe("external");
    expect(await call(crypto.randomUUID(), m.userId)).toBe("event_unavailable");
    expect(await call(event.eventId, crypto.randomUUID())).toBe("user_unavailable");
    await endEvent();
    expect(await call(event.eventId, (await api.signUp()).userId)).toBe("ended");
  });
});

describe("interestedCount on GET /events/{id}/going", () => {
  it("is null below three (0, 1 and 2 look the same), then the number, with no names", async () => {
    expect(await interestedCount()).toBeNull();
    await tap(2);
    expect(await interestedCount()).toBeNull();
    await tap(1);
    const res = await summary();
    expect(res.body).toEqual({ count: 0, closed: false, countHidden: true, interestedCount: 3 });
    expect(JSON.stringify(res.body)).not.toMatch(/user|email|name/i);
    await tap(1);
    expect(await interestedCount()).toBe(4);
  });

  it("counts only that event, and is null for an external event whatever rows it has", async () => {
    await tap(3);
    const other = await publishedEvent(api, organiser, admin, { title: "Another" });
    expect(await interestedCount(other)).toBeNull();
    for (let i = 0; i < 3; i++) {
      const u = await api.signUp();
      await api.db.query(`insert into private.event_interest (event_id, user_id) values ($1, $2)`, [externalEvent.eventId, u.userId]);
    }
    expect(await interestedCount(externalEvent)).toBeNull();
  });

  it("is shown while Who's Going is switched off (count only, no names)", async () => {
    await tap(3);
    await api.db.query(`update public.events set whos_going_enabled = false where id = $1`, [event.eventId]);
    expect((await summary()).body).toEqual({ count: 0, closed: true, countHidden: false, interestedCount: 3 });
  });

  it("counts every tap, separately from Who's Going's count: leaving Who's Going never moves it", async () => {
    // Four ticket holders opted in to Who's Going who also tapped "I'm going": in both numbers.
    const holders = [
      await goingMember(api, event),
      await goingMember(api, event),
      await goingMember(api, event),
      await goingMember(api, event),
    ];
    for (const h of holders) expect((await put(h)).status).toBe(200);
    expect((await summary()).body).toEqual({ count: 4, closed: false, countHidden: false, interestedCount: 4 });
    // A ticket holder who never opted in, and two fans without tickets.
    const quiet = await member(api);
    await insertOrder(api, event, quiet.email);
    expect((await put(quiet)).status).toBe(200);
    await tap(2);
    expect((await summary()).body).toEqual({ count: 4, closed: false, countHidden: false, interestedCount: 7 });

    // Leaving Who's Going moves `count` alone: the two numbers never move
    // together, so a watcher can't tell that the one who left had tapped.
    const left = await api.call(deleteMyGoing, { token: holders[0].token, params: params(), method: "DELETE" });
    expect(left.status).toBe(200);
    expect((await summary()).body).toEqual({ count: 3, closed: false, countHidden: false, interestedCount: 7 });

    // Suspension and the organiser's switch change `count` only too.
    await suspend(api, holders[1]);
    expect((await summary()).body).toEqual({ count: 0, closed: false, countHidden: true, interestedCount: 7 });
    await api.db.query(`update public.events set whos_going_enabled = false where id = $1`, [event.eventId]);
    expect((await summary()).body).toEqual({ count: 0, closed: true, countHidden: false, interestedCount: 7 });

    // Only an undo lowers it.
    expect((await del(holders[2])).status).toBe(200);
    expect(await interestedCount()).toBe(6);
  });

  it("reaches the threshold with taps by members who are also on Who's Going", async () => {
    const holders = [await goingMember(api, event), await goingMember(api, event)];
    for (const h of holders) expect((await put(h)).status).toBe(200);
    expect(await interestedCount()).toBeNull();
    const third = await goingMember(api, event);
    expect((await put(third)).status).toBe(200);
    expect((await summary()).body).toEqual({ count: 3, closed: false, countHidden: false, interestedCount: 3 });
    expect((await del(third)).status).toBe(200);
    expect((await summary()).body).toEqual({ count: 3, closed: false, countHidden: false, interestedCount: null });
  });

  it("never puts a tapper on the Who's Going list", async () => {
    const viewer = await goingMember(api, event);
    const fan = await member(api, { displayName: "Ticketless Fan" });
    expect((await put(fan)).status).toBe(200);
    const list = await api.call(listGoingAttendees, { token: viewer.token, params: params() });
    expect(list.status).toBe(200);
    expect(list.body.items.map((a: { displayName: string }) => a.displayName)).toEqual([viewer.displayName]);
  });
});

describe("retention and cascades", () => {
  it("deleting a member's account removes their taps, and the count follows", async () => {
    const members = [await api.signUp(), await api.signUp(), await api.signUp()];
    for (const m of members) expect((await put(m)).status).toBe(200);
    expect(await interestedCount()).toBe(3);
    await api.db.query(`delete from auth.users where id = $1`, [members[0].userId]);
    expect((await rows()).map((r) => r.user_id).sort()).toEqual([members[1].userId, members[2].userId].sort());
    expect(await interestedCount()).toBeNull();
  });

  it("deleting the event removes its taps", async () => {
    await tap(2);
    await api.db.query(`delete from public.events where id = $1`, [event.eventId]);
    expect(await api.db.query(`select 1 from private.event_interest`)).toEqual([]);
  });

  it("purge_social_data deletes taps 30 days after the event ended, and no sooner", async () => {
    const old = await publishedEvent(api, organiser, admin, { title: "Old" });
    const m = await api.signUp();
    expect((await put(m, old)).status).toBe(200);
    expect((await put(m, event)).status).toBe(200);
    const endedDaysAgo = (e: EventRecord, days: number) =>
      api.db.query(
        `update public.events set starts_at = now() - make_interval(days => $2) - interval '3 hours',
                                  ends_at = now() - make_interval(days => $2) where id = $1`,
        [e.eventId, days],
      );
    await endedDaysAgo(old, 29);
    await api.db.query(`select * from private.purge_social_data()`);
    expect(await rows(old)).toHaveLength(1);
    await endedDaysAgo(old, 31);
    await api.db.query(`select * from private.purge_social_data()`);
    expect(await rows(old)).toEqual([]);
    expect(await rows(event)).toHaveLength(1);
  });

  it("clients can't reach the table or the functions", async () => {
    for (const role of ["anon", "authenticated"]) {
      const [t] = await api.db.query<{ ok: boolean }>(
        `select has_table_privilege($1, 'private.event_interest', 'select') as ok`,
        [role],
      );
      expect(t.ok).toBe(false);
      for (const fn of ["set_event_interest(uuid, uuid)", "unset_event_interest(uuid, uuid)", "event_interest_state(uuid, uuid)"]) {
        const [f] = await api.db.query<{ ok: boolean }>(`select has_function_privilege($1, $2, 'execute') as ok`, [
          role,
          `private.${fn}`,
        ]);
        expect(f.ok).toBe(false);
      }
    }
  });
});
