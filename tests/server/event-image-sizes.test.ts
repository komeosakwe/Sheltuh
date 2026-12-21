import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_PHOTO_WIDTHS } from "@/lib/event-photo-sizes";
import type { Db } from "@/lib/server/db";
import { encodeEventImageSizes, encodeEventImageUpload } from "@/lib/server/event-image";
import { storeEventImageSizes } from "@/lib/server/event-image-sizes";
import { adminPutEventImage } from "@/lib/server/handlers/admin-authoring";
import { adminApproveEvent } from "@/lib/server/handlers/admin";
import { submitEventForReview } from "@/lib/server/handlers/events";
import {
  deleteEventImage,
  EVENT_IMAGE_CACHE,
  EVENT_IMAGE_SIZED_CACHE,
  EVENT_IMAGE_UNVERSIONED_CACHE,
  getEventImage,
  putEventImage,
} from "@/lib/server/handlers/event-images";
import { runHandler, type Handler } from "@/lib/server/route";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, setUpPayouts, signUpAdmin } from "./helpers/fixtures";
import { CAMERA_MAKE, CAMERA_SERIAL, orientedJpegWithGps } from "./helpers/images";
import { createTestDb } from "./helpers/test-db";

// Event photo sizes (docs/architecture.md, "Event photo sizes"): every upload
// is also stored as WebP copies at EVENT_PHOTO_WIDTHS, served at `&w=` under
// the photo's own access rule, cached for a year in the browser at the
// current version, and the photo itself stands in for any copy that's
// missing or was made from a photo since replaced.

const SITE = "https://sheltuh.test/api/test";

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let photo: Buffer;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
  // A 2400 × 1600 JPEG with some detail (a gradient), wider than every copy.
  const width = 2400;
  const height = 1600;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) pixels.set([x % 256, y % 256, (x + y) % 256], (y * width + x) * 3);
  }
  photo = await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  await setUpPayouts(api, organiser.organiserId);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function upload(handler: Handler<{ eventId: string }>, eventId: string, body: Uint8Array, token: string, db?: Db) {
  const req = new Request(SITE, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body: new Uint8Array(body) });
  return db ? runHandler(handler, req, { eventId }, { ...api.deps, db }) : api.send(handler, req, { eventId });
}

function get(eventId: string, query: string, options: { token?: string; headers?: Record<string, string> } = {}) {
  const req = new Request(`${SITE}${query}`, {
    headers: { ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...options.headers },
  });
  return runHandler(getEventImage, req, { eventId }, api.deps);
}

async function sizeRows(eventId: string) {
  return api.db.query<{ width: number; current: boolean; bytes: number }>(
    `select s.width, s.source_updated_at = i.updated_at as current, octet_length(s.data) as bytes
       from private.event_image_sizes s join public.event_images i on i.event_id = s.event_id
      where s.event_id = $1 order by s.width`,
    [eventId],
  );
}

async function stored(eventId: string): Promise<Buffer> {
  const [row] = await api.db.query<{ data: Uint8Array }>(`select data from public.event_images where event_id = $1`, [eventId]);
  return Buffer.from(row.data);
}

/** A published event with `photo` uploaded while it was a draft; its imageUrl's version. */
async function publishedWithPhoto(body: Uint8Array = photo) {
  const draft = await draftEvent(api, organiser);
  expect((await upload(putEventImage, draft.eventId, body, organiser.token)).status).toBe(200);
  const params = { eventId: draft.eventId };
  await api.call(submitEventForReview, { token: organiser.token, params, method: "POST" });
  const approved = await api.call(adminApproveEvent, { token: admin.token, params, method: "POST" });
  const imageUrl = approved.body.imageUrl as string;
  return { eventId: draft.eventId, imageUrl, version: new URL(imageUrl, SITE).searchParams.get("v")! };
}

