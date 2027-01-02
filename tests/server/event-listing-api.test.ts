import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POSTCODE_INVALID } from "@/lib/listing-fields";
import { adminCreateEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { createEventDraft, getMyEvent, slugCandidates, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { LIVE_EDIT_LOCKED } from "@/lib/server/event-input";
import type { AdminEventRecord, EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, LISTING_COMPLETE, publishedEvent, signUpAdmin, suburbPin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";
import { SHOW_YEAR } from "../test-utils/show-year";

/**
 * The event listing fields through the API (docs/architecture.md, "Event
 * listing fields"): summary, accessDetails and postcode on create, edit, the
 * admin's edit and the live edit (lib/server/event-input.ts,
 * lib/listing-fields.ts); city, summary, accessDetails and postcode on the
 * records and the public shape (lib/server/records.ts LISTING_COLUMN); the
 * feed's `city` filter; readable slugs (slugCandidates). The database side is
 * tests/server/event-listing-fields.test.ts; without the migration,
 * event-listing-fields-before-migration.test.ts.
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

const LISTING = { summary: "Four bands, one warehouse.", accessDetails: "Step-free entry.\nAccessible toilet.", postcode: "3066" };

/** A Sydney event (Newtown NSW, the organiser's pin at its centre). */
const SYDNEY = { suburb: "Newtown", state: "NSW", timeZone: "Australia/Sydney", location: suburbPin("Newtown", "NSW") };

const create = (body: Record<string, unknown>, token = organiser.token) =>
  api.call(createEventDraft, { token, body: { ...eventInput(), location: suburbPin("Collingwood"), ...body } });

const edit = (eventId: string, body: Record<string, unknown>, token = organiser.token) =>
  api.call(updateEventDraft, { token, params: { eventId }, body: { ...eventInput(), ...body }, method: "PATCH" });

const live = (eventId: string, body: Record<string, unknown>, token = organiser.token) =>
  api.call(updateLiveEvent, { token, params: { eventId }, body, method: "PATCH" });

async function mine(eventId: string): Promise<EventRecord> {
  const res = await api.call(getMyEvent, { token: organiser.token, params: { eventId } });
  expect(res.status).toBe(200);
  return res.body as EventRecord;
}

const pick = (event: object) =>
  Object.fromEntries(["city", "summary", "accessDetails", "postcode"].filter((k) => k in event).map((k) => [k, (event as Record<string, unknown>)[k]]));

describe("saving the listing fields", () => {
  it("create stores them cleaned and the record carries them with the city its pin is in", async () => {
    const res = await create({
      summary: "  Four bands,\n  one   warehouse.  ",
      accessDetails: "  Step-free entry.  \r\n\r\n\r\n Accessible toilet. ",
      postcode: " 3066 ",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(pick(res.body)).toEqual({
      city: "melbourne",
      summary: "Four bands, one warehouse.",
      accessDetails: "Step-free entry.\n\nAccessible toilet.",
      postcode: "3066",
    });
  });

  it("an event without them, or without a pin, has none of them (its payload as before)", async () => {
    const res = await create({ location: null });
    expect(res.status).toBe(201);
    expect(pick(res.body)).toEqual({});
  });

  it("refuses what doesn't fit, every field at once, and saves nothing", async () => {
    const res = await create({
      title: "Refused",
      summary: "x".repeat(101),
      accessDetails: "Ramp at the side: see https://venue.example/access",
      postcode: "306",
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({
      summary: "The summary must be 100 characters or fewer.",
      accessDetails: "The access details can't include links or web addresses.",
      postcode: POSTCODE_INVALID,
    });
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from public.events where title = 'Refused'`);
    expect(n).toBe(0);
  });

  it.each([
    ["summary", "Tickets at venue.example", "The summary can't include links or web addresses."],
    ["summary", "Ask hello@venue", "The summary can't include email addresses."],
    ["summary", 42, "Send the summary as text, or null."],
    ["summary", "Zero\u200Bwidth", "The summary can't contain control, invisible or text-direction characters."],
    ["accessDetails", "Ask hello [at] venue", "The access details can't include email addresses."],
    ["accessDetails", "y".repeat(301), "The access details must be 300 characters or fewer."],
    ["accessDetails", ["Ramp"], "Send the access details as text, or null."],
    ["postcode", 3066, POSTCODE_INVALID],
    ["postcode", "30660", POSTCODE_INVALID],
    ["postcode", "３０６６", POSTCODE_INVALID],
    ["postcode", "30 66", POSTCODE_INVALID],
  ])("refuses %s %j", async (field, value, message) => {
    const res = await create({ [field]: value });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ [field]: message });
  });

  it("a summary of exactly 100 characters and access details of 300 are fine; text-direction controls are removed", async () => {
    const res = await create({ summary: `\u202E${"s".repeat(100)}`, accessDetails: "a".repeat(300) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.summary).toBe("s".repeat(100));
    expect(res.body.accessDetails).toBe("a".repeat(300));
  });

  it("the organiser's edit keeps them when not sent, clears them with null or blank, and changes them when sent", async () => {
    const created = (await create(LISTING)).body as EventRecord;
    const kept = await edit(created.eventId, { title: "Kept" });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(pick(kept.body)).toEqual({ city: "melbourne", ...LISTING });

    const changed = await edit(created.eventId, { summary: "A new line.", accessDetails: "   ", postcode: null });
    expect(changed.status).toBe(200);
    expect(pick(changed.body)).toEqual({ city: "melbourne", summary: "A new line." });

    const cleared = await edit(created.eventId, { summary: "" });
    expect(pick(cleared.body)).toEqual({ city: "melbourne" });
  });

  it("the edit is the owner's only: another organiser gets a 404 and nothing changes; signed out is a 401", async () => {
    const created = (await create(LISTING)).body as EventRecord;
    const other = await approvedOrganiser(api, admin);
    expect((await edit(created.eventId, { summary: "Not theirs." }, other.token)).status).toBe(404);
    const anonymous = await api.call(updateEventDraft, {
      params: { eventId: created.eventId },
      body: { ...eventInput(), summary: "Nobody." },
      method: "PATCH",
    });
    expect(anonymous.status).toBe(401);
    expect((await mine(created.eventId)).summary).toBe(LISTING.summary);
  });

  it("an admin's create and edit save them, and the edit logs old and new values", async () => {
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput(), organiserId: organiser.organiserId, location: suburbPin("Collingwood"), ...LISTING },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const event = res.body as AdminEventRecord;
    expect(pick(event)).toEqual({ city: "melbourne", ...LISTING });

    const edited = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      body: {
        ...eventInput(),
        ticketTypes: event.ticketTypes,
        ticketingMode: event.ticketingMode,
        expectedUpdatedAt: event.updatedAt,
        summary: "Edited by Sheltüh.",
        postcode: "3000",
      },
      method: "PATCH",
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const after = edited.body as AdminEventRecord;
    expect(pick(after)).toEqual({ city: "melbourne", ...LISTING, summary: "Edited by Sheltüh.", postcode: "3000" });
    expect(after.moderationLog.at(-1)?.changes).toEqual({
      summary: { old: LISTING.summary, new: "Edited by Sheltüh." },
      postcode: { old: "3066", new: "3000" },
    });
  });

  it("refuses an invalid field in an admin's edit too", async () => {
    const event = (await api.call(adminCreateEvent, { token: admin.token, body: { ...eventInput(), organiserId: organiser.organiserId } }))
      .body as AdminEventRecord;
    const res = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      body: { ...eventInput(), ticketTypes: event.ticketTypes, ticketingMode: "sheltuh", expectedUpdatedAt: event.updatedAt, postcode: "ABCD" },
      method: "PATCH",
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ postcode: POSTCODE_INVALID });
  });
});

describe("the live edit", () => {
  it("changes the summary and access details, logged, but never the postcode", async () => {
    const event = await publishedEvent(api, organiser, admin, LISTING);
    const before = await mine(event.eventId);
    const res = await live(event.eventId, { expectedUpdatedAt: before.updatedAt, summary: "Doors at eight.", accessDetails: null });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(pick(res.body)).toEqual({ city: "melbourne", summary: "Doors at eight.", postcode: "3066" });
    expect((res.body as EventRecord).moderationLog.at(-1)).toMatchObject({
      action: "edited",
      changes: {
        summary: { old: LISTING.summary, new: "Doors at eight." },
        accessDetails: { old: LISTING.accessDetails, new: null },
      },
    });

    const postcode = await live(event.eventId, { expectedUpdatedAt: res.body.updatedAt, postcode: "3000" });
    expect(postcode.status).toBe(400);
    expect(postcode.body.fieldErrors).toEqual({ postcode: LIVE_EDIT_LOCKED });

    const invalid = await live(event.eventId, { expectedUpdatedAt: res.body.updatedAt, summary: "y".repeat(101) });
    expect(invalid.status).toBe(400);
    expect(Object.keys(invalid.body.fieldErrors)).toEqual(["summary"]);
  });

  it("another organiser's event is a 404", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const other = await approvedOrganiser(api, admin);
    const res = await live(event.eventId, { expectedUpdatedAt: event.updatedAt, summary: "Not theirs." }, other.token);
    expect(res.status).toBe(404);
    // As it was published (the fixture's, which publishing needs).
    expect((await mine(event.eventId)).summary).toBe(LISTING_COMPLETE.summary);
  });
});

describe("the public event", () => {
  it("the event page and the feed carry the city, summary, access details and postcode; a draft's stay private", async () => {
    const event = await publishedEvent(api, organiser, admin, LISTING);
    const page = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(page.status).toBe(200);
    expect(pick(page.body)).toEqual({ city: "melbourne", ...LISTING });

    const feed = await api.call(listPublicEvents, { query: { upcoming: "1" } });
    expect(feed.body.items.map(pick)).toEqual([{ city: "melbourne", ...LISTING }]);

    const draft = await draftEvent(api, organiser, { title: "Draft", ...LISTING });
    expect((await api.call(getPublicEventBySlug, { params: { slug: draft.slug } })).status).toBe(404);
  });
});

describe("GET /api/events?city=", () => {
  /** Two Melbourne events, one in Sydney, one in Geelong (more than 25 km from any centre: no city), and a draft. */
  async function seed() {
    await publishedEvent(api, organiser, admin, { title: "Melbourne one" });
    await publishedEvent(api, organiser, admin, {
      title: "Melbourne two",
      start: { date: `${SHOW_YEAR}-03-07`, time: "20:00" },
      end: { date: `${SHOW_YEAR}-03-07`, time: "23:30" },
    });
    await publishedEvent(api, organiser, admin, { title: "Sydney", ...SYDNEY });
    await publishedEvent(api, organiser, admin, { title: "Geelong", suburb: "Geelong", location: suburbPin("Geelong") });
    await draftEvent(api, organiser, { title: "Melbourne draft" });
  }
  const titles = (res: { body: { items: { title: string }[] } }) => res.body.items.map((i) => i.title);

  it("lists only that city's published events, soonest first, with the other filters and pages", async () => {
    await seed();
    expect(titles(await api.call(listPublicEvents, { query: { city: "melbourne" } }))).toEqual(["Melbourne one", "Melbourne two"]);
    expect(titles(await api.call(listPublicEvents, { query: { city: "sydney", upcoming: "1" } }))).toEqual(["Sydney"]);
    expect(titles(await api.call(listPublicEvents, { query: { city: "perth" } }))).toEqual([]);
    expect(titles(await api.call(listPublicEvents, { query: { city: "melbourne", category: "fashion" } }))).toEqual([]);
    // No city: every published event, the one in no city included.
    expect(titles(await api.call(listPublicEvents, { query: { city: "" } })).sort()).toEqual(["Geelong", "Melbourne one", "Melbourne two", "Sydney"]);

    const first = await api.call(listPublicEvents, { query: { city: "melbourne", upcoming: "1", limit: "1" } });
    expect(titles(first)).toEqual(["Melbourne one"]);
    const second = await api.call(listPublicEvents, { query: { city: "melbourne", upcoming: "1", limit: "1", cursor: first.body.nextCursor } });
    expect(titles(second)).toEqual(["Melbourne two"]);
    expect(second.body.nextCursor).toBeUndefined();
    expect(first.headers.get("cache-control")).toContain("s-maxage");
  });

  it.each(["Melbourne", "adelaide", "melbourne ", "australia"])("refuses city=%j with a 400", async (city) => {
    const res = await api.call(listPublicEvents, { query: { city } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("city must be one of: melbourne, sydney, brisbane, perth");
  });

  // That the filter's form (status, city, then starts_at, id) can use events_city_starts_idx is checked in
  // event-listing-fields.test.ts.
});

describe("readable slugs", () => {
  const event = { title: "THREAD IV", suburb: "Brunswick", startsAt: `${SHOW_YEAR}-01-23T08:00:00.000Z`, timeZone: "Australia/Melbourne" as const };

  it("tries the title, then with the suburb, then the date in the event's zone, then both", () => {
    expect(slugCandidates(event)).toEqual(["thread-iv", "thread-iv-brunswick", `thread-iv-23-jan-${SHOW_YEAR}`, `thread-iv-brunswick-23-jan-${SHOW_YEAR}`]);
    // 11:30 pm in Perth on the 22nd is the 23rd in Melbourne: the event's own date.
    expect(slugCandidates({ ...event, startsAt: `${SHOW_YEAR}-01-22T15:30:00.000Z`, timeZone: "Australia/Perth" })[2]).toBe(`thread-iv-22-jan-${SHOW_YEAR}`);
  });

  it("leaves out the suburb when the title names it, and anything longer than a slug may be", () => {
    expect(slugCandidates({ ...event, title: "Brunswick Night Market" })).toEqual([
      "brunswick-night-market",
      `brunswick-night-market-23-jan-${SHOW_YEAR}`,
    ]);
    const long = "a".repeat(80);
    expect(slugCandidates({ ...event, title: long })).toEqual([long]);
  });

  it("a second event of the same title gets the next readable one, and a slug never changes on edit", async () => {
    const first = await draftEvent(api, organiser);
    const second = await draftEvent(api, organiser, SYDNEY);
    // The suburb as stored: a name used in more than one state has its state ("Newtown NSW").
    expect([first.slug, second.slug]).toEqual(["neon-static", "neon-static-newtown-nsw"]);
    const edited = await edit(second.eventId, { ...SYDNEY, suburb: "Newtown", title: "Renamed" });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.slug).toBe("neon-static-newtown-nsw");
  });
});
