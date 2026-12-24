import { beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Db } from "@/lib/server/db";
import { extraPhotosMissing, queryWithExtraPhotos, resetExtraPhotosWarning } from "@/lib/server/event-extra-photos";
import { adminListEvents } from "@/lib/server/handlers/admin";
import { adminCreateEvent, adminCreateOrganiser, adminGetEvent, adminPutEventImage, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import {
  adminDeleteEventExtraPhoto,
  adminPostEventExtraPhoto,
  EXTRA_PHOTOS_UNAVAILABLE,
} from "@/lib/server/handlers/event-extra-photos";
import { getEventExtraPhoto } from "@/lib/server/handlers/event-extra-photo-view";
import { getPublicEventBySlug, listPublicEvents } from "@/lib/server/handlers/public-events";
import type { AdminEventRecord, PublicEvent } from "@/lib/server/types";
import { SITE_URL, TestApi } from "./helpers/api";
import { application, eventInput, signUpAdmin } from "./helpers/fixtures";
import { testPng } from "./helpers/images";
import { createTestDb } from "./helpers/test-db";

// The new app on a database without 20261224000000_event_extra_photos.sql (left out, not dropped): the app may be
// deployed first, on the live site. Then the migration is applied under the running app. The tests run in order.

const FREE_TICKETS = [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 }];

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string; userId: string };
let event: AdminEventRecord;
let warn: MockInstance;

beforeAll(async () => {
  const testDb = await createTestDb({ without: "20261224000000_event_extra_photos.sql" });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
});

beforeEach(() => {
  resetExtraPhotosWarning();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  return () => warn.mockRestore();
});

const send = (handler: typeof adminPostEventExtraPhoto | typeof adminPutEventImage, method: string) =>
  api.send(
    handler,
    new Request(`${SITE_URL}/api/test`, { method, headers: { authorization: `Bearer ${admin.token}` }, body: testPng(1) }),
    { eventId: event.eventId },
  );
const editorLoad = () => api.call(adminGetEvent, { token: admin.token, params: { eventId: event.eventId } });
const eventPage = () => api.call(getPublicEventBySlug, { params: { slug: event.slug } });

