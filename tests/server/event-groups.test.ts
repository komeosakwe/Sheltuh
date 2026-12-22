import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_GROUP_DATES } from "@/lib/api/event-groups";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { resetEventGroupsWarning } from "@/lib/server/event-groups";
import {
  EVENT_GROUP_LIMIT,
  GROUPS_UNAVAILABLE,
  GROUP_IDS_INVALID,
  GROUP_NOT_YOURS,
  GROUP_TOO_MANY,
  adminGetEventGroup,
  adminSetEventGroup,
  getEventGroup,
  setEventGroup,
} from "@/lib/server/handlers/event-groups";
import { followOrganiser, listFollowingEvents } from "@/lib/server/handlers/follows";
import { createCheckout } from "@/lib/server/handlers/orders";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { getTrendingEvents } from "@/lib/server/handlers/trending";
import type { EventRecord, PublicEvent } from "@/lib/server/types";
import { embeddedSession, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Dates of the same event (docs/architecture.md, "Dates of the same event";
 * supabase/migrations/20261222000000_event_groups.sql).
 */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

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
});

const FREE = [{ id: "ga", name: "GA", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }];
/** `day` of March 2027. */
const on = (day: number, extra: Record<string, unknown> = {}) => ({
  start: { date: `2027-03-${String(day).padStart(2, "0")}`, time: "20:00" },
  end: { date: `2027-03-${String(day).padStart(2, "0")}`, time: "23:00" },
  ticketTypes: FREE,
  ...extra,
});
const live = (day: number, extra: Record<string, unknown> = {}) => publishedEvent(api, organiser, admin, on(day, extra));

const put = (eventId: string, eventIds: unknown, token: string = organiser.token) =>
  api.call(setEventGroup, { token, params: { eventId }, body: { eventIds }, method: "PUT" });
const adminPut = (eventId: string, eventIds: unknown, token: string = admin.token) =>
  api.call(adminSetEventGroup, { token, params: { eventId }, body: { eventIds }, method: "PUT" });
const get = (eventId: string, token: string = organiser.token) => api.call(getEventGroup, { token, params: { eventId } });
const page = async (event: { slug: string }) =>
  (await api.call(getPublicEventBySlug, { params: { slug: event.slug } })).body as PublicEvent;
const feed = async () => (await api.call(listPublicEvents, { query: { upcoming: "1" } })).body.items as PublicEvent[];
const selected = (body: { options: { eventId: string; selected: boolean }[] }) =>
  body.options.filter((o) => o.selected).map((o) => o.eventId);

/** Every group as sorted lists of its events' ids. */
async function groups(): Promise<string[][]> {
  const rows = await api.db.query<{ ids: string[] }>(
    `select array_agg(event_id::text order by event_id) as ids from private.event_groups group by group_id order by 1`,
  );
  return rows.map((r) => r.ids);
}
const ids = (...events: { eventId: string }[]) => events.map((e) => e.eventId).sort();

/** Ended yesterday. */
const end = (eventId: string) =>
  api.db.query(`update public.events set starts_at = now() - interval '1 day 3 hours', ends_at = now() - interval '1 day' where id = $1`, [eventId]);