describe("making the sizes", () => {
  it("an organiser's upload stores a WebP copy at every width, scaled down keeping its shape, with no metadata", async () => {
    const draft = await draftEvent(api, organiser);
    expect((await upload(putEventImage, draft.eventId, photo, organiser.token)).status).toBe(200);
    const rows = await sizeRows(draft.eventId);
    expect(rows.map((r) => [r.width, r.current])).toEqual(EVENT_PHOTO_WIDTHS.map((w) => [w, true]));

    const read = await get(draft.eventId, "?w=640", { token: organiser.token });
    expect([read.status, read.headers.get("content-type"), read.headers.get("cache-control")]).toEqual([
      200,
      "image/webp",
      "private, no-store",
    ]);
    const meta = await sharp(Buffer.from(await read.arrayBuffer())).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 640, 427]);
    expect([meta.exif, meta.icc, meta.xmp]).toEqual([undefined, undefined, undefined]);
  });

  it("never enlarges, applies the EXIF orientation and keeps nothing of the camera's", async () => {
    const draft = await draftEvent(api, organiser);
    // 120 × 80 stored sideways (orientation 6): 80 × 120 the right way up, smaller than every copy.
    expect((await upload(putEventImage, draft.eventId, await orientedJpegWithGps(), organiser.token)).status).toBe(200);
    for (const width of EVENT_PHOTO_WIDTHS) {
      const res = await get(draft.eventId, `?w=${width}`, { token: organiser.token });
      const bytes = Buffer.from(await res.arrayBuffer());
      const meta = await sharp(bytes).metadata();
      expect([width, meta.format, meta.width, meta.height, meta.orientation, meta.exif]).toEqual([width, "webp", 80, 120, undefined, undefined]);
      expect(bytes.includes(Buffer.from(CAMERA_MAKE))).toBe(false);
      expect(bytes.includes(Buffer.from(CAMERA_SERIAL))).toBe(false);
      // Red on top, blue below: turned the right way up.
      const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
      expect(data[0]).toBeGreaterThan(200);
      expect(data[data.length - 1]).toBeGreaterThan(200);
    }
  });

  it("an admin's upload stores the copies too", async () => {
    const { eventId } = await publishedWithPhoto();
    const before = await sizeRows(eventId);
    const res = await upload(adminPutEventImage, eventId, await orientedJpegWithGps(), admin.token);
    expect(res.status).toBe(200);
    const after = await sizeRows(eventId);
    expect(after.map((r) => [r.width, r.current])).toEqual(EVENT_PHOTO_WIDTHS.map((w) => [w, true]));
    expect(after.map((r) => r.bytes)).not.toEqual(before.map((r) => r.bytes));
  });

  it("an upload whose copies can't be saved still succeeds, and the photo stands in for them", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing: Db = {
      query: (text, params) =>
        text.includes("private.event_image_sizes") ? Promise.reject(new Error("boom")) : api.db.query(text, params),
    };
    const draft = await draftEvent(api, organiser);
    const res = await upload(putEventImage, draft.eventId, photo, organiser.token, failing);
    expect(res.status).toBe(200);
    expect(await sizeRows(draft.eventId)).toEqual([]);
    // Logged, without the event or anything of the photo.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain(draft.eventId);
    const read = await get(draft.eventId, "?w=320", { token: organiser.token });
    expect([read.status, read.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
    expect(Buffer.from(await read.arrayBuffer())).toEqual(await stored(draft.eventId));
  });

  it("copies made from a photo that was replaced meanwhile are never attached to the new one", async () => {
    const draft = await draftEvent(api, organiser);
    await upload(putEventImage, draft.eventId, photo, organiser.token);
    const oldBytes = await stored(draft.eventId);
    const oldSizes = await encodeEventImageSizes(oldBytes);
    await upload(putEventImage, draft.eventId, await orientedJpegWithGps(), organiser.token);
    const current = await sizeRows(draft.eventId);
    expect(await storeEventImageSizes(api.db, draft.eventId, oldBytes, oldSizes)).toBe(0);
    expect(await sizeRows(draft.eventId)).toEqual(current);
    // And for a photo that's gone: nothing written, no foreign key error.
    await api.call(deleteEventImage, { token: organiser.token, params: { eventId: draft.eventId }, method: "DELETE" });
    expect(await storeEventImageSizes(api.db, draft.eventId, oldBytes, oldSizes)).toBe(0);
  });

  it("the copies go with the photo", async () => {
    const draft = await draftEvent(api, organiser);
    await upload(putEventImage, draft.eventId, photo, organiser.token);
    await api.call(deleteEventImage, { token: organiser.token, params: { eventId: draft.eventId }, method: "DELETE" });
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.event_image_sizes`);
    expect(n).toBe(0);
  });

  it("encodeEventImageUpload gives every copy at most its width, and the stored photo as encodeEventImage does", async () => {
    const encoded = await encodeEventImageUpload(photo);
    expect(encoded.contentType).toBe("image/jpeg");
    for (const size of encoded.sizes) {
      const meta = await sharp(size.bytes).metadata();
      expect([meta.format, meta.width]).toEqual(["webp", size.width]);
    }
    expect(encoded.sizes.map((s) => s.width)).toEqual([...EVENT_PHOTO_WIDTHS]);
  });
});

describe("serving the sizes", () => {
  it("a published event's copy: public, a year in the browser and an hour at the CDN, its own ETag and a 304", async () => {
    const { eventId, version } = await publishedWithPhoto();
    expect(EVENT_IMAGE_SIZED_CACHE).toBe("public, max-age=31536000, s-maxage=3600, immutable");
    const res = await get(eventId, `?v=${version}&w=1280`);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("etag")]).toEqual([
      200,
      "image/webp",
      EVENT_IMAGE_SIZED_CACHE,
      `"${version}-w1280"`,
    ]);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.length).toBeLessThan((await stored(eventId)).length);
    expect((await sharp(body).metadata()).width).toBe(1280);

    // Its ETag (or `*`) is a 304 with the same headers; another width's, or the photo's own, isn't.
    for (const header of [`"${version}-w1280"`, `W/"${version}-w1280"`, "*"]) {
      const notModified = await get(eventId, `?v=${version}&w=1280`, { headers: { "if-none-match": header } });
      expect([header, notModified.status, notModified.headers.get("cache-control"), notModified.headers.get("etag")]).toEqual([
        header,
        304,
        EVENT_IMAGE_SIZED_CACHE,
        `"${version}-w1280"`,
      ]);
    }
    for (const header of [`"${version}-w640"`, `"${version}"`]) {
      expect((await get(eventId, `?v=${version}&w=1280`, { headers: { "if-none-match": header } })).status).toBe(200);
    }

    // Any other `v`: the current copy, for the browser only.
    const old = await get(eventId, `?v=${Number(version) - 1}&w=1280`);
    expect([old.status, old.headers.get("cache-control"), old.headers.get("content-type")]).toEqual([
      200,
      EVENT_IMAGE_UNVERSIONED_CACHE,
      "image/webp",
    ]);
    // The URL without `w` is unchanged: the photo as stored, an hour.
    const plain = await get(eventId, `?v=${version}`);
    expect([plain.headers.get("content-type"), plain.headers.get("cache-control"), plain.headers.get("etag")]).toEqual([
      "image/jpeg",
      EVENT_IMAGE_CACHE,
      `"${version}"`,
    ]);
  });

  it("an unpublished event's copies stay private: 404 to anyone but the owner or an admin, never cached", async () => {
    const { eventId, version } = await publishedWithPhoto();
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [eventId]);
    const stranger = await api.signUp();
    for (const token of [undefined, stranger.token]) {
      for (const headers of [{}, { "if-none-match": `"${version}-w640"` }, { "if-none-match": "*" }] as Record<string, string>[]) {
        expect((await get(eventId, `?v=${version}&w=640`, { token, headers })).status).toBe(404);
      }
    }
    for (const token of [organiser.token, admin.token]) {
      const res = await get(eventId, `?v=${version}&w=640`, { token });
      expect([res.status, res.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    }
  });

  it("refuses an unknown size (400 on w), whatever the event", async () => {
    const { eventId, version } = await publishedWithPhoto();
    for (const w of ["", "500", "0640", "640px", "1e3", "-640", "2048", "640.0"]) {
      const res = await get(eventId, `?v=${version}&w=${encodeURIComponent(w)}`);
      expect([w, res.status]).toEqual([w, 400]);
      expect((await res.json()).fieldErrors).toEqual({ w: "Use one of 320, 640, 1280, 1920." });
    }
    // A missing event is still a 404 first.
    expect((await get("not-a-uuid", "?w=500")).status).toBe(404);
  });

  it("a missing copy: the photo stands in, cached for an hour (not a year), with the photo's own ETag", async () => {
    const { eventId, version } = await publishedWithPhoto();
    await api.db.query(`delete from private.event_image_sizes where event_id = $1 and width = 640`, [eventId]);
    const res = await get(eventId, `?v=${version}&w=640`);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("etag")]).toEqual([
      200,
      "image/jpeg",
      EVENT_IMAGE_CACHE,
      `"${version}"`,
    ]);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(await stored(eventId));
    expect((await get(eventId, `?v=${version}&w=640`, { headers: { "if-none-match": `"${version}"` } })).status).toBe(304);
    // The other widths are still their copies.
    expect((await get(eventId, `?v=${version}&w=320`)).headers.get("content-type")).toBe("image/webp");
  });

  it("a copy made from an earlier photo is never served for the current one", async () => {
    const { eventId } = await publishedWithPhoto();
    // A writer that doesn't make copies (the app before sizes, the metadata backfill): new bytes, new version.
    const replacement = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#123456" } }).png().toBuffer();
    await api.db.query(
      `update public.event_images set data = $2, content_type = 'image/png', updated_at = updated_at + interval '2 seconds' where event_id = $1`,
      [eventId, replacement],
    );
    const [{ version }] = await api.db.query<{ version: string }>(
      `select floor(extract(epoch from updated_at))::bigint::text as version from public.event_images where event_id = $1`,
      [eventId],
    );
    for (const width of EVENT_PHOTO_WIDTHS) {
      const res = await get(eventId, `?v=${version}&w=${width}`);
      expect([width, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([width, "image/png", EVENT_IMAGE_CACHE]);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(replacement);
    }
  });
});
