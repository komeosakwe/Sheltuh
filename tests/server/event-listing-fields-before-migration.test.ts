import { beforeAll, describe, expect, it } from "vitest";
import { adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { createEventDraft, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import { LISTING_FIELDS_UNAVAILABLE, LISTING_FIELDS_UNAVAILABLE_CODE } from "@/lib/server/listing-fields";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// The app on a database without 20270105000000_event_listing_fields.sql (left out, not dropped), then with it
// applied under the running app: creating, editing, live editing and the public reads work either way, and the
// migration gives the events that already exist their city (the column is computed as it's added). The tests run
// in order. Before it, the API's listing fields (lib/server/listing-fields.ts) are absent from every payload, the
// feed's city filter matches nothing, and a write that sends one is a 503 (clearing one isn't).

const MIGRATION = "20270105000000_event_listing_fields.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let organiser: { token: string; userId: string; organiserId: string };
let admin: { token: string; userId: string };
let published: EventRecord;
let unpinned: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb({ without: MIGRATION });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  published = await publishedEvent(api, organiser, admin);
  unpinned = await draftEvent(api, organiser, { title: "No pin", location: null });
});

async function works() {
  const created = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ title: `New ${crypto.randomUUID().slice(0, 6)}` }) });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const edited = await api.call(updateEventDraft, {
    token: organiser.token,
    params: { eventId: created.body.eventId },
    body: eventInput({ title: "Edited" }),
    method: "PATCH",
  });
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  const current = (await api.call(getMyEvent, { token: organiser.token, params: { eventId: published.eventId } })).body as EventRecord;
  const live = await api.call(updateLiveEvent, {
    token: organiser.token,
    params: { eventId: published.eventId },
    body: { expectedUpdatedAt: current.updatedAt, description: `Words ${crypto.randomUUID().slice(0, 6)}` },
    method: "PATCH",
  });
  expect(live.status, JSON.stringify(live.body)).toBe(200);
  expect((await api.call(getPublicEventBySlug, { params: { slug: published.slug } })).status).toBe(200);
  const feed = await api.call(listPublicEvents, { query: { upcoming: "1" } });
  expect(feed.status).toBe(200);
  expect(feed.body.items.map((i: { eventId: string }) => i.eventId)).toContain(published.eventId);
}

const LISTING = { summary: "Four bands, one warehouse.", accessDetails: "Step-free entry.", postcode: "3066" };
const pick = (event: object) =>
  Object.fromEntries(["city", "summary", "accessDetails", "postcode"].filter((k) => k in event).map((k) => [k, (event as Record<string, unknown>)[k]]));
const titles = (res: { body: { items: { title: string }[] } }) => res.body.items.map((i) => i.title);

async function liveEdit(body: Record<string, unknown>) {
  const current = (await api.call(getMyEvent, { token: organiser.token, params: { eventId: published.eventId } })).body as EventRecord;
  return api.call(updateLiveEvent, {
    token: organiser.token,
    params: { eventId: published.eventId },
    body: { expectedUpdatedAt: current.updatedAt, ...body },
    method: "PATCH",
  });
}

