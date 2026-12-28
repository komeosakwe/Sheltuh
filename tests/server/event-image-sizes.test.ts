import postgres from "postgres";
import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_PHOTO_WIDTHS } from "@/lib/event-photo-sizes";
import type { Db } from "@/lib/server/db";
import * as eventImage from "@/lib/server/event-image";
import { encodeEventImageSizes, encodeEventImageUpload } from "@/lib/server/event-image";
import { ON_DEMAND_UNSAVED_MS, resetEventImageSizesOnDemand, storeEventImageSizes } from "@/lib/server/event-image-sizes";
import { adminPutEventImage } from "@/lib/server/handlers/admin-authoring";
import { adminApproveEvent } from "@/lib/server/handlers/admin";
import { submitEventForReview } from "@/lib/server/handlers/events";
import {
  deleteEventImage,
  EVENT_IMAGE_CACHE,
  EVENT_IMAGE_REDIRECT_CACHE,
  EVENT_IMAGE_SIZED_CACHE,
  EVENT_IMAGE_STAND_IN_CACHE,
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
// the photo's own access rule, cached for a day in the browser at the
// current version, and the photo itself stands in for any copy that's
// missing or was made from a photo since replaced.

const SITE = "https://sheltuh.test/api/test";

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; organiserId: string };
let photo: Buffer;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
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
  resetEventImageSizesOnDemand();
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

  it("an admin's replacements never share a version, however quickly they follow each other", async () => {
    const { eventId, version } = await publishedWithPhoto();
    const versions = [version];
    for (const body of [await orientedJpegWithGps(), photo, await orientedJpegWithGps()]) {
      const res = await upload(adminPutEventImage, eventId, body, admin.token);
      expect(res.status).toBe(200);
      versions.push(new URL(res.body.imageUrl as string, SITE).searchParams.get("v")!);
    }
    // Each at least a whole second on from the one before (20261221000400_admin_event_image_version.sql).
    for (let i = 1; i < versions.length; i++) expect(Number(versions[i])).toBeGreaterThanOrEqual(Number(versions[i - 1]) + 1);
    // And the copies follow the current photo.
    expect((await sizeRows(eventId)).map((r) => r.current)).toEqual(EVENT_PHOTO_WIDTHS.map(() => true));
  });

  it("an upload whose copies can't be saved still succeeds, and they're made by the first request for one", async () => {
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
    expect([read.status, read.headers.get("content-type")]).toEqual([200, "image/webp"]);
    expect((await sizeRows(draft.eventId)).map((r) => r.current)).toEqual(EVENT_PHOTO_WIDTHS.map(() => true));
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

  it("caps a very tall image's copies at twice their width, keeping its shape", async () => {
    const tall = await sharp({ create: { width: 400, height: 4000, channels: 3, background: "#336699" } }).jpeg().toBuffer();
    const sizes = await encodeEventImageSizes(tall);
    const dims = await Promise.all(sizes.map(async (size) => {
      const meta = await sharp(size.bytes).metadata();
      return [size.width, meta.width, meta.height];
    }));
    // 320: inside 320 × 640, so 64 × 640; the wider boxes: inside w × 2w, so the photo's own 400 × 4000 never fits.
    expect(dims).toEqual([
      [320, 64, 640],
      [640, 128, 1280],
      [1280, 256, 2560],
      [1920, 384, 3840],
    ]);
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
  it("a published event's copy: public, a day in the browser and an hour at the CDN, its own ETag and a 304", async () => {
    const { eventId, version } = await publishedWithPhoto();
    // A day at most in a browser, an hour at the CDN, never `immutable`: a takedown ends everywhere within a day.
    expect(EVENT_IMAGE_SIZED_CACHE).toBe("public, max-age=86400, s-maxage=3600");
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

    // Any other `v`, or none: a redirect to the same size at the current one, never cached itself.
    for (const old of [`?v=${Number(version) - 1}&w=1280`, "?w=1280"]) {
      const res = await get(eventId, old);
      expect([old, res.status, res.headers.get("cache-control"), (await res.arrayBuffer()).byteLength]).toEqual([old, 307, EVENT_IMAGE_REDIRECT_CACHE, 0]);
      const location = new URL(res.headers.get("location")!, SITE);
      expect(location.pathname).toBe(`/api/events/${eventId}/image`);
      expect(Object.fromEntries(location.searchParams)).toEqual({ v: version, w: "1280" });
      const followed = await get(eventId, location.search);
      expect([followed.status, followed.headers.get("content-type"), followed.headers.get("cache-control")]).toEqual([
        200,
        "image/webp",
        EVENT_IMAGE_SIZED_CACHE,
      ]);
      // A browser that already holds this copy: a 304, its own only. The photo's own ETag isn't this copy's.
      const held = await get(eventId, old, { headers: { "if-none-match": `"${version}-w1280"` } });
      expect([held.status, held.headers.get("cache-control"), held.headers.get("etag")]).toEqual([
        304,
        EVENT_IMAGE_UNVERSIONED_CACHE,
        `"${version}-w1280"`,
      ]);
      expect((await get(eventId, old, { headers: { "if-none-match": `"${version}"` } })).status).toBe(307);
    }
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
      // Their 304 (the copy's ETag, or `*`) is never cacheable either.
      for (const header of [`"${version}-w640"`, "*"]) {
        const notModified = await get(eventId, `?v=${version}&w=640`, { token, headers: { "if-none-match": header } });
        expect([header, notModified.status, notModified.headers.get("cache-control"), notModified.headers.get("etag")]).toEqual([
          header,
          304,
          "private, no-store",
          `"${version}-w640"`,
        ]);
      }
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

  it("a missing copy is made on the first request, with every other width, stored, and served as the copy", async () => {
    const { eventId, version } = await publishedWithPhoto();
    // A photo stored before copies were made: none at all.
    await api.db.query(`delete from private.event_image_sizes where event_id = $1`, [eventId]);
    const res = await get(eventId, `?v=${version}&w=640`);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("etag")]).toEqual([
      200,
      "image/webp",
      EVENT_IMAGE_SIZED_CACHE,
      `"${version}-w640"`,
    ]);
    const bytes = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif, meta.icc]).toEqual(["webp", 640, 427, undefined, undefined]);
    // Stored, all four, for the photo's current version: the next request is a plain read of the same bytes.
    expect((await sizeRows(eventId)).map((row) => [row.width, row.current])).toEqual(EVENT_PHOTO_WIDTHS.map((w) => [w, true]));
    const encode = vi.spyOn(eventImage, "encodeEventImageSizesOnDemand");
    const again = await get(eventId, `?v=${version}&w=640`);
    expect(Buffer.from(await again.arrayBuffer())).toEqual(bytes);
    expect((await get(eventId, `?v=${version}&w=320`)).headers.get("content-type")).toBe("image/webp");
    expect(encode).not.toHaveBeenCalled();
    expect((await get(eventId, `?v=${version}&w=640`, { headers: { "if-none-match": `"${version}-w640"` } })).status).toBe(304);
    // The photo itself is untouched, and so is its version.
    expect((await get(eventId, `?v=${version}`)).headers.get("content-type")).toBe("image/jpeg");
  });

  it("several requests for a photo without copies decode it once", async () => {
    const { eventId, version } = await publishedWithPhoto();
    await api.db.query(`delete from private.event_image_sizes where event_id = $1`, [eventId]);
    const encode = vi.spyOn(eventImage, "encodeEventImageSizesOnDemand");
    const answers = await Promise.all(EVENT_PHOTO_WIDTHS.map((width) => get(eventId, `?v=${version}&w=${width}`)));
    expect(answers.map((res) => res.headers.get("content-type"))).toEqual(EVENT_PHOTO_WIDTHS.map(() => "image/webp"));
    expect(encode.mock.calls.length).toBe(1);
  });

  it("an unpublished photo's copies are made only for someone who may read it", async () => {
    const draft = await draftEvent(api, organiser);
    expect((await upload(putEventImage, draft.eventId, photo, organiser.token)).status).toBe(200);
    await api.db.query(`delete from private.event_image_sizes where event_id = $1`, [draft.eventId]);
    const encode = vi.spyOn(eventImage, "encodeEventImageSizesOnDemand");
    expect((await get(draft.eventId, "?w=640")).status).toBe(404);
    expect(encode).not.toHaveBeenCalled();
    expect(await sizeRows(draft.eventId)).toEqual([]);
    const res = await get(draft.eventId, "?w=640", { token: organiser.token });
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([200, "image/webp", "private, no-store"]);
  });

  it("while the on-demand queue is full the photo stands in, cached for seconds (not the hour), with the photo's own ETag", async () => {
    const { eventId, version } = await publishedWithPhoto();
    await api.db.query(`delete from private.event_image_sizes where event_id = $1 and width = 640`, [eventId]);
    // The on-demand queue is full right now: nothing fails, and nothing is remembered against the photo.
    const encode = vi.spyOn(eventImage, "encodeEventImageSizesOnDemand").mockResolvedValueOnce({ sizes: null, busy: true });
    const res = await get(eventId, `?v=${version}&w=640`);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("etag")]).toEqual([
      200,
      "image/jpeg",
      EVENT_IMAGE_STAND_IN_CACHE,
      `"${version}"`,
    ]);
    expect(EVENT_IMAGE_STAND_IN_CACHE).toBe("public, max-age=0, s-maxage=30");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(await stored(eventId));
    // A browser that holds the photo for this URL is told so without the bytes (and without a decode).
    expect((await get(eventId, `?v=${version}&w=640`, { headers: { "if-none-match": `"${version}"` } })).status).toBe(304);
    expect(encode).toHaveBeenCalledTimes(1);
    // The other widths are still their copies; and the next request makes the missing one.
    expect((await get(eventId, `?v=${version}&w=320`)).headers.get("content-type")).toBe("image/webp");
    expect((await get(eventId, `?v=${version}&w=640`)).headers.get("content-type")).toBe("image/webp");
  });

  it("copies that can't be saved are served to that request, then not made again for a minute: the photo stands in, briefly cached", async () => {
    const { eventId, version } = await publishedWithPhoto();
    await api.db.query(`delete from private.event_image_sizes where event_id = $1`, [eventId]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const encode = vi.spyOn(eventImage, "encodeEventImageSizesOnDemand");
    // A database that reads but can't write the copies (read-only, or failing).
    const readOnly: Db = {
      query: (text, params) =>
        text.trimStart().startsWith("insert into private.event_image_sizes") ? Promise.reject(new Error("read-only")) : api.db.query(text, params),
    };
    const read = (width: number) =>
      runHandler(getEventImage, new Request(`${SITE}?v=${version}&w=${width}`), { eventId }, { ...api.deps, db: readOnly });
    const first = await read(640);
    expect([first.headers.get("content-type"), first.headers.get("cache-control")]).toEqual(["image/webp", EVENT_IMAGE_SIZED_CACHE]);
    expect(warn).toHaveBeenCalledTimes(1);
    // The next requests don't decode it again: the photo stands in, for half a minute at the CDN.
    for (const width of [640, 1280]) {
      const res = await read(width);
      expect([res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual(["image/jpeg", EVENT_IMAGE_STAND_IN_CACHE]);
    }
    expect(encode).toHaveBeenCalledTimes(1);
    expect(await sizeRows(eventId)).toEqual([]);
    // A minute on, they're made again (and saved, the database being back).
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ON_DEMAND_UNSAVED_MS + 1 });
    try {
      const later = await get(eventId, `?v=${version}&w=640`);
      expect(later.headers.get("content-type")).toBe("image/webp");
    } finally {
      vi.useRealTimers();
    }
    expect(encode).toHaveBeenCalledTimes(2);
    expect((await sizeRows(eventId)).map((r) => r.current)).toEqual(EVENT_PHOTO_WIDTHS.map(() => true));
  });

  it("a photo that can't have copies (animated, or it doesn't decode) is served as stored and decoded only once", async () => {
    const { eventId } = await publishedWithPhoto();
    // An APNG stored before uploads were re-encoded: a PNG with an acTL chunk before its image data.
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#804020" } }).png().toBuffer();
    const actl = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from("acTL"), Buffer.alloc(8), Buffer.alloc(4)]);
    const apng = Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)]);
    expect(await eventImage.isAnimatedEventImage(apng)).toBe(true);
    expect(await eventImage.isAnimatedEventImage(png)).toBe(false);
    expect(await eventImage.isAnimatedEventImage(photo)).toBe(false);
    await api.db.query(
      `update public.event_images set data = $2, content_type = 'image/png', updated_at = updated_at + interval '2 seconds' where event_id = $1`,
      [eventId, apng],
    );
    const [{ version }] = await api.db.query<{ version: string }>(
      `select floor(extract(epoch from updated_at))::bigint::text as version from public.event_images where event_id = $1`,
      [eventId],
    );
    const encode = vi.spyOn(eventImage, "encodeEventImageSizesOnDemand");
    for (const width of [640, 640, 1280]) {
      const res = await get(eventId, `?v=${version}&w=${width}`);
      expect([res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual(["image/png", EVENT_IMAGE_CACHE]);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(apng);
    }
    expect(encode).toHaveBeenCalledTimes(1);
    expect((await sizeRows(eventId)).filter((row) => row.current)).toEqual([]);
  });

  it("a copy whose source version isn't the photo's is never served, even with the photo's own bytes", async () => {
    const { eventId, version } = await publishedWithPhoto();
    // Same bytes, same photo version: only the copy's recorded source differs (the read's
    // `s.source_updated_at = i.updated_at`), by less than the whole-second `v`.
    await api.db.query(
      `update private.event_image_sizes set source_updated_at = source_updated_at - interval '1 millisecond' where event_id = $1 and width = 640`,
      [eventId],
    );
    const [{ data: stale }] = await api.db.query<{ data: Uint8Array }>(
      `update private.event_image_sizes set data = $2 where event_id = $1 and width = 640 returning data`,
      [eventId, await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ff0000" } }).webp().toBuffer()],
    );
    // Its own ETag isn't a 304 (the copy isn't the photo's), and the stale copy is never the answer: a copy is
    // made again from the photo itself, and replaces it.
    const res = await get(eventId, `?v=${version}&w=640`, { headers: { "if-none-match": `"${version}-w640"` } });
    expect([res.status, res.headers.get("content-type"), res.headers.get("etag")]).toEqual([200, "image/webp", `"${version}-w640"`]);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes).not.toEqual(Buffer.from(stale));
    expect((await sharp(bytes).metadata()).width).toBe(640);
    expect((await sizeRows(eventId)).map((row) => row.current)).toEqual([true, true, true, true]);
    // The copy whose source still matched is served as it was.
    expect((await get(eventId, `?v=${version}&w=1280`)).headers.get("content-type")).toBe("image/webp");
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
    // Each width is a copy of the replacement (300 × 200, never enlarged), not of the photo it replaced (2400 × 1600).
    for (const width of EVENT_PHOTO_WIDTHS) {
      const res = await get(eventId, `?v=${version}&w=${width}`);
      expect([width, res.headers.get("content-type"), res.headers.get("cache-control")]).toEqual([width, "image/webp", EVENT_IMAGE_SIZED_CACHE]);
      const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
      expect([meta.width, meta.height]).toEqual([300, 200]);
    }
    expect((await sizeRows(eventId)).map((row) => row.current)).toEqual([true, true, true, true]);
  });
});

