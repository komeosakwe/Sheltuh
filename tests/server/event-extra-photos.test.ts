import postgres from "postgres";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_EVENT_EXTRA_PHOTOS } from "@/lib/event-extra-photos";
import { adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { adminCreateEvent, adminCreateOrganiser, adminGetEvent, adminUpdateEvent } from "@/lib/server/handlers/admin-authoring";
import { adminDeleteEventExtraPhoto, adminPostEventExtraPhoto, EXTRA_PHOTO_EXISTS } from "@/lib/server/handlers/event-extra-photos";
import { getEventExtraPhoto } from "@/lib/server/handlers/event-extra-photo-view";
import { EVENT_IMAGE_CACHE } from "@/lib/server/handlers/event-images";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import type { AdminEventRecord } from "@/lib/server/types";
import { SITE_URL, TestApi } from "./helpers/api";
import { application, approvedOrganiser, eventInput, publishedEvent, setUpPayouts, signUpAdmin } from "./helpers/fixtures";
import { jpegWithGps, testPng } from "./helpers/images";
import { createTestDb } from "./helpers/test-db";

/**
 * Extra event photos (docs/architecture/admin-authoring.md, "Extra event photos";
 * supabase/migrations/20261224000000_event_extra_photos.sql): an admin adds
 * and removes photos beside the main one, on a live event above all.
 */

const FREE_TICKETS = [{ id: "free", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 }];

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  await setUpPayouts(api, organiser.organiserId);
});

/** An event an admin made for a platform-managed organiser, live. */
async function adminMadeLiveEvent(): Promise<AdminEventRecord> {
  const host = await api.call(adminCreateOrganiser, {
    token: admin.token,
    body: { ...application, displayName: "Sheltüh Presents", contactEmail: "events@sheltuh.example" },
  });
  const res = await api.call(adminCreateEvent, {
    token: admin.token,
    body: { ...eventInput(), ticketTypes: FREE_TICKETS, organiserId: host.body.organiserId, publish: true },
  });
  expect(res.body.status).toBe("published");
  return res.body;
}

const auth = (token?: string): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

function add(eventId: string, image: BodyInit, { token = admin.token, description }: { token?: string; description?: string } = {}) {
  const qs = description === undefined ? "" : `?${new URLSearchParams({ description })}`;
  return api.send(
    adminPostEventExtraPhoto,
    new Request(`${SITE_URL}/api/test${qs}`, { method: "POST", headers: auth(token), body: image }),
    { eventId },
  );
}
const remove = (eventId: string, photoId: string, token = admin.token) =>
  api.send(adminDeleteEventExtraPhoto, new Request(`${SITE_URL}/api/test`, { method: "DELETE", headers: auth(token) }), {
    eventId,
    photoId,
  });
const view = (eventId: string, photoId: string, headers: Record<string, string> = {}) =>
  getEventExtraPhoto(new Request(`${SITE_URL}/api/test`, { headers }), { eventId, photoId }, api.deps);
const read = async (eventId: string): Promise<AdminEventRecord> =>
  (await api.call(adminGetEvent, { token: admin.token, params: { eventId } })).body;
const publicEvent = async (slug: string) => (await api.call(getPublicEventBySlug, { params: { slug } })).body;

