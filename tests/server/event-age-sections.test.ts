import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AGE_RESTRICTION_TIGHTENED,
  AGE_RESTRICTIONS,
  ageRestrictionLabel,
  ageRestrictionRank,
  ageRestrictionTightens,
} from "@/lib/age-restriction";
import {
  EVENT_LINKS_TOO_MANY,
  EVENT_SECTIONS_TOO_MANY,
  LINEUP_TOO_MANY,
  PLAYLIST_HOST_REFUSED,
  TICKETING_LINK_REFUSED,
  eventSectionsTooManyOfType,
  playlistProviderName,
  validateEventSections,
} from "@/lib/event-sections";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { ageTagLabel } from "@/lib/age-tag";
import { adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { adminCreateEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { createEventDraft, getMyEvent, listMyEvents, updateEventDraft } from "@/lib/server/handlers/events";
import { publishEvent } from "@/lib/server/handlers/event-publish";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { AGE_RESTRICTION_INVALID } from "@/lib/server/event-input";
import type { AdminEventRecord, EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Age restriction and sections: docs/architecture.md, "Age restriction and
 * sections"; supabase/migrations/20261219000100_event_age_sections.sql;
 * lib/age-restriction.ts, lib/event-sections.ts, lib/server/event-input.ts
 * parseAgeRestriction / parseEventSections.
 */

const SECTIONS = [
  { type: "lineup", items: [{ name: "Mia Rose", detail: "Headliner" }, { name: "DJ Static" }] },
  { type: "links", items: [{ label: "Venue info", url: "https://thetote.com.au/info" }] },
  { type: "playlist", url: "https://open.spotify.com/playlist/37i9dQZF1DX" },
  { type: "custom", title: "Getting here", body: "Tram 86 to Johnston St.\n\nBikes out the back." },
];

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

const create = (body: Record<string, unknown>, token = organiser.token) =>
  api.call(createEventDraft, { token, body: eventInput({ title: `Event ${crypto.randomUUID().slice(0, 6)}`, ...body }) });
const patch = (eventId: string, body: Record<string, unknown>) =>
  api.call(updateEventDraft, { token: organiser.token, params: { eventId }, body: eventInput(body), method: "PATCH" });

async function stored(eventId: string): Promise<{ age: string | null; sections: unknown }> {
  const [r] = await api.db.query<{ age: string | null; sections: unknown }>(
    `select age_restriction as age, sections from public.events where id = $1`,
    [eventId],
  );
  return r;
}

/** The field errors of a create with these fields. */
async function refused(body: Record<string, unknown>): Promise<Record<string, string>> {
  const res = await create(body);
  expect(res.status, JSON.stringify(body)).toBe(400);
  return res.body.fieldErrors;
}

/** The sections a create stores and returns (undefined: none). */
async function acceptedSections(sections: unknown, extra: Record<string, unknown> = {}): Promise<unknown> {
  const res = await create({ sections, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect((await stored(res.body.eventId)).sections).toEqual(res.body.sections ?? null);
  return res.body.sections;
}

describe("the shared rules", () => {
  it("ranks and labels the codes, as the database ranks them", async () => {
    for (const code of [null, ...AGE_RESTRICTIONS]) {
      const [row] = await api.db.query<{ rank: number }>(`select private.age_restriction_rank($1) as rank`, [code]);
      expect(row.rank, String(code)).toBe(ageRestrictionRank(code));
    }
    expect(AGE_RESTRICTIONS.map(ageRestrictionLabel)).toEqual(["All ages", "15+", "16+", "18+"]);
    // The event page's age tag reads every label.
    expect(AGE_RESTRICTIONS.map((c) => ageTagLabel(ageRestrictionLabel(c)))).toEqual(["All ages", "15+", "16+", "18+"]);
    expect(ageRestrictionTightens(null, "18_plus")).toBe(true);
    expect(ageRestrictionTightens("all_ages", "15_plus")).toBe(true);
    expect(ageRestrictionTightens("18_plus", "16_plus")).toBe(false);
    expect(ageRestrictionTightens("18_plus", null)).toBe(false);
    expect(ageRestrictionTightens(null, "all_ages")).toBe(false);
  });

  it("the playlist's sites agree with private.event_playlist_url_ok", async () => {
    const urls = [
      "https://open.spotify.com/playlist/x",
      "https://music.apple.com/au/playlist/x",
      "https://soundcloud.com/a/sets/b",
      "https://on.soundcloud.com/abc",
      "https://www.youtube.com/playlist?list=x",
      "https://music.youtube.com/playlist?list=x",
      "https://youtu.be/abc",
      "https://apple.com/music",
      "https://spotify.link/abc",
      "https://notspotify.com/x",
      "https://example.org/spotify.com",
    ];
    for (const url of urls) {
      const [row] = await api.db.query<{ ok: boolean }>(`select private.event_playlist_url_ok($1) as ok`, [url]);
      expect(row.ok, url).toBe(playlistProviderName(url) !== null);
    }
  });

  it("drops blank rows and empty sections, refuses half-filled rows, without throwing", () => {
    expect(
      validateEventSections([
        { type: "links", items: [{ label: " ", url: "" }] },
        { type: "lineup", items: [{ name: "", detail: null }] },
        { type: "playlist", url: "  " },
        { type: "custom", title: "", body: "\n \n" },
      ]),
    ).toEqual({ sections: null, errors: {} });
    expect(validateEventSections([{ type: "links", items: [{ label: "Info", url: "" }, { label: "", url: "https://a.com.au" }] }]).errors).toEqual({
      "sections[0].items[0].url": "Link 1 needs a web address.",
      "sections[0].items[1].label": "Link 2 needs a label.",
    });
    expect(validateEventSections([{ type: "lineup", items: [{ name: "", detail: "Support" }] }]).errors).toEqual({
      "sections[0].items[0].name": "Lineup name 1 is missing.",
    });
    expect(validateEventSections([{ type: "custom", title: "Hi", body: "" }]).errors).toEqual({
      "sections[0].body": "Write something in this section.",
    });
  });
});

describe("the organiser's create and edit", () => {
  it("stores both, returns them on the organiser's record and the public event page, and the feed has no sections", async () => {
    const event = await publishedEvent(api, organiser, admin, { ageRestriction: "18_plus", sections: SECTIONS });
    expect(event).toMatchObject({ ageRestriction: "18_plus" });
    const mine = await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } });
    expect(mine.body).toMatchObject({ ageRestriction: "18_plus", sections: SECTIONS });
    expect(await stored(event.eventId)).toEqual({ age: "18_plus", sections: SECTIONS });

    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.body).toMatchObject({ ageRestriction: "18_plus", sections: SECTIONS });
    expect(adaptPublicEvent(page.body)).toMatchObject({ ageRestriction: "18+", sections: SECTIONS });

    const feed = await api.call(listPublicEvents, {});
    const item = feed.body.items.find((e: { eventId: string }) => e.eventId === event.eventId);
    expect(item.ageRestriction).toBe("18_plus");
    expect(item).not.toHaveProperty("sections");
    const list = await api.call(listMyEvents, { token: organiser.token });
    expect(list.body.items[0]).not.toHaveProperty("sections");

    // No age limit chosen (publishing needs one; a draft doesn't).
    const none = await draftEvent(api, organiser, { title: "Plain", ageRestriction: null });
    expect(none).not.toHaveProperty("ageRestriction");
    expect(none).not.toHaveProperty("sections");
    expect(await stored(none.eventId)).toEqual({ age: null, sections: null });
  });

  it("refuses an age restriction that isn't one of the list", async () => {
    for (const bad of ["18+", "21_plus", 18, true, ["18_plus"]]) {
      expect(await refused({ ageRestriction: bad }), JSON.stringify(bad)).toEqual({ ageRestriction: AGE_RESTRICTION_INVALID });
    }
  });

  it("keeps both when not sent, clears them with null ([] too for sections)", async () => {
    const event = await draftEvent(api, organiser, { ageRestriction: "16_plus", sections: SECTIONS });
    const kept = await patch(event.eventId, { title: "Renamed" });
    expect(kept.status).toBe(200);
    expect(await stored(event.eventId)).toEqual({ age: "16_plus", sections: SECTIONS });
    const cleared = await patch(event.eventId, { ageRestriction: null, sections: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body).not.toHaveProperty("ageRestriction");
    expect(cleared.body).not.toHaveProperty("sections");
    expect(await stored(event.eventId)).toEqual({ age: null, sections: null });
  });

  it("once the event has payable orders, the age restriction can only be relaxed (409, nothing written)", async () => {
    const event = await draftEvent(api, organiser, { ageRestriction: "16_plus" });
    // No orders: anything goes.
    expect((await patch(event.eventId, { ageRestriction: "18_plus" })).status).toBe(200);
    expect((await patch(event.eventId, { ageRestriction: "16_plus" })).status).toBe(200);

    await insertOrder(api, event, "fan@example.com", "paid");
    for (const tighter of ["18_plus"]) {
      const res = await patch(event.eventId, { ageRestriction: tighter, title: "Not saved" });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("age_restriction_tightened");
      expect(res.body.fieldErrors).toEqual({ ageRestriction: AGE_RESTRICTION_TIGHTENED });
      expect(await stored(event.eventId)).toMatchObject({ age: "16_plus" });
    }
    for (const looser of ["15_plus", "all_ages", null]) {
      const res = await patch(event.eventId, { ageRestriction: looser });
      expect(res.status, String(looser)).toBe(200);
    }
    // From none, any restriction is stricter.
    expect((await patch(event.eventId, { ageRestriction: "15_plus" })).body.code).toBe("age_restriction_tightened");
    expect((await patch(event.eventId, { ageRestriction: "all_ages" })).status).toBe(200);
  });

  it("an unpublished event with a paid order refuses a stricter age restriction too", async () => {
    const live = await publishedEvent(api, organiser, admin, { ageRestriction: "all_ages" });
    await insertOrder(api, live, "fan@example.com", "paid");
    await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: live.eventId }, body: { reason: "Fixing details." }, method: "POST" });
    const res = await patch(live.eventId, { ageRestriction: "18_plus" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("age_restriction_tightened");
  });
});

describe("the sections' rules", () => {
  it("cleans texts (one line; the custom body keeps paragraphs) and drops blank rows and empty sections", async () => {
    expect(
      await acceptedSections([
        { type: "lineup", items: [{ name: "  Mia   Rose ", detail: "" }, { name: "", detail: "" }, { name: "Café", detail: " Support " }] },
        { type: "custom", title: " Getting\there ", body: "  Tram 86.  \r\n\r\n\r\n\r\n Bikes   out back. \n" },
        { type: "links", items: [{ label: "", url: "" }] },
      ]),
    ).toEqual([
      { type: "lineup", items: [{ name: "Mia Rose" }, { name: "Café", detail: "Support" }] },
      { type: "custom", title: "Getting here", body: "Tram 86.\n\nBikes out back." },
    ]);
    for (const none of [null, [], [{ type: "playlist", url: "" }]]) {
      expect(await acceptedSections(none), JSON.stringify(none)).toBeUndefined();
    }
    expect(await acceptedSections([{ type: "custom", title: "<b>Hi</b>", body: "<script>x</script>" }])).toEqual([
      { type: "custom", title: "<b>Hi</b>", body: "<script>x</script>" },
    ]);
  });

  it("stores links as the URL parser writes them, and refuses bad ones", async () => {
    expect(await acceptedSections([{ type: "links", items: [{ label: "Info", url: "https://TheTote.com.au/Info" }] }])).toEqual([
      { type: "links", items: [{ label: "Info", url: "https://thetote.com.au/Info" }] },
    ]);
    const bad = (url: string) => refused({ sections: [{ type: "links", items: [{ label: "Info", url }] }] });
    expect((await bad("http://a.com.au"))["sections[0].items[0].url"]).toMatch(/https/);
    expect((await bad("https://bit.ly/abc"))["sections[0].items[0].url"]).toMatch(/shorteners/);
    expect((await bad("https://localhost/x"))["sections[0].items[0].url"]).toBe("Enter a public ticket page.");
    expect((await bad("javascript:alert(1)"))["sections[0].items[0].url"]).toMatch(/full address/);
  });

  it("refuses ticketing-site links on a Sheltüh-ticketed event, not on an external one", async () => {
    const sections = [{ type: "links", items: [{ label: "Tickets", url: "https://www.eventbrite.com.au/e/123" }] }];
    expect(await refused({ sections })).toEqual({ "sections[0].items[0].url": TICKETING_LINK_REFUSED });
    const external = await acceptedSections(sections, {
      ticketingMode: "external",
      externalTicketUrl: "https://humanitix.com/e/x",
      ticketTypes: [],
    });
    expect(external).toEqual(sections);
  });

  it("takes a playlist only from Spotify, Apple Music, SoundCloud or YouTube", async () => {
    expect(await acceptedSections([{ type: "playlist", url: "https://youtu.be/abc" }])).toEqual([{ type: "playlist", url: "https://youtu.be/abc" }]);
    expect(await refused({ sections: [{ type: "playlist", url: "https://bandcamp.com/x" }] })).toEqual({
      "sections[0].url": PLAYLIST_HOST_REFUSED,
    });
  });

  it("refuses emails anywhere, web addresses in the short texts (not in a body), hidden characters and long texts", async () => {
    expect(await refused({ sections: [{ type: "lineup", items: [{ name: "Mia door@venue" }] }] })).toEqual({
      "sections[0].items[0].name": "Lineup name 1 can't include email addresses.",
    });
    expect(await refused({ sections: [{ type: "lineup", items: [{ name: "Mia", detail: "miarose.com.au" }] }] })).toEqual({
      "sections[0].items[0].detail": "Lineup detail 1 can't include links or web addresses.",
    });
    expect(await refused({ sections: [{ type: "custom", title: "Hi", body: "Write to door@venue.com.au" }] })).toEqual({
      "sections[0].body": "The section's text can't include email addresses.",
    });
    expect(await acceptedSections([{ type: "custom", title: "Hi", body: "More at thetote.com.au" }])).toEqual([
      { type: "custom", title: "Hi", body: "More at thetote.com.au" },
    ]);
    expect(await refused({ sections: [{ type: "custom", title: "Be\u200Bhere", body: "x" }] })).toEqual({
      "sections[0].title": "The section's title can't contain control, invisible or text-direction characters.",
    });
    expect(await refused({ sections: [{ type: "custom", title: "Hi", body: "a\u2028b" }] })).toEqual({
      "sections[0].body": "The section's text can't contain control, invisible or text-direction characters.",
    });
    expect(await refused({ sections: [{ type: "links", items: [{ label: "a".repeat(41), url: "https://a.com.au" }] }] })).toEqual({
      "sections[0].items[0].label": "Link 1's label must be 40 characters or fewer.",
    });
    expect(await acceptedSections([{ type: "custom", title: "t".repeat(40), body: "b".repeat(2000) }])).toEqual([
      { type: "custom", title: "t".repeat(40), body: "b".repeat(2000) },
    ]);
    expect(await refused({ sections: [{ type: "custom", title: "Hi", body: "b".repeat(2001) }] })).toEqual({
      "sections[0].body": "The section's text must be 2000 characters or fewer.",
    });
  });

  it("holds the counts: 5 links, 30 names, one of each section and three of your own, six in all", async () => {
    const link = (i: number) => ({ label: `Link ${i}`, url: `https://a${i}.com.au/` });
    expect(await refused({ sections: [{ type: "links", items: [1, 2, 3, 4, 5, 6].map(link) }] })).toEqual({ "sections[0]": EVENT_LINKS_TOO_MANY });
    expect(await refused({ sections: [{ type: "lineup", items: Array.from({ length: 31 }, (_, i) => ({ name: `N${i}` })) }] })).toEqual({
      "sections[0]": LINEUP_TOO_MANY,
    });
    const playlist = { type: "playlist", url: "https://youtu.be/a" };
    expect(await refused({ sections: [playlist, playlist] })).toEqual({ sections: eventSectionsTooManyOfType("playlist") });
    const custom = { type: "custom", title: "T", body: "B" };
    expect(await refused({ sections: [custom, custom, custom, custom] })).toEqual({ sections: eventSectionsTooManyOfType("custom") });
    expect(await refused({ sections: Array(25).fill(custom) })).toEqual({ sections: EVENT_SECTIONS_TOO_MANY });
    const six = [
      { type: "links", items: [link(1)] },
      { type: "lineup", items: [{ name: "Mia" }] },
      playlist,
      custom,
      custom,
      custom,
    ];
    expect(await acceptedSections(six)).toEqual(six);
  });

  it("refuses anything that isn't a section", async () => {
    expect(await refused({ sections: "lineup" })).toEqual({ sections: "Send the sections as a list, or null." });
    for (const bad of [{ type: "poll" }, { type: "links" }, { type: "links", items: [{ label: 3, url: "x" }] }, "custom", null]) {
      expect(Object.keys(await refused({ sections: [bad] })), JSON.stringify(bad)).toEqual(["sections[0]"]);
    }
  });
});

describe("the database's own check", () => {
  async function write(sections: unknown): Promise<boolean> {
    const event = await draftEvent(api, organiser, { title: `Raw ${crypto.randomUUID().slice(0, 6)}` });
    try {
      await api.db.query(`update public.events set sections = $2::text::jsonb where id = $1`, [event.eventId, JSON.stringify(sections)]);
      return true;
    } catch (err) {
      expect(String((err as { constraint?: string }).constraint ?? err)).toMatch(/events_sections_check/);
      return false;
    }
  }

  it("takes what the API stores and refuses anything else, whatever is written", async () => {
    expect(await write(SECTIONS)).toBe(true);
    for (const bad of [
      [],
      {},
      [{ type: "links", items: [] }],
      [{ type: "links", items: [{ label: "x", url: "http://a.com" }] }],
      [{ type: "links", items: [{ label: "x", url: "https://bit.ly/a" }] }],
      [{ type: "links", items: [{ label: " x", url: "https://a.com" }] }],
      [{ type: "links", items: [{ label: "x", url: "https://a.com", extra: 1 }] }],
      [{ type: "lineup", items: [{ name: "a", detail: 3 }] }],
      [{ type: "lineup", items: [{ name: "a".repeat(61) }] }],
      [{ type: "playlist", url: "https://bandcamp.com/x" }],
      [{ type: "custom", title: "t", body: "a\n\n\nb" }],
      [{ type: "custom", title: "t", body: "\na" }],
      [{ type: "custom", title: "t", body: "a\tb" }],
      [{ type: "custom", title: "t", body: "b".repeat(2001) }],
      [{ type: "playlist", url: "https://youtu.be/a" }, { type: "playlist", url: "https://youtu.be/b" }],
      Array(4).fill({ type: "custom", title: "t", body: "b" }),
      [{ type: "poll" }],
      ["custom"],
    ]) {
      expect(await write(bad), JSON.stringify(bad)).toBe(false);
    }
    const [row] = await api.db.query<{ ok: boolean }>(
      `select private.event_sections_ok('[{"type": "custom", "title": "t", "body": "a\\n\\nb"}]'::jsonb) as ok`,
    );
    expect(row.ok).toBe(true);
  });

  it("refuses an age restriction that isn't one of the list", async () => {
    const event = await draftEvent(api, organiser);
    await expect(api.db.query(`update public.events set age_restriction = '21_plus' where id = $1`, [event.eventId])).rejects.toThrow(
      /events_age_restriction_check/,
    );
  });
});

describe("an admin's create and edit", () => {
  const editBody = (event: AdminEventRecord | EventRecord, overrides: Record<string, unknown> = {}) => ({
    ...eventInput(),
    ticketTypes: event.ticketTypes,
    ticketingMode: event.ticketingMode,
    expectedUpdatedAt: event.updatedAt,
    ...overrides,
  });
  const adminEdit = (eventId: string, body: unknown) =>
    api.call(adminUpdateEvent, { token: admin.token, params: { eventId }, body, method: "PATCH" });

  it("creates with both, edits them (logged old and new), keeps them unsent, and refuses a stricter age once there are orders", async () => {
    const created = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput({ ageRestriction: "16_plus", sections: SECTIONS }), organiserId: organiser.organiserId },
    });
    expect(created.status).toBe(201);
    const event = created.body as AdminEventRecord;
    expect(event).toMatchObject({ ageRestriction: "16_plus", sections: SECTIONS });

    const newSections = [SECTIONS[0]];
    const edited = await adminEdit(event.eventId, editBody(event, { ageRestriction: "18_plus", sections: newSections }));
    expect(edited.status).toBe(200);
    const entry = edited.body.moderationLog.at(-1);
    expect(entry.action).toBe("edited");
    expect(entry.changes).toEqual({
      ageRestriction: { old: "16_plus", new: "18_plus" },
      sections: { old: SECTIONS, new: newSections },
    });

    const logLength = edited.body.moderationLog.length;
    const unchanged = await adminEdit(event.eventId, editBody(edited.body));
    expect(unchanged.status).toBe(200);
    expect(unchanged.body.moderationLog).toHaveLength(logLength);
    expect(unchanged.body).toMatchObject({ ageRestriction: "18_plus", sections: newSections });

    await insertOrder(api, unchanged.body, "fan@example.com", "paid");
    const stricter = await adminEdit(event.eventId, editBody(unchanged.body, { ageRestriction: null, title: "x" }));
    expect(stricter.status).toBe(200);
    const tightened = await adminEdit(event.eventId, editBody(stricter.body, { ageRestriction: "15_plus" }));
    expect(tightened.status).toBe(409);
    expect(tightened.body.code).toBe("age_restriction_tightened");
    expect(await stored(event.eventId)).toMatchObject({ age: null });
  });
});