describe("before the migration is applied", () => {
  it("the table really is missing", async () => {
    expect(await api.db.query(`select to_regclass('private.event_extra_photos') as t`)).toEqual([{ t: null }]);
  });

  it("an admin creates and publishes an event", async () => {
    const host = await api.call(adminCreateOrganiser, {
      token: admin.token,
      body: { ...application, displayName: "Sheltüh Presents", contactEmail: "events@sheltuh.example" },
    });
    const res = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput(), ticketTypes: FREE_TICKETS, organiserId: host.body.organiserId, publish: true },
    });
    expect([res.status, res.body.status]).toEqual([201, "published"]);
    event = res.body;
  });

  it("the event page, the public list, the admin list and the editor read as no extra photos, warning once", async () => {
    const page = await eventPage();
    expect([page.status, page.body.title, "extraPhotos" in page.body]).toEqual([200, event.title, false]);
    const list = await api.call(listPublicEvents, {});
    expect([list.status, list.body.items.map((e: PublicEvent) => e.eventId)]).toEqual([200, [event.eventId]]);
    const adminList = await api.call(adminListEvents, { token: admin.token, query: { status: "published" } });
    expect([adminList.status, adminList.body.items.map((e: AdminEventRecord) => e.eventId)]).toEqual([200, [event.eventId]]);
    const editor = await editorLoad();
    expect([editor.status, editor.body.updatedAt, "extraPhotos" in editor.body]).toEqual([200, event.updatedAt, false]);
    expect(warn.mock.calls).toEqual([[expect.stringContaining("20261224000000_event_extra_photos.sql")]]);
  });

  it("an ordinary admin save, and the main photo, are saved and shown", async () => {
    const saved = await api.call(adminUpdateEvent, {
      token: admin.token,
      params: { eventId: event.eventId },
      method: "PATCH",
      body: {
        ...eventInput({ title: "Renamed" }),
        ticketTypes: FREE_TICKETS,
        ticketingMode: "sheltuh",
        expectedUpdatedAt: event.updatedAt,
      },
    });
    expect([saved.status, saved.body.title]).toEqual([200, "Renamed"]);
    expect((await send(adminPutEventImage, "PUT")).status).toBe(200);
    expect((await eventPage()).body).toMatchObject({ title: "Renamed", imageUrl: expect.any(String) });
  });

  it("adding one is a clear 503 that changes nothing; there's none to remove or view", async () => {
    const before = (await editorLoad()).body;
    const added = await send(adminPostEventExtraPhoto, "POST");
    expect([added.status, added.body]).toEqual([
      503,
      { error: EXTRA_PHOTOS_UNAVAILABLE, fieldErrors: { extraPhotos: EXTRA_PHOTOS_UNAVAILABLE } },
    ]);
    const photoId = crypto.randomUUID();
    const removed = await api.call(adminDeleteEventExtraPhoto, {
      token: admin.token,
      method: "DELETE",
      params: { eventId: event.eventId, photoId },
    });
    expect([removed.status, removed.body]).toEqual([200, before]);
    const viewed = getEventExtraPhoto(new Request(`${SITE_URL}/api/test`), { eventId: event.eventId, photoId }, api.deps);
    await expect(viewed).rejects.toMatchObject({ statusCode: 404 });
    expect((await editorLoad()).body).toEqual(before);
  });

  it("the event page still gets its other dates, and still answers when grouping them fails too", async () => {
    const [current, host] = [(await editorLoad()).body, event.organiserId];
    const second = await api.call(adminCreateEvent, {
      token: admin.token,
      body: { ...eventInput({ title: current.title }), ticketTypes: FREE_TICKETS, organiserId: host, publish: true },
    });
    expect(second.status).toBe(201);
    const grouped = await eventPage();
    expect([grouped.status, grouped.body.group.moreDates, "extraPhotos" in grouped.body]).toEqual([200, 1, false]);

    const real = api.db.query.bind(api.db);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.query = (async (text: string, params?: unknown[]) => {
      if (text.includes("as upcoming")) throw Object.assign(new Error("grouping failed"), { code: "57014" });
      return real(text, params);
    }) as Db["query"];
    try {
      const page = await eventPage();
      expect([page.status, page.body.title, "group" in page.body, "extraPhotos" in page.body]).toEqual([200, current.title, false, false]);
      const list = await api.call(listPublicEvents, {});
      expect([list.status, list.body.items.length]).toEqual([200, 2]);
      expect(error).toHaveBeenCalledWith("Events answered without their other dates:", expect.anything());
    } finally {
      api.db.query = real;
      error.mockRestore();
    }
  });

  it("any other failure still throws, and so does one the catalogue doesn't confirm", async () => {
    const failing = (code: string, missing: boolean | "unreachable"): Db => ({
      query: async (text: string) => {
        if (!text.includes("to_regclass")) throw Object.assign(new Error("x"), { code });
        if (missing === "unreachable") throw new Error("connection lost");
        return [{ missing }] as never;
      },
    });
    for (const db of [failing("57014", true), failing("42703", true), failing("42P01", false), failing("42P01", "unreachable")]) {
      await expect(queryWithExtraPhotos(db, "select 1", [])).rejects.toThrow("x");
    }
    expect(await extraPhotosMissing(api.db, "not an error")).toBe(false);
  });
});

describe("once it's applied, under the running app", () => {
  it("the next request adds one, and the event page shows it", async () => {
    await applyMissing();
    const added = await send(adminPostEventExtraPhoto, "POST");
    expect([added.status, added.body.extraPhotos.length]).toEqual([200, 1]);
    // With its other dates (the event made above) beside them.
    expect((await eventPage()).body).toMatchObject({ extraPhotos: added.body.extraPhotos, group: { moreDates: 1 } });
    expect(warn).not.toHaveBeenCalled();
    // The real error, no longer a missing migration.
    expect(await extraPhotosMissing(api.db, Object.assign(new Error("x"), { code: "42P01" }))).toBe(false);
  });
});