describe("adding extra photos", () => {
  it("an admin adds several to a live admin-made event: on the public page in order, logged, pages refreshed", async () => {
    const event = await adminMadeLiveEvent();
    expect((await publicEvent(event.slug)).extraPhotos).toBeUndefined();
    const before = api.eventPageRevalidations;
    const first = await add(event.eventId, testPng(1), { description: "  The   crowd " });
    expect(first.status).toBe(200);
    expect(first.body.updatedAt).not.toBe(event.updatedAt);
    const second = await add(event.eventId, testPng(2));
    expect(second.body.status).toBe("published");
    expect(api.eventPageRevalidations).toBe(before + 2);

    const [a, b] = second.body.extraPhotos;
    expect(second.body.extraPhotos).toEqual([
      { photoId: a.photoId, url: `/api/events/${event.eventId}/photos/${a.photoId}`, description: "The crowd" },
      { photoId: b.photoId, url: `/api/events/${event.eventId}/photos/${b.photoId}` },
    ]);
    expect((await publicEvent(event.slug)).extraPhotos).toEqual(second.body.extraPhotos);
    expect(second.body.moderationLog.slice(-2)).toMatchObject([
      { action: "edited", by: admin.userId, changes: { extraPhotos: { old: 0, new: 1 } } },
      { action: "edited", by: admin.userId, changes: { extraPhotos: { old: 1, new: 2 } } },
    ]);
  });

  it("works on an organiser's live event too, as the main photo does; only for an admin", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const member = await api.signUp();
    for (const [token, status] of [["", 401], [member.token, 403], [organiser.token, 403]] as const) {
      expect((await add(event.eventId, testPng(), { token })).status).toBe(status);
      expect((await remove(event.eventId, crypto.randomUUID(), token)).status).toBe(status);
    }
    expect((await read(event.eventId)).extraPhotos).toBeUndefined();
    expect((await add(event.eventId, testPng())).status).toBe(200);
  });

  it("makes a save from before it stale (409), as the main photo does", async () => {
    const event = await adminMadeLiveEvent();
    const added = await add(event.eventId, testPng());
    const patch = (expectedUpdatedAt: string) =>
      api.call(adminUpdateEvent, {
        token: admin.token,
        params: { eventId: event.eventId },
        method: "PATCH",
        body: { ...eventInput({ title: "Renamed" }), ticketTypes: FREE_TICKETS, ticketingMode: "sheltuh", expectedUpdatedAt },
      });
    expect((await patch(event.updatedAt)).status).toBe(409);
    expect((await patch(added.body.updatedAt)).status).toBe(200);
  });

  it(`stops at ${MAX_EVENT_EXTRA_PHOTOS} (409), makes room when one goes, and takes a retried upload once`, async () => {
    const event = await adminMadeLiveEvent();
    for (let i = 0; i < MAX_EVENT_EXTRA_PHOTOS; i++) expect((await add(event.eventId, testPng(i))).status).toBe(200);
    const full = await read(event.eventId);
    // The same image again: nothing added or logged.
    const retried = await add(event.eventId, testPng(0));
    expect([retried.status, retried.body.extraPhotos, retried.body.updatedAt]).toEqual([200, full.extraPhotos, full.updatedAt]);
    const refused = await add(event.eventId, testPng(99));
    expect(refused.status).toBe(409);
    expect(refused.body.fieldErrors.extraPhotos).toBeTruthy();
    expect((await remove(event.eventId, full.extraPhotos![0].photoId)).status).toBe(200);
    const again = await add(event.eventId, testPng(99));
    expect(again.body.extraPhotos.map((p: { photoId: string }) => p.photoId).slice(0, -1)).toEqual(
      full.extraPhotos!.slice(1).map((p) => p.photoId),
    );
  });

  it("the same photo with another description is refused in plain words (409), never quietly kept; with the same one, it's a retry", async () => {
    const event = await adminMadeLiveEvent();
    const first = await add(event.eventId, testPng(1), { description: "The crowd" });
    for (const description of ["The band", undefined]) {
      const refused = await add(event.eventId, testPng(1), { description });
      expect([refused.status, refused.body.fieldErrors]).toEqual([409, { extraPhotos: EXTRA_PHOTO_EXISTS }]);
    }
    expect((await add(event.eventId, testPng(1), { description: "The crowd" })).body).toEqual(first.body);
    // As the message says: the saved one removed, it goes in with the new description.
    await remove(event.eventId, first.body.extraPhotos[0].photoId);
    expect((await add(event.eventId, testPng(1), { description: "The band" })).body.extraPhotos).toMatchObject([{ description: "The band" }]);
  });

  it("refuses what the main photo refuses, under its own field, and a description with a link", async () => {
    const event = await adminMadeLiveEvent();
    const notImage = await add(event.eventId, new Uint8Array([1, 2, 3, 4]));
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(testPng());
    const tooBig = await add(event.eventId, big);
    const link = await add(event.eventId, testPng(), { description: "See https://example.com" });
    const long = await add(event.eventId, testPng(), { description: "x".repeat(101) });
    expect([notImage, tooBig, link, long].map((r) => [r.status, Object.keys(r.body.fieldErrors)])).toEqual([
      [400, ["extraPhotos"]],
      [413, ["extraPhotos"]],
      [400, ["extraPhotos"]],
      [400, ["extraPhotos"]],
    ]);
    expect((await add(crypto.randomUUID(), testPng())).status).toBe(404);
    expect((await add("nope", testPng())).status).toBe(404);
    expect((await read(event.eventId)).updatedAt).toBe(event.updatedAt);
  });

  it("stores the server's re-encode: no location or camera data", async () => {
    const event = await adminMadeLiveEvent();
    const input = await jpegWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const added = await add(event.eventId, new Uint8Array(input));
    const res = await view(event.eventId, added.body.extraPhotos[0].photoId);
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.format, meta.exif, meta.icc, meta.xmp]).toEqual(["jpeg", undefined, undefined, undefined]);
  });
});

