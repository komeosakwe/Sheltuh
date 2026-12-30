import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tagsForEventCategories } from "@/lib/api/organiser-tags";
import { ALL_EVENT_CATEGORIES as CLIENT_CATEGORIES } from "@/lib/types";
import { createEventDraft } from "@/lib/server/handlers/events";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { listPublicEvents } from "@/lib/server/handlers/public-events";
import { EVENT_CATEGORIES } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import { application, approvedOrganiser, eventInput, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * Fashion as an event category (supabase/migrations/20261219000000_event_category_fashion.sql):
 * the enum, the API's list and the client's list agree, and an event and an
 * organiser application can use it.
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

describe("the fashion category", () => {
  it("is in the database's enum, in the API's list (in the enum's order) and in the client's", async () => {
    const [row] = await api.db.query<{ labels: string[] }>(
      `select array_agg(enumlabel::text order by enumsortorder) as labels from pg_enum
        where enumtypid = 'public.event_category'::regtype`,
    );
    expect(row.labels).toEqual(EVENT_CATEGORIES);
    expect(CLIENT_CATEGORIES.map((c) => c.value).sort()).toEqual([...EVENT_CATEGORIES].sort());
    expect(CLIENT_CATEGORIES.find((c) => c.value === "fashion")?.label).toBe("Fashion");
  });

  it("an event can be created in it and the public feed filters on it", async () => {
    const draft = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ category: "fashion" }) });
    expect(draft.status).toBe(201);
    expect(draft.body.category).toBe("fashion");

    const event = await publishedEvent(api, organiser, admin, { title: "Runway Night", category: "fashion" });
    await publishedEvent(api, organiser, admin, { title: "Band Night", category: "live-music" });
    const res = await api.call(listPublicEvents, { query: { category: "fashion" } });
    expect(res.status).toBe(200);
    expect(res.body.items.map((e: { eventId: string }) => e.eventId)).toEqual([event.eventId]);
  });

  it("an organiser can apply with it, and it fills in the fashion chip", async () => {
    const user = await api.signUp();
    const res = await api.call(applyAsOrganiser, { token: user.token, body: { ...application, categories: ["fashion"] } });
    expect(res.status).toBe(201);
    expect(res.body.categories).toEqual(["fashion"]);
    expect(tagsForEventCategories(["fashion", "theatre"])).toEqual(["theatre", "fashion"]);
  });

  it("anything else is still refused", async () => {
    const res = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ category: "couture" }) });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ category: "Choose a valid category." });
  });
});
