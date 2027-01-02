import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { onePerGroup } from "@/lib/event-group";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { followOrganiser, listFollowingEvents } from "@/lib/server/handlers/follows";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { getTrendingEvents } from "@/lib/server/handlers/trending";
import type { PublicEvent } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";
import { SHOW_YEAR } from "../test-utils/show-year";

/** Dates of the same event (docs/architecture.md, "Dates of the same event"): `group` on the public reads. */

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
  title: "JME",
  start: { date: `${SHOW_YEAR}-03-${String(day).padStart(2, "0")}`, time: "20:00" },
  end: { date: `${SHOW_YEAR}-03-${String(day).padStart(2, "0")}`, time: "23:00" },
  ticketTypes: FREE,
  ...extra,
});
const live = (day: number, extra: Record<string, unknown> = {}) => publishedEvent(api, organiser, admin, on(day, extra));
const SYDNEY = { suburb: "Darlinghurst", state: "NSW", timeZone: "Australia/Sydney", venueName: "Oxford Art Factory" };
const PERTH = { suburb: "Claremont", state: "WA", timeZone: "Australia/Perth", venueName: "Showground" };

const page = async (event: { slug: string }) =>
  (await api.call(getPublicEventBySlug, { params: { slug: event.slug } })).body as PublicEvent;
const feed = async (query: Record<string, string> = {}) =>
  (await api.call(listPublicEvents, { query: { upcoming: "1", ...query } })).body.items as PublicEvent[];
const ended = (eventId: string, days: number) =>
  api.db.query(
    `update public.events set starts_at = now() - make_interval(days => $2::int, hours => 3), ends_at = now() - make_interval(days => $2::int) where id = $1`,
    [eventId, days],
  );

