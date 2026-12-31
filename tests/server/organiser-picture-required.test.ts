import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminApproveEvent, adminRejectEvent } from "@/lib/server/handlers/admin";
import { adminCreateEvent, adminCreateOrganiser } from "@/lib/server/handlers/admin-authoring";
import { publishEvent } from "@/lib/server/handlers/event-publish";
import { getMyEvent, listMyEvents, submitEventForReview } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { deleteMyOrganiserLogo } from "@/lib/server/handlers/organiser-logos";
import { getMyOrganiser } from "@/lib/server/handlers/organisers";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import { LOGO_REQUIRED, LOGO_REQUIRED_CODE } from "@/lib/server/logo-refusal";
import type { EventRecord } from "@/lib/server/types";
import { TestApi } from "./helpers/api";
import {
  application,
  approvedOrganiser,
  draftEvent,
  eventInput,
  giveOrganiserLogo,
  publishedEvent,
  removeOrganiserLogo,
  selfPublishedEvent,
  signUpAdmin,
} from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * A profile picture (the organiser's logo) is needed to publish an event or
 * send one for review (lib/server/logo-refusal.ts; docs/architecture.md,
 * "Publishing events"): a 400 with `code: "logo_required"` and
 * fieldErrors.logo, nothing written. Organisers from before the rule keep
 * their dashboard and live events; admins' routes are exempt.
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
  organiser = await approvedOrganiser(api, admin, {}, { logo: false });
});

const FREE = { ticketTypes: [{ id: "ga", name: "General admission", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }] };

const submit = (eventId: string, token = organiser.token) =>
  api.call(submitEventForReview, { token, params: { eventId }, method: "POST" });
const publish = (eventId: string, token = organiser.token) =>
  api.call(publishEvent, { token, params: { eventId }, method: "POST" });

async function stored(eventId: string) {
  const [row] = await api.db.query<{ status: string; updated_at: Date }>(
    `select status::text as status, updated_at from public.events where id = $1`,
    [eventId],
  );
  return row;
}

async function outboxKinds(): Promise<string[]> {
  const rows = await api.db.query<{ kind: string }>(`select kind::text as kind from private.email_outbox order by id`);
  return rows.map((r) => r.kind);
}

async function moderationActions(eventId: string): Promise<string[]> {
  const rows = await api.db.query<{ action: string }>(
    `select action::text as action from public.event_moderation_log where event_id = $1 order by id`,
    [eventId],
  );
  return rows.map((r) => r.action);
}

function expectLogoRequired(res: { status: number; body: Record<string, unknown> }) {
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: LOGO_REQUIRED, fieldErrors: { logo: LOGO_REQUIRED }, code: LOGO_REQUIRED_CODE });
  expect(LOGO_REQUIRED).toBe("Add a profile picture before publishing.");
}

describe("without a profile picture", () => {
  it("submitting a draft for review is a 400 on logo, and nothing is written or queued", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    const before = await stored(draft.eventId);
    const queued = await outboxKinds();
    expectLogoRequired(await submit(draft.eventId));
    expect(await stored(draft.eventId)).toEqual(before);
    expect(await outboxKinds()).toEqual(queued);
    expect(await moderationActions(draft.eventId)).toEqual([]);
  });

  it("publishing a draft is a 400 on logo, and nothing is written or queued", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    const before = await stored(draft.eventId);
    const queued = await outboxKinds();
    expectLogoRequired(await publish(draft.eventId));
    expect(await stored(draft.eventId)).toEqual(before);
    expect(await outboxKinds()).toEqual(queued);
    expect(await moderationActions(draft.eventId)).toEqual([]);
  });

  it("a rejected event can't be sent again, either way", async () => {
    await giveOrganiserLogo(api, organiser.organiserId);
    const draft = await draftEvent(api, organiser, FREE);
    expect((await submit(draft.eventId)).status).toBe(200);
    expect((await api.call(adminRejectEvent, { token: admin.token, params: { eventId: draft.eventId }, body: { reason: "Fix it" } })).status).toBe(200);
    await removeOrganiserLogo(api, organiser.organiserId);
    expectLogoRequired(await submit(draft.eventId));
    expectLogoRequired(await publish(draft.eventId));
    expect((await stored(draft.eventId)).status).toBe("rejected");
  });

  it("removing the logo through the API stops the next publish", async () => {
    await giveOrganiserLogo(api, organiser.organiserId);
    expect((await api.call(deleteMyOrganiserLogo, { token: organiser.token, method: "DELETE" })).status).toBe(200);
    const draft = await draftEvent(api, organiser, FREE);
    expectLogoRequired(await publish(draft.eventId));
  });

  it("is checked after who may and whose event: 401, 403, 404 as before", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    for (const call of [submitEventForReview, publishEvent]) {
      expect((await api.call(call, { params: { eventId: draft.eventId }, method: "POST" })).status).toBe(401);
      const member = await api.signUp();
      expect((await api.call(call, { token: member.token, params: { eventId: draft.eventId }, method: "POST" })).status).toBe(403);
      // Another organiser without a picture gets the 404 for an event that isn't theirs, never the 400.
      const other = await approvedOrganiser(api, admin, { contactEmail: `other-${crypto.randomUUID()}@example.com` }, { logo: false });
      expect((await api.call(call, { token: other.token, params: { eventId: draft.eventId }, method: "POST" })).status).toBe(404);
      expect((await api.call(call, { token: organiser.token, params: { eventId: crypto.randomUUID() }, method: "POST" })).status).toBe(404);
    }
  });

  it("the other refusals still come from the event's own state: a repeat publish of a live event is a 200, one in review a 409", async () => {
    await giveOrganiserLogo(api, organiser.organiserId);
    const live = await selfPublishedEvent(api, organiser, { ...FREE, title: "Live" });
    const inReview = await draftEvent(api, organiser, { ...FREE, title: "In review" });
    expect((await submit(inReview.eventId)).status).toBe(200);
    await removeOrganiserLogo(api, organiser.organiserId);

    const again = await publish(live.eventId);
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("published");
    const waiting = await publish(inReview.eventId);
    expect(waiting.status).toBe(409);
    expect(waiting.body.code).toBe("in_review");
    expect((await submit(inReview.eventId)).status).toBe(409);
  });
});