// ---------------------------------------------------------------------------
// The copy writer's lock (storeEventImageSizes: the image row `for share`)
// against a replacement and a removal: two sessions need a real server
// (PGlite is one connection). Run with TEST_DATABASE_URL.
// ---------------------------------------------------------------------------

describe.skipIf(!process.env.TEST_DATABASE_URL)("copies racing a replacement or removal (real Postgres only)", () => {
  async function waitUntilBlocked(conn: postgres.Sql) {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid");
    return async () => {
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]);
        if (row?.wait_event_type === "Lock") return;
        if (i > 200) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
  }

  const asDb = (conn: postgres.Sql): Db => ({
    query: async <T>(text: string, params: unknown[] = []) =>
      (await conn.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[],
  });

  /** The organiser's replacement (event-images.ts putEventImage's statement), on a connection of its own. */
  const replace = (conn: postgres.Sql, eventId: string, bytes: Buffer) =>
    conn.unsafe(
      `insert into public.event_images (event_id, content_type, data)
       select e.id, 'image/jpeg', $2::bytea from public.events e
        where e.id = $1 and e.status in ('draft', 'rejected')
          for no key update of e
       on conflict (event_id) do update set content_type = excluded.content_type, data = excluded.data, updated_at = now()
       returning event_id`,
      [eventId, bytes],
    );

  it("a replacement under way: the old photo's copies wait for it, then write nothing", async () => {
    const draft = await draftEvent(api, organiser);
    await upload(putEventImage, draft.eventId, photo, organiser.token);
    const oldBytes = await stored(draft.eventId);
    const oldSizes = await encodeEventImageSizes(oldBytes);
    const current = await sizeRows(draft.eventId);
    const [one, two] = [postgres(serverUrl!, { max: 1, onnotice: () => {} }), postgres(serverUrl!, { max: 1, onnotice: () => {} })];
    try {
      await one.unsafe("begin");
      await replace(one, draft.eventId, await orientedJpegWithGps());
      const blocked = await waitUntilBlocked(two);
      const pending = storeEventImageSizes(asDb(two), draft.eventId, oldBytes, oldSizes);
      await blocked();
      await one.unsafe("commit");
      expect(await pending).toBe(0);
      // Untouched: still the old photo's copies (now stale, so never served), not overwritten with anything.
      expect((await sizeRows(draft.eventId)).map((r) => [r.width, r.bytes])).toEqual(current.map((r) => [r.width, r.bytes]));
    } finally {
      await one.end();
      await two.end();
    }
  });

  it("copies being written: a replacement waits for them, so they can't land after the new photo's", async () => {
    const draft = await draftEvent(api, organiser);
    await upload(putEventImage, draft.eventId, photo, organiser.token);
    const oldBytes = await stored(draft.eventId);
    const oldSizes = await encodeEventImageSizes(oldBytes);
    const [one, two] = [postgres(serverUrl!, { max: 1, onnotice: () => {} }), postgres(serverUrl!, { max: 1, onnotice: () => {} })];
    try {
      await one.unsafe("begin");
      expect(await storeEventImageSizes(asDb(one), draft.eventId, oldBytes, oldSizes)).toBe(EVENT_PHOTO_WIDTHS.length);
      const blocked = await waitUntilBlocked(two);
      const pending = replace(two, draft.eventId, await orientedJpegWithGps()).execute();
      await blocked();
      await one.unsafe("commit");
      expect(await pending).toHaveLength(1);
      // The replacement committed after the old copies, so they are stale: never served for the new photo.
      expect((await sizeRows(draft.eventId)).map((r) => r.current)).toEqual(EVENT_PHOTO_WIDTHS.map(() => false));
    } finally {
      await one.end();
      await two.end();
    }
  });

  it("a removal waits for copies being written, then takes them with the photo (no deadlock)", async () => {
    const draft = await draftEvent(api, organiser);
    await upload(putEventImage, draft.eventId, photo, organiser.token);
    const oldBytes = await stored(draft.eventId);
    const oldSizes = await encodeEventImageSizes(oldBytes);
    const [one, two] = [postgres(serverUrl!, { max: 1, onnotice: () => {} }), postgres(serverUrl!, { max: 1, onnotice: () => {} })];
    try {
      await one.unsafe("begin");
      await storeEventImageSizes(asDb(one), draft.eventId, oldBytes, oldSizes);
      const blocked = await waitUntilBlocked(two);
      const pending = two
        .unsafe(
          `with e as (select e.id from public.events e where e.id = $1 for no key update)
           delete from public.event_images i using e where i.event_id = e.id returning i.event_id`,
          [draft.eventId],
        )
        .execute();
      await blocked();
      await one.unsafe("commit");
      expect(await pending).toHaveLength(1);
      expect(await sizeRows(draft.eventId)).toEqual([]);
    } finally {
      await one.end();
      await two.end();
    }
  });
});