describe("removing and reading extra photos", () => {
  it("removes one, logged, once; another event's photo isn't touched", async () => {
    const event = await adminMadeLiveEvent();
    const other = await publishedEvent(api, organiser, admin);
    const { photoId } = (await add(event.eventId, testPng())).body.extraPhotos[0];
    expect((await remove(other.eventId, photoId)).body.extraPhotos).toBeUndefined();
    expect((await view(event.eventId, photoId)).status).toBe(200);

    const removed = await remove(event.eventId, photoId);
    expect(removed.body.extraPhotos).toBeUndefined();
    expect(removed.body.moderationLog.at(-1)).toMatchObject({ action: "edited", changes: { extraPhotos: { old: 1, new: 0 } } });
    expect((await remove(event.eventId, photoId)).body.updatedAt).toBe(removed.body.updatedAt);
    expect((await publicEvent(event.slug)).extraPhotos).toBeUndefined();
    await expect(view(event.eventId, photoId)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("is public only while the event is live; then its organiser and admins only, never cached", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const { photoId } = (await add(event.eventId, testPng())).body.extraPhotos[0];
    const live = await view(event.eventId, photoId);
    expect([live.status, live.headers.get("cache-control"), live.headers.get("etag")]).toEqual([200, EVENT_IMAGE_CACHE, `"${photoId}"`]);
    const unchanged = await view(event.eventId, photoId, { "if-none-match": `W/"${photoId}"` });
    expect([unchanged.status, await unchanged.text()]).toEqual([304, ""]);

    await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: event.eventId }, method: "POST", body: {} });
    const stranger = await api.signUp();
    for (const headers of [{}, auth(stranger.token), { "if-none-match": "*" }]) {
      await expect(view(event.eventId, photoId, headers)).rejects.toMatchObject({ statusCode: 404 });
    }
    for (const token of [organiser.token, admin.token]) {
      const res = await view(event.eventId, photoId, auth(token));
      expect([res.status, res.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    }
  });

  it("goes with its event", async () => {
    const event = await adminMadeLiveEvent();
    await add(event.eventId, testPng());
    await api.db.query(`delete from public.events where id = $1`, [event.eventId]);
    expect(await api.db.query(`select 1 from private.event_extra_photos`)).toEqual([]);
  });
});

// Two sessions need a real server (PGlite is one connection): TEST_DATABASE_URL (CLAUDE.md, "Quality gates").
describe.skipIf(!process.env.TEST_DATABASE_URL)("two photos at once for the last place (real Postgres only)", () => {
  it("the second waits on the event row, then is refused: one added, one full", async () => {
    const event = await adminMadeLiveEvent();
    for (let i = 1; i < MAX_EVENT_EXTRA_PHOTOS; i++) expect((await add(event.eventId, testPng(i))).status).toBe(200);
    const addOn = (conn: postgres.Sql, n: number) =>
      conn.unsafe(`select private.admin_add_event_photo($1, $2, 'image/png', $3::bytea, null) as result`, [
        event.eventId,
        admin.userId,
        Buffer.from(testPng(n)),
      ]);
    const [one, two] = [postgres(serverUrl!, { max: 1, onnotice: () => {} }), postgres(serverUrl!, { max: 1, onnotice: () => {} })];
    try {
      const [{ pid }] = await two.unsafe("select pg_backend_pid() as pid");
      await one.unsafe("begin");
      expect((await addOn(one, 101))[0].result).toBe("added");
      const second = addOn(two, 102).execute();
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(
          `select wait_event_type from pg_stat_activity where pid = $1`,
          [pid],
        );
        if (row?.wait_event_type === "Lock") break;
        if (i > 200) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
      await one.unsafe("commit");
      expect((await second)[0].result).toBe("full");
    } finally {
      await one.end();
      await two.end();
    }
    expect((await read(event.eventId)).extraPhotos).toHaveLength(MAX_EVENT_EXTRA_PHOTOS);
  });
});