describe("with a profile picture", () => {
  beforeEach(async () => {
    await giveOrganiserLogo(api, organiser.organiserId);
  });

  it("submitting for review goes through", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    const res = await submit(draft.eventId);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending_review");
  });

  it("publishing goes through", async () => {
    const draft = await draftEvent(api, organiser, FREE);
    const res = await publish(draft.eventId);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("published");
  });
});

describe("organisers from before the rule (no picture) keep what they have", () => {
  let live: EventRecord;

  beforeEach(async () => {
    // Published while that needed no picture; then the rule came in.
    await giveOrganiserLogo(api, organiser.organiserId);
    live = await publishedEvent(api, organiser, admin, { ...FREE, title: "Already live" });
    await removeOrganiserLogo(api, organiser.organiserId);
  });

  it("their live event stays public, and their dashboard reads work", async () => {
    expect((await api.call(getPublicEventBySlug, { params: { slug: live.slug } })).status).toBe(200);
    const me = await api.call(getMyOrganiser, { token: organiser.token });
    expect(me.status).toBe(200);
    expect(me.body.status).toBe("approved");
    expect(me.body.logoUrl).toBeUndefined();
    expect((await api.call(listMyEvents, { token: organiser.token })).status).toBe(200);
    expect((await api.call(getMyEvent, { token: organiser.token, params: { eventId: live.eventId } })).status).toBe(200);
  });

  it("they can still edit their live event", async () => {
    const res = await api.call(updateLiveEvent, {
      token: organiser.token,
      params: { eventId: live.eventId },
      body: { expectedUpdatedAt: live.updatedAt, description: "Doors at eight." },
      method: "PATCH",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "published", description: "Doors at eight." });
  });

  it("an event they sent for review before the rule can still be approved by an admin", async () => {
    await giveOrganiserLogo(api, organiser.organiserId);
    const waiting = await draftEvent(api, organiser, { ...FREE, title: "Sent before" });
    expect((await submit(waiting.eventId)).status).toBe(200);
    await removeOrganiserLogo(api, organiser.organiserId);
    const res = await api.call(adminApproveEvent, { token: admin.token, params: { eventId: waiting.eventId }, method: "POST" });
    expect(res.status).toBe(200);
    expect((await stored(waiting.eventId)).status).toBe("published");
  });

  it("their next publish is refused until they add one", async () => {
    const draft = await draftEvent(api, organiser, { ...FREE, title: "Next one" });
    expectLogoRequired(await publish(draft.eventId));
    await giveOrganiserLogo(api, organiser.organiserId);
    expect((await publish(draft.eventId)).body.status).toBe("published");
  });
});

describe("admins are exempt", () => {
  it("an admin creates and publishes a platform-managed organiser's event (it can't have a logo)", async () => {
    const created = await api.call(adminCreateOrganiser, {
      token: admin.token,
      body: { ...application, displayName: "Sheltüh Presents", contactEmail: "events@sheltuh.example" },
    });
    expect(created.status).toBe(201);
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput(FREE), organiserId: created.body.organiserId, publish: true },
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("published");
  });

  it("an admin publishes an event for an organiser without a picture", async () => {
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput(FREE), organiserId: organiser.organiserId, publish: true },
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("published");
  });
});