describe("before the migration", () => {
  it("creating, editing, live editing and the public reads work", async () => {
    const [{ city }] = await api.db.query<{ city: boolean }>(
      `select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'city') as city`,
    );
    expect(city).toBe(false);
    await works();
  });

  it("no payload has the listing fields, and the city filter matches nothing (but is still checked)", async () => {
    const page = await api.call(getPublicEventBySlug, { params: { slug: published.slug } });
    expect(pick(page.body)).toEqual({});
    expect(pick((await api.call(getMyEvent, { token: organiser.token, params: { eventId: published.eventId } })).body)).toEqual({});
    const feed = await api.call(listPublicEvents, { query: { upcoming: "1" } });
    expect(feed.body.items.map(pick).every((item: object) => Object.keys(item).length === 0)).toBe(true);

    const melbourne = await api.call(listPublicEvents, { query: { city: "melbourne", upcoming: "1" } });
    expect(melbourne.status).toBe(200);
    expect(melbourne.body).toEqual({ items: [] });
    expect((await api.call(listPublicEvents, { query: { city: "Melbourne" } })).status).toBe(400);
  });

  it("a write sending a summary, access details or postcode is a 503 and saves nothing; clearing them saves", async () => {
    const unavailable = { error: LISTING_FIELDS_UNAVAILABLE, code: LISTING_FIELDS_UNAVAILABLE_CODE };
    const created = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ title: "Too soon", ...LISTING }) });
    expect(created.status).toBe(503);
    expect(created.body).toMatchObject({
      ...unavailable,
      fieldErrors: { summary: LISTING_FIELDS_UNAVAILABLE, accessDetails: LISTING_FIELDS_UNAVAILABLE, postcode: LISTING_FIELDS_UNAVAILABLE },
    });
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from public.events where title = 'Too soon'`);
    expect(n).toBe(0);
    // Still validated first: a 400 is a 400.
    expect((await api.call(createEventDraft, { token: organiser.token, body: eventInput({ postcode: "30" }) })).status).toBe(400);

    const cleared = await api.call(createEventDraft, {
      token: organiser.token,
      body: eventInput({ title: `Cleared ${crypto.randomUUID().slice(0, 6)}`, summary: null, accessDetails: "", postcode: " " }),
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(201);

    const edited = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: cleared.body.eventId },
      body: eventInput({ summary: "Not yet." }),
      method: "PATCH",
    });
    expect(edited.status).toBe(503);
    expect(edited.body).toMatchObject({ ...unavailable, fieldErrors: { summary: LISTING_FIELDS_UNAVAILABLE } });

    const live = await liveEdit({ accessDetails: "Ramp at the side." });
    expect(live.status).toBe(503);
    expect(live.body).toMatchObject(unavailable);
    // Only clearing: nothing to clear, so it saves (the database's live edit before the migration never sees the key).
    expect((await liveEdit({ summary: null, description: "Still live." })).status).toBe(200);

    const current = (await api.call(getMyEvent, { token: organiser.token, params: { eventId: published.eventId } })).body as EventRecord;
    const byAdmin = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: published.eventId },
      body: eventInput({
        ticketTypes: current.ticketTypes,
        ticketingMode: current.ticketingMode,
        expectedUpdatedAt: current.updatedAt,
        postcode: "3066",
      }),
      method: "PATCH",
    });
    expect(byAdmin.status).toBe(503);
    expect(byAdmin.body).toMatchObject({ ...unavailable, fieldErrors: { postcode: LISTING_FIELDS_UNAVAILABLE } });
  });
});

describe("once it's applied, under the same running app", () => {
  it("the listing fields save and show, and the city filter finds the events", async () => {
    await applyMissing();
    const live = await liveEdit({ summary: "Now it saves." });
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(pick(live.body)).toEqual({ city: "melbourne", summary: "Now it saves." });
    const page = await api.call(getPublicEventBySlug, { params: { slug: published.slug } });
    expect(pick(page.body)).toEqual({ city: "melbourne", summary: "Now it saves." });
    const melbourne = await api.call(listPublicEvents, { query: { city: "melbourne", upcoming: "1" } });
    expect(titles(melbourne)).toContain(published.title);
    const created = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ title: "In time", ...LISTING }) });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    // No pin (eventInput has none), so no city.
    expect(pick(created.body)).toEqual(LISTING);
  });

  it("existing events have their city, and everything works as before", async () => {
    const rows = await api.db.query<{ id: string; city: string | null }>(`select id, city from public.events where id = any($1::uuid[])`, [
      [published.eventId, unpinned.eventId],
    ]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.city]))).toEqual({ [published.eventId]: "melbourne", [unpinned.eventId]: null });
    await works();
  });
});