const sellOut = (eventId: string) =>
  api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1`, [eventId]);

describe("grouping an event's dates", () => {
  it("lists the organiser's other events, same titles first, and saves the ticked ones as one group", async () => {
    const other = await live(1, { title: "Something else" });
    const later = await live(20, { title: "  neon static " });
    const sooner = await live(10);
    const draft = await draftEvent(api, organiser, on(5));
    const event = await live(15);
    const before = await get(event.eventId);
    expect(before.status).toBe(200);
    expect(before.headers.get("cache-control")).toBe("private, no-store");
    expect(before.body.eventId).toBe(event.eventId);
    expect(before.body.options.map((o: { eventId: string }) => o.eventId)).toEqual(
      [draft, sooner, later, other].map((e) => e.eventId),
    );
    expect(before.body.options[1]).toEqual({
      eventId: sooner.eventId,
      title: "Neon Static",
      startsAt: sooner.startsAt,
      timeZone: "Australia/Melbourne",
      venueName: "The Tote",
      suburb: "Collingwood",
      state: "VIC",
      status: "published",
      sameTitle: true,
      selected: false,
      otherGroup: [],
    });
    expect(before.body.options.map((o: { sameTitle: boolean }) => o.sameTitle)).toEqual([true, true, true, false]);

    const saved = await put(event.eventId, [sooner.eventId, later.eventId, sooner.eventId, event.eventId]);
    expect(saved.status).toBe(200);
    expect(saved.headers.get("cache-control")).toBe("private, no-store");
    expect(selected(saved.body)).toEqual([sooner.eventId, later.eventId]);
    expect(await groups()).toEqual([ids(sooner, later, event)]);
    // The same from any of its dates.
    expect(selected((await get(later.eventId)).body)).toEqual([sooner.eventId, event.eventId]);
    // Nothing on the events themselves moved.
    const [row] = await api.db.query<{ updated_at: Date }>(`select updated_at from public.events where id = $1`, [event.eventId]);
    expect(new Date(row.updated_at).toISOString()).toBe(event.updatedAt);
  });

  it("is idempotent: the same set again writes nothing and costs nothing", async () => {
    const [a, b] = [await live(1), await live(2)];
    await put(a.eventId, [b.eventId]);
    const read = () => api.db.query(`select * from private.event_groups order by event_id`);
    const first = await read();
    for (let i = 0; i < 3; i++) expect((await put(a.eventId, [b.eventId.toUpperCase()])).status).toBe(200);
    expect(await read()).toEqual(first);
    const [limit] = await api.db.query<{ hits: number }>(`select hits from private.rate_limits where bucket = 'event_groups'`);
    expect(limit.hits).toBe(1);
  });

  it("replaces the whole set, keeping the group's id; [] ungroups them all", async () => {
    const [a, b, c] = [await live(1), await live(2), await live(3)];
    await put(a.eventId, [b.eventId]);
    const id = (await page(a)).group?.id;
    await put(a.eventId, [c.eventId]);
    expect(await groups()).toEqual([ids(a, c)]);
    expect((await page(a)).group?.id).toBe(id);
    expect(await page(b)).not.toHaveProperty("group");

    await put(a.eventId, [b.eventId, c.eventId]);
    const none = await put(a.eventId, []);
    expect(none.status).toBe(200);
    expect(selected(none.body)).toEqual([]);
    expect(await groups()).toEqual([]);
    expect((await put(a.eventId, [])).status).toBe(200);
  });

  it("moves an event out of its old group, and a group left with one event goes", async () => {
    const [a, b, c, d, e] = [await live(1), await live(2), await live(3), await live(4), await live(5)];
    await put(c.eventId, [d.eventId, e.eventId]);
    await put(a.eventId, [b.eventId]);
    await put(a.eventId, [b.eventId, c.eventId]);
    expect(await groups()).toEqual([ids(a, b, c), ids(d, e)].sort((x, y) => (x[0] < y[0] ? -1 : 1)));
    await put(a.eventId, [b.eventId, c.eventId, d.eventId]);
    expect(await groups()).toEqual([ids(a, b, c, d)]);
  });

  it("changes made at once never leave an event in two groups, a group of one, or a mix of two saves", async () => {
    const events = [];
    for (let day = 1; day <= 6; day++) events.push(await live(day));
    const [a, b, c, d, e, f] = events;
    for (let round = 0; round < 4; round++) {
      const results = await Promise.all([
        put(a.eventId, [b.eventId, c.eventId]),
        put(b.eventId, [d.eventId]),
        put(c.eventId, [e.eventId, f.eventId]),
        put(d.eventId, [a.eventId, f.eventId]),
        put(a.eventId, []),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      const all = await groups();
      expect(all.every((g) => g.length >= 2)).toBe(true);
      expect(new Set(all.flat()).size).toBe(all.flat().length);
      await api.db.query(`delete from private.rate_limits`);
    }
    // The same save many times at once: one group.
    await Promise.all(Array.from({ length: 6 }, () => put(a.eventId, [b.eventId, c.eventId])));
    expect((await groups()).filter((g) => g.includes(a.eventId))).toEqual([ids(a, b, c)]);
  });

  it("deleting an event takes it out of its group", async () => {
    const [a, b] = [await live(1), await live(2)];
    const draft = await draftEvent(api, organiser, on(3));
    await put(a.eventId, [b.eventId, draft.eventId]);
    await api.db.query(`delete from public.events where id = $1`, [draft.eventId]);
    expect(await groups()).toEqual([ids(a, b)]);
  });
});

describe("an event already in another group", () => {
  const option = (body: { options: { eventId: string; otherGroup: string[] }[] }, eventId: string) =>
    body.options.find((o) => o.eventId === eventId);

  it("names the rest of its group on each option, ended ones listed so the group can move whole", async () => {
    const [a, b, c, d, e] = [await live(1), await live(2), await live(3), await live(4), await live(5)];
    await put(b.eventId, [c.eventId, d.eventId]);
    await end(d.eventId);
    const { body } = await get(a.eventId);
    expect(option(body, b.eventId)?.otherGroup.sort()).toEqual(ids(c, d));
    expect(option(body, d.eventId)?.otherGroup.sort()).toEqual(ids(b, c));
    expect(option(body, e.eventId)?.otherGroup).toEqual([]);

    const saved = await put(a.eventId, [b.eventId, c.eventId, d.eventId]);
    expect(await groups()).toEqual([ids(a, b, c, d)]);
    // Its own group is no "other" group.
    expect(saved.body.options.map((o: { otherGroup: string[] }) => o.otherGroup)).toEqual([[], [], [], []]);
    // From an event outside it, the rest of the group is everyone but the option itself.
    expect(option((await get(e.eventId)).body, a.eventId)?.otherGroup.sort()).toEqual(ids(b, c, d));
  });

  it("never names another organiser's event from a row written by hand", async () => {
    const [a, b] = [await live(1), await live(2)];
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    const theirs = await publishedEvent(api, other, admin, on(3));
    await api.db.query(
      `insert into private.event_groups (event_id, group_id) select x, '00000000-0000-4000-8000-000000000001' from unnest($1::uuid[]) x`,
      [[b.eventId, theirs.eventId]],
    );
    expect(option((await get(a.eventId)).body, b.eventId)?.otherGroup).toEqual([]);
  });
});

describe("the log and a change of organiser", () => {
  const log = async () =>
    (
      await api.db.query<{ event_id: string; action: string; actor_id: string; details: unknown }>(
        `select event_id, action::text, actor_id, details from public.event_moderation_log where details ? 'dates' order by id`,
      )
    ).map((row) => ({ ...row, details: typeof row.details === "string" ? JSON.parse(row.details) : row.details }));
  const entry = (event: { eventId: string }, old: { eventId: string }[], next: { eventId: string }[], actor: string) => ({
    event_id: event.eventId,
    action: "edited",
    actor_id: actor,
    details: { dates: { old: ids(...old), new: ids(...next) } },
  });
  const sorted = <T extends { event_id: string }>(rows: T[]) => [...rows].sort((x, y) => (x.event_id < y.event_id ? -1 : 1));

  it("logs every event whose other dates changed, by who did it, and nothing for no change", async () => {
    const [a, b, c, d] = [await live(1), await live(2), await live(3), await live(4)];
    await put(c.eventId, [d.eventId]);
    await api.db.query(`delete from public.event_moderation_log where details ? 'dates'`);
    await put(a.eventId, [b.eventId, c.eventId]);
    expect(sorted(await log())).toEqual(
      sorted([
        entry(a, [], [b, c], organiser.userId),
        entry(b, [], [a, c], organiser.userId),
        entry(c, [d], [a, b], organiser.userId),
        entry(d, [c], [], organiser.userId),
      ]),
    );
    await api.db.query(`delete from public.event_moderation_log where details ? 'dates'`);
    await put(a.eventId, [b.eventId, c.eventId]);
    expect(await log()).toEqual([]);
    await adminPut(a.eventId, []);
    expect(sorted(await log())).toEqual(
      sorted([entry(a, [b, c], [], admin.userId), entry(b, [a, c], [], admin.userId), entry(c, [a, b], [], admin.userId)]),
    );
  });

  it("an event given to another organiser leaves its group, and a group of one goes", async () => {
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    const [a, b, c] = [await live(1), await live(2), await live(3)];
    await put(a.eventId, [b.eventId, c.eventId]);
    const move = (eventId: string, organiserId: string) =>
      api.db.query(`update public.events set organiser_id = $2 where id = $1`, [eventId, organiserId]);
    // Setting the same organiser again changes nothing.
    await move(a.eventId, organiser.organiserId);
    expect(await groups()).toEqual([ids(a, b, c)]);
    await move(a.eventId, other.organiserId);
    expect(await groups()).toEqual([ids(b, c)]);
    await move(b.eventId, other.organiserId);
    expect(await groups()).toEqual([]);
  });
});

describe("who may group", () => {
  it("401 signed out, 403 not an approved organiser, 404 someone else's or no event (GET and PUT)", async () => {
    const event = await draftEvent(api, organiser);
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    const member = await api.signUp();
    const status = async (eventId: string, token?: string) => [
      (await api.call(getEventGroup, { token, params: { eventId } })).status,
      (await api.call(setEventGroup, { token, params: { eventId }, body: { eventIds: [] }, method: "PUT" })).status,
    ];
    expect(await status(event.eventId)).toEqual([401, 401]);
    expect(await status(event.eventId, member.token)).toEqual([403, 403]);
    expect(await status(event.eventId, other.token)).toEqual([404, 404]);
    expect(await status(crypto.randomUUID(), organiser.token)).toEqual([404, 404]);
    expect(await status("not-an-id", organiser.token)).toEqual([404, 404]);
  });

  it("refuses another organiser's event with the same answer as one that doesn't exist, writing nothing", async () => {
    const [a, b] = [await live(1), await live(2)];
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    const theirs = await publishedEvent(api, other, admin, on(3));
    const answers = [];
    for (const id of [theirs.eventId, crypto.randomUUID(), "not-an-id"]) {
      const res = await put(a.eventId, [b.eventId, id]);
      expect(res.status).toBe(400);
      answers.push(res.body);
    }
    expect(answers[0].fieldErrors).toEqual({ eventIds: GROUP_NOT_YOURS });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect((await adminPut(a.eventId, [theirs.eventId])).body).toEqual(answers[0]);
    expect(await groups()).toEqual([]);
    expect((await get(a.eventId)).body.options.map((o: { eventId: string }) => o.eventId)).not.toContain(theirs.eventId);
  });

  it("400 for a bad body or more than the most other dates", async () => {
    const event = await draftEvent(api, organiser);
    for (const bad of [undefined, null, "x", {}, [1], [null]]) {
      const res = await put(event.eventId, bad);
      expect([res.status, res.body.fieldErrors]).toEqual([400, { eventIds: GROUP_IDS_INVALID }]);
    }
    const many = await put(event.eventId, Array.from({ length: MAX_GROUP_DATES + 1 }, () => crypto.randomUUID()));
    expect([many.status, many.body.fieldErrors]).toEqual([400, { eventIds: GROUP_TOO_MANY }]);
    // The database holds the same limit.
    const [row] = await api.db.query<{ r: string }>(
      `select private.set_event_group($1, $2, $3, array[gen_random_uuid(), gen_random_uuid()], 1, 30, '1 hour') as r`,
      [event.eventId, organiser.userId, organiser.organiserId],
    );
    expect(row.r).toBe("too_many");
  });

  it("the database checks the owner and approval again", async () => {
    const event = await draftEvent(api, organiser);
    const call = async (actor: string) =>
      (await api.db.query<{ r: string }>(`select private.set_event_group($1, $2, $3, '{}', 50, 30, '1 hour') as r`, [
        event.eventId, actor, organiser.organiserId,
      ]))[0].r;
    expect(await call(admin.userId)).toBe("not_found");
    await api.db.query(`update public.organisers set status = 'rejected' where id = $1`, [organiser.organiserId]);
    expect(await call(organiser.userId)).toBe("not_approved");
  });

  it("an admin groups any organiser's events, with no allowance; an organiser can't use the admin route", async () => {
    const [a, b] = [await live(1), await live(2)];
    expect((await adminPut(a.eventId, [b.eventId], organiser.token)).status).toBe(403);
    expect((await api.call(adminGetEventGroup, { token: organiser.token, params: { eventId: a.eventId } })).status).toBe(403);
    expect((await api.call(adminSetEventGroup, { params: { eventId: a.eventId }, body: { eventIds: [] }, method: "PUT" })).status).toBe(401);
    expect((await adminPut(crypto.randomUUID(), [])).status).toBe(404);

    for (let i = 0; i < EVENT_GROUP_LIMIT.limit + 2; i++) {
      expect((await adminPut(a.eventId, i % 2 === 0 ? [b.eventId] : [])).status).toBe(200);
    }
    const saved = await adminPut(a.eventId, [b.eventId]);
    expect(selected(saved.body)).toEqual([b.eventId]);
    const read = await api.call(adminGetEventGroup, { token: admin.token, params: { eventId: b.eventId } });
    expect(selected(read.body)).toEqual([a.eventId]);
    const by = await api.db.query<{ updated_by: string }>(`select distinct updated_by from private.event_groups`);
    expect(by).toEqual([{ updated_by: admin.userId }]);
  });

  it("limits an organiser to 30 changes an hour", async () => {
    expect(EVENT_GROUP_LIMIT).toEqual({ limit: 30, window: "1 hour" });
    const [a, b] = [await draftEvent(api, organiser, on(1)), await draftEvent(api, organiser, on(2))];
    for (let i = 0; i < EVENT_GROUP_LIMIT.limit; i++) {
      expect((await put(a.eventId, i % 2 === 0 ? [b.eventId] : [])).status).toBe(200);
    }
    const limited = await put(a.eventId, [b.eventId]);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("3600");
    expect(await groups()).toEqual([]);
    // What it already is still answers.
    expect((await put(a.eventId, [])).status).toBe(200);
  });
});

describe("what the public sees", () => {
  it("the event page gets every date, soonest first; lists get the id and a count", async () => {
    const [b, a, c] = [await live(12), await live(4), await live(20, { venueName: "The Corner", suburb: "Richmond" })];
    await put(b.eventId, [a.eventId, c.eventId]);
    const shown = await page(b);
    expect(shown.group).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      moreDates: 2,
      dates: [a, b, c].map((e) => ({
        eventId: e.eventId,
        slug: e.slug,
        title: "Neon Static",
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        timeZone: "Australia/Melbourne",
        state: "VIC",
        venueName: e.venueName,
        suburb: e.suburb,
        soldOut: false,
      })),
    });
    expect(adaptPublicEvent(shown).group).toEqual(shown.group);
    const listed = { id: shown.group!.id, moreDates: 2 };
    expect((await feed()).map((e) => e.group)).toEqual([listed, listed, listed]);
    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.body.upcomingEvents.map((e: PublicEvent) => e.group)).toEqual([listed, listed, listed]);

    const member = await api.signUp();
    await api.call(followOrganiser, { token: member.token, params: { organiserId: organiser.organiserId }, body: {} });
    const following = await api.call(listFollowingEvents, { token: member.token });
    expect(following.body.items.map((e: PublicEvent) => e.group)).toEqual([listed, listed, listed]);

    await api.db.query(
      `insert into private.trending_snapshot (rank, event_id, score, computed_at)
       select row_number() over (order by starts_at), id, 1, now() from public.events`,
    );
    const trending = await api.call(getTrendingEvents);
    expect(trending.body.items.map((i: { event: PublicEvent }) => i.event.group)).toEqual([listed, listed, listed]);
  });

  it("an ungrouped event's payload is unchanged", async () => {
    const event = await live(1);
    const [before, beforeFeed] = [await page(event), await feed()];
    expect(before).not.toHaveProperty("group");
    expect(beforeFeed[0]).not.toHaveProperty("group");
    expect(adaptPublicEvent(before)).not.toHaveProperty("group");
    const [a, b] = [await live(2), await live(3)];
    await put(a.eventId, [b.eventId]);
    expect(await page(event)).toEqual(before);
    expect((await feed())[0]).toEqual(beforeFeed[0]);
  });

  it("never reveals a draft, in review or unpublished date, not even in the count", async () => {
    const [a, b] = [await live(1), await live(2)];
    const draft = await draftEvent(api, organiser, on(3, { title: "Secret date" }));
    await put(a.eventId, [draft.eventId]);
    expect(await page(a)).not.toHaveProperty("group");
    expect((await feed()).every((e) => !("group" in e))).toBe(true);

    await put(a.eventId, [b.eventId, draft.eventId]);
    for (const status of ["draft", "pending_review", "rejected"]) {
      await api.db.query(`update public.events set status = $2::public.event_status where id = $1`, [draft.eventId, status]);
      const shown = await page(a);
      expect(shown.group?.moreDates).toBe(1);
      expect(shown.group?.dates?.map((d) => d.eventId)).toEqual([a.eventId, b.eventId]);
      expect(JSON.stringify([shown, await feed()])).not.toMatch(new RegExp(`${draft.eventId}|Secret date|${draft.slug}`));
    }
  });

  it("leaves out ended dates; an ended date's own page still offers the ones to come", async () => {
    const [a, b, c] = [await live(1), await live(2), await live(3)];
    await put(a.eventId, [b.eventId, c.eventId]);
    await end(a.eventId);
    expect((await page(b)).group).toMatchObject({ moreDates: 1, dates: [{ eventId: b.eventId }, { eventId: c.eventId }] });
    expect((await page(a)).group).toMatchObject({
      moreDates: 2,
      dates: [{ eventId: a.eventId }, { eventId: b.eventId }, { eventId: c.eventId }],
    });
    // Past events on the profile don't carry it.
    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.body.recentEvents).toHaveLength(1);
    expect(profile.body.recentEvents[0]).not.toHaveProperty("group");
    // The editor keeps an ended date that's selected, so saving the ticks doesn't drop it.
    expect(selected((await get(b.eventId)).body)).toContain(a.eventId);
    await end(c.eventId);
    expect(await page(b)).not.toHaveProperty("group");
  });

  it("an upcoming date whose only other date just ended shares its card, without counting it", async () => {
    const [past, next] = [await live(1), await live(2)];
    await put(past.eventId, [next.eventId]);
    await end(past.eventId);
    const recent = (await api.call(listPublicEvents, { query: { upcoming: "1", recent: "1" } })).body.items as PublicEvent[];
    const groupOf = (items: PublicEvent[], eventId: string) => items.find((e) => e.eventId === eventId)?.group;
    const id = groupOf(recent, next.eventId)?.id;
    expect(id).toEqual(expect.any(String));
    expect(groupOf(recent, next.eventId)).toEqual({ id, moreDates: 0 });
    expect(groupOf(recent, past.eventId)).toEqual({ id, moreDates: 1 });
    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.body.upcomingEvents[0].group).toEqual({ id, moreDates: 0 });
    // Its own page has no other date to offer.
    expect(await page(next)).not.toHaveProperty("group");

    // An unpublished one says nothing, nor does one that ended before the recent window.
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [past.eventId]);
    expect((await feed())[0]).not.toHaveProperty("group");
    await api.db.query(
      `update public.events set status = 'published', starts_at = now() - interval '15 days 3 hours', ends_at = now() - interval '15 days'
        where id = $1`,
      [past.eventId],
    );
    expect((await feed())[0]).not.toHaveProperty("group");
  });

  it("says which dates are sold out by the event page's own rule", async () => {
    const two = [...FREE, { ...FREE[0], id: "late", name: "Late" }];
    const [a, gone, half] = [await live(1), await live(2), await live(3, { ticketTypes: two })];
    const external = await live(4, { ticketingMode: "external", externalTicketUrl: "https://humanitix.com/e/x", ticketTypes: [] });
    await put(a.eventId, [gone.eventId, half.eventId, external.eventId]);
    await sellOut(gone.eventId);
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1 and id = 'late'`, [half.eventId]);
    const dates = (await page(a)).group!.dates!;
    expect(dates.map((d) => d.soldOut)).toEqual([false, true, false, false]);
    for (const [i, event] of [a, gone, half, external].entries()) {
      const own = await page(event);
      expect(own.soldOut).toBe(dates[i].soldOut);
      // The same list from every date.
      expect(own.group!.dates).toEqual(dates);
    }
  });

  it("a row written by hand never links two organisers' events", async () => {
    const a = await live(1);
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    const theirs = await publishedEvent(api, other, admin, on(2));
    await api.db.query(
      `insert into private.event_groups (event_id, group_id) select x, '00000000-0000-4000-8000-000000000001' from unnest($1::uuid[]) x`,
      [[a.eventId, theirs.eventId]],
    );
    expect(await page(a)).not.toHaveProperty("group");
    expect((await feed()).every((e) => !("group" in e))).toBe(true);
  });
});