describe("sections kept by an edit that makes the event Sheltüh-ticketed", () => {
  const VENUE_LINK = { label: "Venue info", url: "https://thetote.com.au/info" };
  const PLAYLIST = { type: "playlist", url: "https://open.spotify.com/playlist/37i9dQZF1DX" };
  const TICKET_SITE_SECTIONS = [
    { type: "links", items: [VENUE_LINK, { label: "Tickets", url: "https://www.eventbrite.com.au/e/123" }] },
    PLAYLIST,
  ];
  const REFUSED = { "sections[0].items[1].url": TICKETING_LINK_REFUSED };

  /** An external draft whose sections link to a ticketing site (allowed while it's external). */
  async function externalDraft(): Promise<EventRecord> {
    const res = await create({ ticketingMode: "external", externalTicketUrl: "https://humanitix.com/e/x", ticketTypes: [], sections: TICKET_SITE_SECTIONS });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as EventRecord;
  }

  async function mode(eventId: string): Promise<string> {
    const [r] = await api.db.query<{ mode: string }>(`select ticketing_mode as mode from public.events where id = $1`, [eventId]);
    return r.mode;
  }

  it("the organiser's switch to Sheltüh without sending sections is a 400 naming the link, nothing written", async () => {
    const event = await externalDraft();
    const res = await patch(event.eventId, { ticketingMode: "sheltuh" });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual(REFUSED);
    expect(await mode(event.eventId)).toBe("external");
    expect((await stored(event.eventId)).sections).toEqual(TICKET_SITE_SECTIONS);

    // Still external, the kept sections are fine; switching while sending sections is checked as ever.
    expect((await patch(event.eventId, { ticketingMode: "external", externalTicketUrl: "https://humanitix.com/e/x", ticketTypes: [], title: "Kept" })).status).toBe(200);
    const sent = await patch(event.eventId, { ticketingMode: "sheltuh", sections: TICKET_SITE_SECTIONS });
    expect(sent.status).toBe(400);
    expect(sent.body.fieldErrors).toEqual(REFUSED);

    // Without the ticketing link: switched, the rest of the sections kept.
    const fixed = [{ type: "links", items: [VENUE_LINK] }, PLAYLIST];
    const switched = await patch(event.eventId, { ticketingMode: "sheltuh", sections: fixed });
    expect(switched.status, JSON.stringify(switched.body)).toBe(200);
    expect(switched.body).toMatchObject({ ticketingMode: "sheltuh", sections: fixed });
    // Now Sheltüh-ticketed with clean sections, an edit without them is fine.
    expect((await patch(event.eventId, { title: "Renamed" })).status).toBe(200);
  });

  it("an organiser's edit without sections of a Sheltüh-ticketed event that somehow has such a link is refused too", async () => {
    const event = await draftEvent(api, organiser, { sections: SECTIONS });
    await api.db.query(`update public.events set sections = $2::text::jsonb where id = $1`, [event.eventId, JSON.stringify(TICKET_SITE_SECTIONS)]);
    const res = await patch(event.eventId, { title: "Renamed" });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual(REFUSED);
    // Clearing them is how it's fixed.
    expect((await patch(event.eventId, { title: "Renamed", sections: null })).status).toBe(200);
  });

  it("the admin's switch to Sheltüh without sending sections is a 400 naming the link, nothing written", async () => {
    const event = await externalDraft();
    const body = {
      ...eventInput(),
      ticketingMode: "sheltuh",
      expectedUpdatedAt: event.updatedAt,
    };
    const res = await api.call(adminUpdateEvent, { token: admin.token, params: { eventId: event.eventId }, body, method: "PATCH" });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual(REFUSED);
    expect(await mode(event.eventId)).toBe("external");

    const cleared = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      body: { ...body, sections: null },
      method: "PATCH",
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.ticketingMode).toBe("sheltuh");
    expect(cleared.body).not.toHaveProperty("sections");
  });

  it("publishing a Sheltüh-ticketed draft whose sections link to a ticketing site is a 409 naming it, nothing published", async () => {
    const event = await draftEvent(api, organiser, { ticketTypes: [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }] });
    await api.db.query(`update public.events set sections = $2::text::jsonb where id = $1`, [event.eventId, JSON.stringify(TICKET_SITE_SECTIONS)]);
    const res = await api.call(publishEvent, { token: organiser.token, params: { eventId: event.eventId }, method: "POST" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(TICKETING_LINK_REFUSED);
    expect(res.body.fieldErrors).toEqual(REFUSED);
    const [r] = await api.db.query<{ status: string }>(`select status::text as status from public.events where id = $1`, [event.eventId]);
    expect(r.status).toBe("draft");

    // Without the link, it publishes.
    await api.db.query(`update public.events set sections = null where id = $1`, [event.eventId]);
    const ok = await api.call(publishEvent, { token: organiser.token, params: { eventId: event.eventId }, method: "POST" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});
