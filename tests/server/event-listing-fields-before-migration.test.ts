import { beforeAll, describe, expect, it } from "vitest";
import { createEventDraft, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// The app on a database without 20270105000000_event_listing_fields.sql (left out, not dropped), then with it
// applied under the running app: creating, editing, live editing and the public reads work either way, and the
// migration gives the events that already exist their city (the column is computed as it's added). The tests run
// in order.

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

describe("before the migration", () => {
  it("creating, editing, live editing and the public reads work", async () => {
    const [{ city }] = await api.db.query<{ city: boolean }>(
      `select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'city') as city`,
    );
    expect(city).toBe(false);
    await works();
  });
});

describe("once it's applied, under the same running app", () => {
  it("existing events have their city, and everything works as before", async () => {
    await applyMissing();
    const rows = await api.db.query<{ id: string; city: string | null }>(`select id, city from public.events where id = any($1::uuid[])`, [
      [published.eventId, unpinned.eventId],
    ]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.city]))).toEqual({ [published.eventId]: "melbourne", [unpinned.eventId]: null });
    await works();
  });
});