describe("what the public sees", () => {
  it("the event page gets every date, soonest first; every list gets the same id and a count", async () => {
    const [b, a, c] = [await live(12), await live(4, { title: " jme! " }), await live(20, { venueName: "The Corner", suburb: "Richmond" })];
    const shown = await page(b);
    expect(shown.group).toEqual({
      id: expect.stringMatching(/^auto-[0-9a-f]{32}$/),
      moreDates: 2,
      dates: [a, b, c].map((e) => ({
        eventId: e.eventId,
        slug: e.slug,
        title: e.title,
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
    const three = [listed, listed, listed];
    expect((await feed()).map((e) => e.group)).toEqual(three);
    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.body.upcomingEvents.map((e: PublicEvent) => e.group)).toEqual(three);

    const member = await api.signUp();
    await api.call(followOrganiser, { token: member.token, params: { organiserId: organiser.organiserId }, body: {} });
    const following = await api.call(listFollowingEvents, { token: member.token });
    expect(following.body.items.map((e: PublicEvent) => e.group)).toEqual(three);

    await api.db.query(
      `insert into private.trending_snapshot (rank, event_id, score, computed_at)
       select row_number() over (order by starts_at), id, 1, now() from public.events`,
    );
    const trending = await api.call(getTrendingEvents);
    expect(trending.body.items.map((i: { event: PublicEvent }) => i.event.group)).toEqual(three);
  });

  it("names a tour whose titles end in their own cities, and says how many cities", async () => {
    const melbourne = await live(1, { title: "Thrift Society Melbourne" });
    const perth = await live(2, { title: "Thrift Society Perth", ...PERTH });
    const group = { id: expect.any(String), moreDates: 1, title: "Thrift Society", cities: 2 };
    expect((await feed()).map((e) => [e.title, e.group])).toEqual([
      ["Thrift Society Melbourne", group],
      ["Thrift Society Perth", group],
    ]);
    expect((await page(perth)).group).toMatchObject(group);
    // A second Melbourne date: each is no longer in a city of its own.
    await live(3, { title: "Thrift Society Melbourne" });
    expect((await page(melbourne)).group).not.toHaveProperty("cities");
  });

  it("gives an event the same group on every page and under every filter, and never drops one", async () => {
    const dates = [await live(1), await live(2, SYDNEY), await live(3, { category: "theatre" })];
    const id = (await page(dates[0])).group!.id;
    const seen: PublicEvent[] = [];
    let cursor: string | undefined;
    do {
      const { body } = await api.call(listPublicEvents, { query: { upcoming: "1", limit: "1", ...(cursor ? { cursor } : {}) } });
      expect(body.items).toHaveLength(1);
      seen.push(...body.items);
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen.map((e) => e.eventId)).toEqual(dates.map((e) => e.eventId));
    expect(seen.map((e) => e.group)).toEqual(Array(3).fill({ id, moreDates: 2 }));
    // A filter that leaves one date: that one is the card, still saying it has others.
    const filtered = await feed({ category: "theatre" });
    expect(filtered.map((e) => [e.eventId, e.group])).toEqual([[dates[2].eventId, { id, moreDates: 2 }]]);
    expect(onePerGroup(seen.map(adaptPublicEvent), new Date(`${SHOW_YEAR}-01-01`)).map((e) => e.id)).toEqual([dates[0].eventId]);
  });

  it("an event with no other date keeps its payload, and two organisers' events never meet", async () => {
    const event = await live(1);
    const [before, beforeFeed] = [await page(event), await feed()];
    expect(before).not.toHaveProperty("group");
    expect(adaptPublicEvent(before)).not.toHaveProperty("group");
    const other = await approvedOrganiser(api, admin, { displayName: "Other Collective" });
    await publishedEvent(api, other, admin, on(2));
    await live(3, { title: "JME Night 2" });
    expect(await page(event)).toEqual(before);
    expect((await feed())[0]).toEqual(beforeFeed[0]);
    expect((await feed()).every((e) => !("group" in e))).toBe(true);
  });

  it("never reveals a draft, in review or rejected date, not even in the count or the name", async () => {
    const [a, b] = [await live(1), await live(2)];
    const draft = await draftEvent(api, organiser, on(3, { title: "JME Melbourne" }));
    for (const status of ["draft", "pending_review", "rejected"]) {
      await api.db.query(`update public.events set status = $2::public.event_status where id = $1`, [draft.eventId, status]);
      const shown = await page(a);
      expect(shown.group?.moreDates).toBe(1);
      expect(shown.group).not.toHaveProperty("title");
      expect(shown.group?.dates?.map((d) => d.eventId)).toEqual([a.eventId, b.eventId]);
      expect(JSON.stringify([shown, await feed()])).not.toMatch(new RegExp(`${draft.eventId}|${draft.slug}`));
    }
  });

  it("leaves out ended dates; an ended date's own page still offers the ones to come", async () => {
    const [a, b, c] = [await live(1), await live(2), await live(3)];
    await ended(a.eventId, 1);
    const shown = (await page(b)).group;
    expect(shown).toMatchObject({ moreDates: 1, dates: [{ eventId: b.eventId }, { eventId: c.eventId }] });
    expect((await feed())[0].group?.id).toBe(shown!.id);
    for (const days of [1, 40]) {
      await ended(a.eventId, days);
      expect((await page(a)).group, String(days)).toMatchObject({
        moreDates: 2,
        dates: [{ eventId: a.eventId }, { eventId: b.eventId }, { eventId: c.eventId }],
      });
    }
    await ended(c.eventId, 1);
    expect(await page(b)).not.toHaveProperty("group");
  });

  it("an upcoming date whose only other date just ended shares its card, without counting it", async () => {
    const [past, next] = [await live(1), await live(2)];
    await ended(past.eventId, 1);
    const recent = await feed({ recent: "1" });
    const id = recent[0].group?.id;
    expect(recent.map((e) => [e.eventId, e.group])).toEqual([
      [next.eventId, { id: expect.any(String), moreDates: 0 }],
      [past.eventId, { id, moreDates: 1 }],
    ]);
    expect(await page(next)).not.toHaveProperty("group");
    // Past events on the profile are a record of that night.
    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.body.recentEvents[0]).not.toHaveProperty("group");
    // Both just ended: still one card, with no date to offer.
    await ended(next.eventId, 2);
    const over = await feed({ recent: "1" });
    expect(over.map((e) => e.group)).toEqual([{ id, moreDates: 0 }, { id, moreDates: 0 }]);
    expect(onePerGroup(over.map(adaptPublicEvent), new Date()).map((e) => e.id)).toEqual([past.eventId]);
    expect(await page(next)).not.toHaveProperty("group");
    // One that ended before the recent window says nothing.
    await ended(past.eventId, 15);
    expect((await feed({ recent: "1" }))[0]).not.toHaveProperty("group");
  });

  it("leaves the last date of a tour its own name, city and all", async () => {
    const melbourne = await live(1, { title: "Fest Melbourne" });
    const perth = await live(2, { title: "Fest Perth", ...PERTH });
    await ended(melbourne.eventId, 1);
    const recent = await feed({ recent: "1" });
    expect(recent.map((e) => [e.eventId, e.group])).toEqual([
      [perth.eventId, { id: expect.any(String), moreDates: 0 }],
      [melbourne.eventId, { id: expect.any(String), moreDates: 1, title: "Fest" }],
    ]);
  });

  it("says which dates are sold out by the event page's own rule, external dates included", async () => {
    const two = [...FREE, { ...FREE[0], id: "late", name: "Late" }];
    const [a, gone, half] = [await live(1), await live(2), await live(3, { ticketTypes: two })];
    const external = await live(4, { ticketingMode: "external", externalTicketUrl: "https://humanitix.com/e/x", ticketTypes: [] });
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1`, [gone.eventId]);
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
});