describe("before the migration is applied", () => {
  let old: TestApi;
  let event: EventRecord;
  let oldAdmin: { token: string; userId: string };
  let owner: { token: string; userId: string; organiserId: string };

  beforeAll(async () => {
    const testDb = await createTestDb();
    old = new TestApi(testDb.db);
    oldAdmin = await signUpAdmin(old);
    owner = await approvedOrganiser(old, oldAdmin);
    event = await publishedEvent(old, owner, oldAdmin);
    for (const day of [1, 2]) await publishedEvent(old, owner, oldAdmin, on(day));
    await old.db.query(
      `insert into private.trending_snapshot (rank, event_id, score, computed_at)
       select row_number() over (order by starts_at), id, 1, now() from public.events`,
    );
    await old.db.query(`drop trigger events_leave_group_on_organiser_change on public.events`);
    await old.db.query(`drop function private.leave_event_group()`);
    await old.db.query(`drop function private.event_other_dates(uuid, uuid)`);
    await old.db.query(`drop function private.set_event_group(uuid, uuid, uuid, uuid[], integer, integer, interval)`);
    await old.db.query(`drop table private.event_groups`);
  });

  beforeEach(() => {
    resetEventGroupsWarning();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("the feed, event page, profile and trending answer as before, warning once", async () => {
    const list = await old.call(listPublicEvents, { query: { upcoming: "1" } });
    expect([list.status, list.body.items.length]).toEqual([200, 3]);
    const one = await old.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect([one.status, one.body.eventId]).toEqual([200, event.eventId]);
    const profile = await old.call(getPublicOrganiserProfile, { params: { organiserId: owner.organiserId } });
    expect([profile.status, profile.body.upcomingEvents.length]).toEqual([200, 3]);
    const trending = await old.call(getTrendingEvents);
    expect([trending.status, trending.body.items.length]).toEqual([200, 3]);
    expect(JSON.stringify([list.body, one.body, profile.body, trending.body])).not.toContain('"group":');
    expect(vi.mocked(console.warn).mock.calls.filter(([m]) => String(m).includes("20261222000000_event_groups.sql"))).toHaveLength(1);
  });

  it("checkout still works", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    old.stripe.checkout.sessions.create.mockResolvedValue(embeddedSession("cs_groups"));
    const res = await old.call(createCheckout, {
      params: { eventId: event.eventId },
      body: { lineItems: [{ ticketTypeId: "ga", quantity: 1 }] },
    });
    expect(res.status).toBe(201);
  });

  it("GET and PUT are a 503, after the usual checks", async () => {
    const params = { eventId: event.eventId };
    const body = { eventIds: [] };
    const answers = [
      await old.call(getEventGroup, { token: owner.token, params }),
      await old.call(setEventGroup, { token: owner.token, params, body, method: "PUT" }),
      await old.call(adminGetEventGroup, { token: oldAdmin.token, params }),
      await old.call(adminSetEventGroup, { token: oldAdmin.token, params, body, method: "PUT" }),
    ];
    for (const res of answers) expect([res.status, res.body.error]).toEqual([503, GROUPS_UNAVAILABLE]);
    expect((await old.call(setEventGroup, { params, body, method: "PUT" })).status).toBe(401);
  });

  it("any other database error is still thrown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = old.db;
    const broken = new TestApi({
      query: async (text, values) => {
        if (text.includes("event_groups g")) throw Object.assign(new Error("boom"), { code: "57014" });
        return db.query(text, values);
      },
    });
    expect((await broken.call(getPublicEventBySlug, { params: { slug: event.slug } })).status).toBe(500);
  });
});
