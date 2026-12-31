import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createEventDraft, getMyEvent, updateEventDraft } from "@/lib/server/handlers/events";
import { resubmitOrganiser } from "@/lib/server/handlers/organisers";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { bioExcerpt } from "@/lib/server/records";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, eventInput, publishedEvent, setLiveDescription, setUpPayouts, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Bold, italic and underline in event descriptions and organiser bios (lib/formatted-text.ts):
// stored and sent exactly as typed, markers and all; only the Organiser card's bio excerpt is plain.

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
  organiser = await approvedOrganiser(api, admin, { description: "**Loud** nights in *small* rooms.\n__All ages__ where we can." });
  await setUpPayouts(api, organiser.organiserId);
});

const FORMATTED = "**Doors 7pm.** Bring *ID*.\n__Cash bar__, 5* sound, snake__case.";

describe("formatted event descriptions", () => {
  it("are saved and read back exactly as typed (POST and PATCH)", async () => {
    const created = await api.call(createEventDraft, { token: organiser.token, body: eventInput({ description: FORMATTED }) });
    expect(created.status).toBe(201);
    expect(created.body.description).toBe(FORMATTED);

    const changed = `${FORMATTED}\n***Last entry 11pm***`;
    const params = { eventId: created.body.eventId as string };
    const patched = await api.call(updateEventDraft, {
      token: organiser.token,
      params,
      method: "PATCH",
      body: eventInput({ description: changed }),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.description).toBe(changed);
    expect((await api.call(getMyEvent, { token: organiser.token, params })).body.description).toBe(changed);
  });

  it("count their markers towards the 4,000 characters", async () => {
    const res = await api.call(createEventDraft, {
      token: organiser.token,
      body: eventInput({ description: `**${"a".repeat(3997)}**` }),
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.description).toBeTruthy();
  });

  it("are public as typed, with the organiser's bio excerpt plain (no markers)", async () => {
    const live = await publishedEvent(api, organiser, admin);
    // Its About edited since (publishing needed 100 words).
    await setLiveDescription(api, live.eventId, FORMATTED);
    const res = await api.call(getPublicEventBySlug, { params: { slug: live.slug } });
    expect(res.status).toBe(200);
    expect(res.body.description).toBe(FORMATTED);
    expect(res.body.organiserBio).toBe("Loud nights in small rooms. All ages where we can.");
  });
});

describe("formatted organiser bios", () => {
  it("are saved by the profile edit and shown on the public profile as typed", async () => {
    const bio = "*Warehouse* gigs, **all ages**.\n__Collingwood__.";
    const res = await api.call(resubmitOrganiser, { token: organiser.token, method: "PATCH", body: { description: bio } });
    expect(res.status).toBe(200);
    expect(res.body.description).toBe(bio);
    const profile = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(profile.body.description).toBe(bio);
  });
});

describe("bioExcerpt and formatting", () => {
  it("strips the markers before collapsing and cutting, so the limit is what the card shows", () => {
    expect(bioExcerpt("**Warehouse** gigs.\n\n*In* __Collingwood__.")).toBe("Warehouse gigs. In Collingwood.");
    // Markers that don't format stay.
    expect(bioExcerpt("A 5* room, snake__case.")).toBe("A 5* room, snake__case.");
    // 10 visible characters fit a 10-character excerpt, however many markers carry them.
    expect(bioExcerpt("***abcdefghij***", 10)).toBe("abcdefghij");
    // A span cut by the excerpt leaves no stray markers.
    const excerpt = bioExcerpt(`**${"word ".repeat(30).trim()}**`, 20) as string;
    expect(excerpt).not.toMatch(/\*/);
    expect(excerpt.endsWith("…")).toBe(true);
  });
});
