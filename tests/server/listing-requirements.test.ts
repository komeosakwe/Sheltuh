import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminApproveEvent, adminApproveOrganiser, adminRejectEvent, adminSuspendOrganiser, adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { adminCreateEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { publishEvent } from "@/lib/server/handlers/event-publish";
import { submitEventForReview, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { resubmitOrganiser } from "@/lib/server/handlers/organisers";
import {
  ABOUT_MIN_WORDS,
  aboutTooShortMessage,
  ACCESS_DETAILS_REQUIRED,
  AGE_LIMIT_REQUIRED,
  LISTING_INCOMPLETE,
  SUMMARY_REQUIRED,
  wordCount,
} from "@/lib/listing-requirements";
import { LISTING_INCOMPLETE_ERROR_CODE } from "@/lib/server/listing-refusal";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import {
  application,
  approvedOrganiser,
  draftEvent,
  eventInput,
  LISTING_DESCRIPTION,
  publishedEvent,
  selfPublishedEvent,
  signUpAdmin,
} from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * What an organiser's publish or submit needs (lib/listing-requirements.ts, lib/server/listing-refusal.ts;
 * docs/architecture/event-listing-fields.md, "Listing requirements"): a summary, access details, About of at least 50 words and an age
 * limit. Otherwise a 400 with `code: "listing_incomplete"` and fieldErrors on each missing field, nothing written.
 * Admins are never stopped, and nothing already live is touched.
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

const FREE = { ticketTypes: [{ id: "ga", name: "General admission", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }] };
/** A draft missing all four: no summary, access details or age limit, and eventInput's four-word About. */
const BARE = { ...FREE, summary: null, accessDetails: null, ageRestriction: null, description: "Four bands, one warehouse." };

const submit = (eventId: string, token = organiser.token) => api.call(submitEventForReview, { token, params: { eventId }, method: "POST" });
const publish = (eventId: string, token = organiser.token) => api.call(publishEvent, { token, params: { eventId }, method: "POST" });

async function stored(eventId: string) {
  const [row] = await api.db.query<{ status: string; updated_at: Date }>(`select status::text as status, updated_at from public.events where id = $1`, [
    eventId,
  ]);
  return row;
}

async function moderationActions(eventId: string): Promise<string[]> {
  const rows = await api.db.query<{ action: string }>(`select action::text as action from public.event_moderation_log where event_id = $1 order by id`, [
    eventId,
  ]);
  return rows.map((r) => r.action);
}

function expectIncomplete(res: { status: number; body: Record<string, unknown> }, fieldErrors: Record<string, string>) {
  expect(res.status, JSON.stringify(res.body)).toBe(400);
  expect(res.body).toEqual({ error: LISTING_INCOMPLETE, fieldErrors, code: LISTING_INCOMPLETE_ERROR_CODE });
}

const ALL_MISSING = {
  summary: SUMMARY_REQUIRED,
  description: aboutTooShortMessage(4),
  accessDetails: ACCESS_DETAILS_REQUIRED,
  ageRestriction: AGE_LIMIT_REQUIRED,
};

describe("an organiser's draft missing what a listing needs", () => {
  it("publishing is a 400 naming each field, and nothing is written", async () => {
    const draft = await draftEvent(api, organiser, BARE);
    const before = await stored(draft.eventId);
    expectIncomplete(await publish(draft.eventId), ALL_MISSING);
    expect(await stored(draft.eventId)).toEqual(before);
    expect(await moderationActions(draft.eventId)).toEqual([]);
  });

  it("submitting for review is the same 400", async () => {
    const draft = await draftEvent(api, organiser, BARE);
    expectIncomplete(await submit(draft.eventId), ALL_MISSING);
    expect((await stored(draft.eventId)).status).toBe("draft");
  });

  it("names only what's still missing; 49 words isn't enough, 50 is", async () => {
    const draft = await draftEvent(api, organiser, { ...FREE, accessDetails: null });
    expectIncomplete(await publish(draft.eventId), { accessDetails: ACCESS_DETAILS_REQUIRED });

    const oneShort = Array.from({ length: ABOUT_MIN_WORDS - 1 }, () => "word").join(" ");
    const edit = (body: Record<string, unknown>) =>
      api.call(updateEventDraft, { token: organiser.token, params: { eventId: draft.eventId }, method: "PATCH", body: eventInput({ ...FREE, ...body }) });
    expect((await edit({ accessDetails: "Stairs only.", description: oneShort })).status).toBe(200);
    expectIncomplete(await publish(draft.eventId), { description: aboutTooShortMessage(ABOUT_MIN_WORDS - 1) });

    expect((await edit({ description: `${oneShort} more` })).status).toBe(200);
    const res = await publish(draft.eventId);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("published");
  });

  it("formatting markers aren't words", async () => {
    const draft = await draftEvent(api, organiser, { ...FREE, description: `**${LISTING_DESCRIPTION}**` });
    expect(wordCount(`**${LISTING_DESCRIPTION}**`)).toBe(wordCount(LISTING_DESCRIPTION));
    expect((await publish(draft.eventId)).status).toBe(200);
  });

  it("is checked after who may and whose event, and after the profile picture", async () => {
    const draft = await draftEvent(api, organiser, BARE);
    expect((await api.call(publishEvent, { params: { eventId: draft.eventId }, method: "POST" })).status).toBe(401);
    const other = await approvedOrganiser(api, admin, { contactEmail: `other-${crypto.randomUUID()}@example.com` });
    expect((await publish(draft.eventId, other.token)).status).toBe(404);
    const noPicture = await approvedOrganiser(api, admin, { contactEmail: `nopic-${crypto.randomUUID()}@example.com` }, { logo: false });
    const theirs = await draftEvent(api, noPicture, BARE);
    expect((await publish(theirs.eventId, noPicture.token)).body.code).toBe("logo_required");
  });
});

describe("never stops what's already live, or an admin", () => {
  let live: EventRecord;

  beforeEach(async () => {
    live = await selfPublishedEvent(api, organiser, { ...FREE, title: "Already live" });
    // Its listing fields cleared since (an admin's edit; an organiser's live edit can do the same).
    const cleared = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: live.eventId },
      method: "PATCH",
      body: { ...eventInput({ ...FREE, title: "Already live" }), ...BARE, ticketingMode: "sheltuh", expectedUpdatedAt: live.updatedAt },
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    live = cleared.body as EventRecord;
  });

  it("a repeat publish of a live event is still the 200", async () => {
    const again = await publish(live.eventId);
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("published");
  });

  it("a live event's edits save without them", async () => {
    const mine = await api.call(updateLiveEvent, {
      token: organiser.token,
      params: { eventId: live.eventId },
      body: { expectedUpdatedAt: live.updatedAt, description: "Doors at eight.", summary: null },
      method: "PATCH",
    });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
  });

  it("an admin creates and publishes an incomplete event for an organiser", async () => {
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput(BARE), organiserId: organiser.organiserId, publish: true },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.status).toBe("published");
  });

  it("an admin approves one already waiting for review (sent before the rule)", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    expect((await submit(draft.eventId)).status).toBe(200);
    // As an event sent for review before the rule: none of them.
    await api.db.query(`update public.events set summary = null, access_details = null, age_restriction = null where id = $1`, [draft.eventId]);
    const approved = await api.call(adminApproveEvent, { token: admin.token, params: { eventId: draft.eventId }, method: "POST" });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("published");
  });
});

