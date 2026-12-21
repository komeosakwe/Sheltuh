import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminApproveEvent,
  adminRejectEvent,
  adminSuspendOrganiser,
  adminUnpublishEvent,
} from "@/lib/server/handlers/admin";
import { adminDeleteEventImage, adminPutEventImage, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { publishEvent } from "@/lib/server/handlers/event-publish";
import { getMyEvent, submitEventForReview, updateEventDraft } from "@/lib/server/handlers/events";
import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import type { EventRecord } from "@/lib/server/types";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, eventInput, publishedEvent, signUpAdmin, suburbPin } from "./helpers/fixtures";
import { testPng } from "./helpers/images";
import { createTestDb } from "./helpers/test-db";

/**
 * The public event page (/events/[slug]) is cached for everyone for 60
 * seconds (app/events/[slug]/page.tsx); every change to what its cached HTML
 * holds (whether the event is public, its link-preview details, its photo)
 * marks the pages stale (Deps.revalidateEventPages), and nothing else does,
 * so ordinary traffic keeps the cache warm.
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

/** Free tickets: no payouts to set up, and an organiser's own publish goes live without review. */
const FREE = { ticketTypes: [{ id: "ga", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 }] };

/** How many revalidations `work` caused. */
async function revalidationsDuring(work: () => Promise<unknown>): Promise<number> {
  const before = api.eventPageRevalidations;
  await work();
  return api.eventPageRevalidations - before;
}

async function current(eventId: string): Promise<EventRecord> {
  return (await api.call(getMyEvent, { token: organiser.token, params: { eventId } })).body as EventRecord;
}

describe("what marks the event pages stale", () => {
  it("an organiser's own publish, but not drafting, editing a draft or sending it to review", async () => {
    let draft!: EventRecord;
    expect(await revalidationsDuring(async () => (draft = await draftEvent(api, organiser, FREE)))).toBe(0);
    const params = { eventId: draft.eventId };
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(updateEventDraft, {
          token: organiser.token,
          params,
          body: { ...eventInput({ ...FREE, title: "New title" }), location: suburbPin(eventInput().suburb), expectedUpdatedAt: draft.updatedAt },
          method: "PATCH",
        });
        expect(res.status).toBe(200);
      }),
    ).toBe(0);

    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(publishEvent, { token: organiser.token, params, method: "POST" });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.status).toBe("published");
      }),
    ).toBe(1);

    // A repeat changes nothing.
    expect(
      await revalidationsDuring(async () => {
        expect((await api.call(publishEvent, { token: organiser.token, params, method: "POST" })).status).toBe(200);
      }),
    ).toBe(0);
  });

  it("an admin's approval, not a submission or a rejection", async () => {
    const first = await draftEvent(api, organiser, FREE);
    const second = await draftEvent(api, organiser, FREE);
    for (const event of [first, second]) {
      expect(
        await revalidationsDuring(() =>
          api.call(submitEventForReview, { token: organiser.token, params: { eventId: event.eventId }, method: "POST" }),
        ),
      ).toBe(0);
    }
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminApproveEvent, { token: admin.token, params: { eventId: first.eventId }, method: "POST" });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
      }),
    ).toBe(1);
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminRejectEvent, {
          token: admin.token,
          params: { eventId: second.eventId },
          body: { reason: "Not a creative event." },
        });
        expect(res.status).toBe(200);
      }),
    ).toBe(0);
  });

  it("a takedown (an admin's unpublish, with or without review of future events), not a refused one", async () => {
    const plain = await publishedEvent(api, organiser, admin);
    const reviewed = await publishedEvent(api, organiser, admin);
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: plain.eventId }, body: {} });
        expect(res.status).toBe(200);
      }),
    ).toBe(1);
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminUnpublishEvent, {
          token: admin.token,
          params: { eventId: reviewed.eventId },
          body: { reviewFuture: true },
        });
        expect(res.status).toBe(200);
      }),
    ).toBe(1);
    // Already down: 409, nothing changed.
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: plain.eventId }, body: {} });
        expect(res.status).toBe(409);
      }),
    ).toBe(0);
  });

  it("an organiser's suspension when it took events down", async () => {
    await publishedEvent(api, organiser, admin);
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminSuspendOrganiser, {
          token: admin.token,
          params: { organiserId: organiser.organiserId },
          body: { reason: "Repeated policy breaches." },
        });
        expect(res.status).toBe(200);
        expect(res.body.eventsUnpublished).toBe(1);
      }),
    ).toBe(1);
  });

  it("a live edit that changed something, not one that changed nothing or was refused", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const edit = async (body: Record<string, unknown>) =>
      api.call(updateLiveEvent, {
        token: organiser.token,
        params: { eventId: event.eventId },
        body: { expectedUpdatedAt: (await current(event.eventId)).updatedAt, ...body },
        method: "PATCH",
      });
    expect(
      await revalidationsDuring(async () => expect((await edit({ description: "New words for the night." })).status).toBe(200)),
    ).toBe(1);
    expect(
      await revalidationsDuring(async () => expect((await edit({ description: "New words for the night." })).status).toBe(200)),
    ).toBe(0);
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(updateLiveEvent, {
          token: organiser.token,
          params: { eventId: event.eventId },
          body: { expectedUpdatedAt: "2020-01-01T00:00:00.000Z", description: "Stale." },
          method: "PATCH",
        });
        expect(res.status).toBe(409);
      }),
    ).toBe(0);
  });

  it("an admin's edit and photo changes", async () => {
    const event = await publishedEvent(api, organiser, admin);
    expect(
      await revalidationsDuring(async () => {
        const res = await api.call(adminUpdateEvent, {
          token: admin.token,
          params: { eventId: event.eventId },
          body: {
            ...eventInput({ title: "Renamed by Sheltüh" }),
            ticketTypes: event.ticketTypes,
            ticketingMode: event.ticketingMode ?? "sheltuh",
            expectedUpdatedAt: (await current(event.eventId)).updatedAt,
          },
          method: "PATCH",
        });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
      }),
    ).toBe(1);

    const image = (method: "PUT" | "DELETE") =>
      api.send(
        method === "PUT" ? adminPutEventImage : adminDeleteEventImage,
        new Request(`${SITE_URL}/api/test`, { method, headers: { authorization: `Bearer ${admin.token}` }, body: method === "PUT" ? testPng() : undefined }),
        { eventId: event.eventId },
      );
    expect(await revalidationsDuring(async () => expect((await image("PUT")).status).toBe(200))).toBe(1);
    expect(await revalidationsDuring(async () => expect((await image("DELETE")).status).toBe(200))).toBe(1);
    // No photo left: nothing changed.
    expect(await revalidationsDuring(async () => expect((await image("DELETE")).status).toBe(200))).toBe(0);
  });

  it("never a refusal before any change (401, 403, 404)", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const stranger = await api.signUp();
    expect(
      await revalidationsDuring(async () => {
        expect((await api.call(adminUnpublishEvent, { token: stranger.token, params: { eventId: event.eventId }, body: {} })).status).toBe(403);
        expect((await api.call(adminUnpublishEvent, { params: { eventId: event.eventId }, body: {} })).status).toBe(401);
        expect(
          (await api.call(publishEvent, { token: stranger.token, params: { eventId: event.eventId }, method: "POST" })).status,
        ).toBe(403);
        expect(
          (
            await api.call(adminUnpublishEvent, {
              token: admin.token,
              params: { eventId: "00000000-0000-4000-8000-000000000000" },
              body: {},
            })
          ).status,
        ).toBe(404);
      }),
    ).toBe(0);
  });
});
