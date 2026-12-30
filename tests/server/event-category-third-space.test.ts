import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createEventDraft, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { listPublicEvents } from "@/lib/server/handlers/public-events";
import { json } from "@/lib/server/http";
import type { Handler } from "@/lib/server/route";
import { EVENT_CATEGORIES } from "@/lib/server/types";
import type { EventRecord } from "@/lib/api/types";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, eventInput, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Third Spaces as an event category (supabase/migrations/20261230000300_event_category_third_space.sql),
 * and the retired workshop and theatre (lib/types.ts RETIRED_EVENT_CATEGORIES): still stored, read,
 * filtered and saved unchanged.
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

describe("the third-space category", () => {
  it("is the enum's seventh value, and the API's list is the enum's, retired values included", async () => {
    const [row] = await api.db.query<{ labels: string[] }>(
      `select array_agg(enumlabel::text order by enumsortorder) as labels from pg_enum
        where enumtypid = 'public.event_category'::regtype`,
    );
    expect(row.labels).toEqual(["live-music", "art", "workshop", "pop-up", "theatre", "fashion", "third-space"]);
    expect(row.labels).toEqual(EVENT_CATEGORIES);
  });

  it("an event can be created in it and the public feed filters on it", async () => {
    const draft = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ category: "third-space" }) });
    expect(draft.status).toBe(201);
    expect(draft.body.category).toBe("third-space");

    const event = await publishedEvent(api, organiser, admin, { title: "Reading Room", category: "third-space" });
    await publishedEvent(api, organiser, admin, { title: "Band Night", category: "live-music" });
    const res = await api.call(listPublicEvents, { query: { category: "third-space" } });
    expect(res.status).toBe(200);
    expect(res.body.items.map((e: { eventId: string }) => e.eventId)).toEqual([event.eventId]);
    // Music keeps its value: old ?category=live-music links still filter.
    const music = await api.call(listPublicEvents, { query: { category: "live-music" } });
    expect(music.body.items.map((e: { title: string }) => e.title)).toEqual(["Band Night"]);
  });
});

describe("the retired categories (workshop, theatre)", () => {
  it("an old event keeps its category: listed, filtered, and saved unchanged as a draft", async () => {
    const draft = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ category: "workshop" }) });
    expect(draft.status).toBe(201);
    const edited = await api.call(updateEventDraft, {
      token: organiser.token,
      params: { eventId: draft.body.eventId },
      body: eventInput({ category: "workshop", title: "Clay Night II" }),
      method: "PATCH",
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ category: "workshop", title: "Clay Night II" });

    const theatre = await publishedEvent(api, organiser, admin, { title: "Small Hours", category: "theatre" });
    const res = await api.call(listPublicEvents, { query: { category: "theatre" } });
    expect(res.status).toBe(200);
    expect(res.body.items.map((e: { eventId: string }) => e.eventId)).toEqual([theatre.eventId]);
  });

  it("a live event in one can be moved to a new category, and a live edit that keeps it saves", async () => {
    const event = await publishedEvent(api, organiser, admin, { category: "theatre" });
    const current = async () =>
      (await api.call(getMyEvent, { token: organiser.token, params: { eventId: event.eventId } })).body as EventRecord;
    const kept = await api.call(updateLiveEvent, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { expectedUpdatedAt: (await current()).updatedAt, category: "theatre", description: "Now with an interval." },
      method: "PATCH",
    });
    expect(kept.status).toBe(200);
    expect(kept.body.category).toBe("theatre");
    const moved = await api.call(updateLiveEvent, {
      token: organiser.token,
      params: { eventId: event.eventId },
      body: { expectedUpdatedAt: (await current()).updatedAt, category: "third-space" },
      method: "PATCH",
    });
    expect(moved.status).toBe(200);
    expect(moved.body.category).toBe("third-space");
  });
});

describe("before the migration has run", () => {
  it("a category the enum doesn't have is a 400, not a 500, wherever it reaches the database", async () => {
    // As the API answers when it accepts a value the database's enum doesn't have yet (the app deployed first).
    const write: Handler = async (_req, _params, deps) => {
      await deps.db.query(`select 'not-yet-a-category'::public.event_category`);
      return json(200, {});
    };
    const res = await api.call(write, {});
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "That category isn't available yet. Choose another one." });
  });

  it("the public filter compares as text, so an unknown value is refused by validation and never cast", async () => {
    const res = await api.call(listPublicEvents, { query: { category: "couture" } });
    expect(res.status).toBe(400);
  });
});