describe("an event published before goes back up without them; one never published doesn't", () => {
  /** As an event listed before the rule (or since cleared): none of the listing fields, and a four-word About. */
  async function clearListing(eventId: string) {
    await api.db.query(
      `update public.events set summary = null, access_details = null, age_restriction = null, description = 'Four bands, one warehouse.' where id = $1`,
      [eventId],
    );
  }

  const unpublish = (eventId: string) =>
    api.call(adminUnpublishEvent, { token: admin.token, params: { eventId }, method: "POST", body: { reason: "Wrong date." } });

  it("unpublished by an admin: the organiser republishes it (to review, as after any unpublish), and submits it", async () => {
    const live = await selfPublishedEvent(api, organiser, { ...FREE, title: "Listed before" });
    await clearListing(live.eventId);
    expect((await unpublish(live.eventId)).status).toBe(200);
    expect((await stored(live.eventId)).status).toBe("draft");

    const again = await publish(live.eventId);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    // An admin unpublished it last, so it goes to review (private.publish_event), not refused for its listing.
    expect(again.body.status).toBe("pending_review");
    const approved = await api.call(adminApproveEvent, { token: admin.token, params: { eventId: live.eventId }, method: "POST" });
    expect(approved.body.status).toBe("published");

    // And through the older submit route.
    expect((await unpublish(live.eventId)).status).toBe(200);
    const submitted = await submit(live.eventId);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect((await stored(live.eventId)).status).toBe("pending_review");
  });

  it("taken down with its organiser: once they're approved again it goes back up without them", async () => {
    const live = await publishedEvent(api, organiser, admin, { ...FREE, title: "Before the takedown" });
    await clearListing(live.eventId);
    const suspended = await api.call(adminSuspendOrganiser, {
      token: admin.token,
      params: { organiserId: organiser.organiserId },
      method: "POST",
      body: { reason: "Fake venue." },
    });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect((await stored(live.eventId)).status).toBe("draft");
    expect((await api.call(resubmitOrganiser, { token: organiser.token, body: application, method: "PATCH" })).status).toBe(200);
    const reinstated = await api.call(adminApproveOrganiser, { token: admin.token, params: { organiserId: organiser.organiserId }, method: "POST" });
    expect(reinstated.status, JSON.stringify(reinstated.body)).toBe(200);

    const submitted = await submit(live.eventId);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
  });

  it("rejected without ever being published: resubmitting still needs them, through publish and submit", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    expect((await submit(draft.eventId)).status).toBe(200);
    const rejected = await api.call(adminRejectEvent, {
      token: admin.token,
      params: { eventId: draft.eventId },
      method: "POST",
      body: { reason: "Add a photo of the venue." },
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect((await stored(draft.eventId)).status).toBe("rejected");
    await clearListing(draft.eventId);

    expectIncomplete(await publish(draft.eventId), ALL_MISSING);
    expectIncomplete(await submit(draft.eventId), ALL_MISSING);
    expect((await stored(draft.eventId)).status).toBe("rejected");
    expect(await moderationActions(draft.eventId)).toEqual(["submitted", "rejected"]);
  });
});
