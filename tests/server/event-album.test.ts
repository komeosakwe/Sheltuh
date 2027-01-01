import sharp from "sharp";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_ALBUM_MAX_UPLOAD_BYTES, EVENT_ALBUM_MEMBER_PHOTO_CAP, EVENT_ALBUM_URL_LIFETIME_SECONDS } from "@/lib/event-album-rules";
import { EVENT_MEDIA_KEEP_DAYS } from "@/lib/event-chat-rules";
import { ALBUM_IMAGE_MESSAGES, ALBUM_THUMB_MAX_BYTES } from "@/lib/server/album-image";
import { drainEventMediaDeletions, runEventMediaDeletions } from "@/lib/server/event-media-deletions";
import { createBlock } from "@/lib/server/handlers/blocks";
import {
  addAlbumPhoto,
  adminDownloadAlbumPhoto,
  adminGetEventAlbum,
  createAlbumUpload,
  deleteAlbumPhoto,
  downloadAlbumPhoto,
  getEventAlbum,
  hideAlbumPhoto,
  removeAlbumPhoto,
  setEventAlbumSettings,
  unhideAlbumPhoto,
} from "@/lib/server/handlers/event-album";
import { adminSetEventChatLock, getEventChat, joinEventChat, leaveEventChat, setEventChatSettings } from "@/lib/server/handlers/event-chat";
import { adminGetReport, adminGetReportPhoto, adminResolveReport, createReport } from "@/lib/server/handlers/reports";
import type { EventRecord } from "@/lib/server/types";
import { FAKE_R2_ENV, FAKE_R2_ORIGIN } from "./helpers/fake-r2";
import { TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { CAMERA_MAKE, CAMERA_SERIAL, jpegWithGps, testPng } from "./helpers/images";
import { member, suspend, type Member } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";

/**
 * The event album, slice 2 of event chat (docs/architecture.md, "Event album";
 * supabase/migrations/20270108000000_event_album.sql): switches, who can add
 * and see photos, the upload / claim / re-encode pipeline against an
 * in-memory R2 (tests/server/helpers/fake-r2.ts, the real client and
 * signing), caps, moderation, reports, blocks, the deletion queue and
 * retention.
 */

const MIGRATION = "20270108000000_event_album.sql";

type Account = { token: string; userId: string };

let api: TestApi;
let reset: () => Promise<void>;
let admin: Account;
let organiser: Account & { organiserId: string };
let event: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_EVENT_CHAT", "1");
  vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "1");
  vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM", "1");
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin);
  await setTimes("-1 hour", "2 hours");
  const on = await api.call(setEventChatSettings, { token: organiser.token, params: params(), body: { enabled: true }, method: "PUT" });
  expect(on.status).toBe(200);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type E = { eventId: string };
const params = (e: E = event) => ({ eventId: e.eventId });

async function setTimes(startsIn: string, endsIn: string, e: E = event) {
  await api.db.query(`update public.events set starts_at = now() + $2::interval, ends_at = now() + $3::interval where id = $1`, [
    e.eventId,
    startsIn,
    endsIn,
  ]);
}

/** A member with a paid ticket, in the chat. */
async function inChat(options: Parameters<typeof member>[1] = {}): Promise<Member & { chatMemberId: string }> {
  const m = await member(api, options);
  await insertOrder(api, event, m.email);
  return { ...m, chatMemberId: await joined(m) };
}

async function joined(m: Account): Promise<string> {
  const res = await api.call(joinEventChat, { token: m.token, params: params(), body: { acceptRules: true }, method: "PUT" });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.me.chatMemberId as string;
}

/** A solid-colour JPEG, different for each `n`. */
async function photoBytes(n = 0, size = { width: 64, height: 48 }): Promise<Buffer> {
  return sharp({ create: { ...size, channels: 3, background: { r: (n * 37) % 256, g: (n * 91) % 256, b: 120 } } })
    .jpeg()
    .toBuffer();
}

const ask = (m: Account, body: unknown = { contentType: "image/jpeg", sizeBytes: 1000 }) =>
  api.call(createAlbumUpload, { token: m.token, params: params(), body, method: "POST" });
const add = (m: Account, uploadId: string, extra: Record<string, unknown> = {}) =>
  api.call(addAlbumPhoto, { token: m.token, params: params(), body: { uploadId, ...extra }, method: "POST" });
const album = (m: Account, query: Record<string, string> = {}) => api.call(getEventAlbum, { token: m.token, params: params(), query });
const hide = (m: Account, photoId: string) =>
  api.call(hideAlbumPhoto, { token: m.token, params: { ...params(), photoId }, body: {}, method: "POST" });
const unhide = (m: Account, photoId: string) =>
  api.call(unhideAlbumPhoto, { token: m.token, params: { ...params(), photoId }, body: {}, method: "POST" });
const albumSettings = (m: Account, enabled: boolean) =>
  api.call(setEventAlbumSettings, { token: m.token, params: params(), body: { enabled }, method: "PUT" });
const report = (m: Account, albumPhotoId: string, reason = "harassment") =>
  api.call(createReport, { token: m.token, body: { albumPhotoId, reason }, method: "POST" });

/** Where an upload URL writes: the key inside the bucket. */
function stagedKeyOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(`/${FAKE_R2_ENV.R2_BUCKET}/`.length));
}

/** Asks for an upload, "PUTs" `bytes` to it and adds it: the add's response. */
async function upload(m: Account, bytes: Uint8Array, extra: Record<string, unknown> = {}, contentType = "image/jpeg") {
  const asked = await ask(m, { contentType, sizeBytes: bytes.length });
  expect(asked.status, JSON.stringify(asked.body)).toBe(201);
  api.r2.upload(stagedKeyOf(asked.body.url), bytes, contentType);
  const res = await add(m, asked.body.uploadId, extra);
  return Object.assign(res, { uploadId: asked.body.uploadId as string, stagedKey: stagedKeyOf(asked.body.url) });
}

/** Uploads and expects it to work: the photo. */
async function added(m: Account, n = 0, extra: Record<string, unknown> = {}) {
  const res = await upload(m, await photoBytes(n), extra);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { photoId: string; seq: number; thumbUrl: string; fullUrl: string; downloadUrl: string };
}

const ids = async (m: Account, query: Record<string, string> = {}) => {
  const res = await album(m, query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body.items as { photoId: string }[]).map((i) => i.photoId);
};

/** `n` photo rows for `m` (already in the chat), straight into the table, numbered as the API numbers them. */
async function seedPhotos(m: Account, n: number) {
  await api.db.query(
    `with c as (update private.event_chats set photo_last_seq = photo_last_seq + $3 where event_id = $1 returning photo_last_seq - $3 as base)
     insert into private.event_photos (id, event_id, seq, uploader_id, sha256, width, height, full_bytes, thumb_bytes)
     select gen_random_uuid(), $1, c.base + g, $2, sha256(convert_to($4 || g::text, 'UTF8')), 10, 10, 100, 10
       from c, generate_series(1, $3::int) g`,
    [event.eventId, m.userId, n, `${m.userId}-${crypto.randomUUID()}-`],
  );
}

const queued = async () =>
  (await api.db.query<{ object_key: string }>(`select object_key from private.event_media_deletions order by object_key`)).map((r) => r.object_key);

describe("switches, storage and the migration", () => {
  it("viewing off: 503 event_album_off for reading and adding; the chat's state has no album", async () => {
    const m = await inChat();
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "0");
    for (const res of [await album(m), await ask(m), await add(m, crypto.randomUUID())]) {
      expect([res.status, res.body.code]).toEqual([503, "event_album_off"]);
    }
    const state = await api.call(getEventChat, { token: m.token, params: params() });
    expect(state.status).toBe(200);
    expect(state.body.album).toBeUndefined();
  });

  it("uploads off: 503 album_uploads_off for adding, reading still works", async () => {
    const m = await inChat();
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM", "0");
    for (const res of [await ask(m), await add(m, crypto.randomUUID())]) {
      expect([res.status, res.body.code]).toEqual([503, "album_uploads_off"]);
    }
    expect((await album(m)).status).toBe(200);
  });

  it("without R2 configured: 503 album_storage_unavailable", async () => {
    const m = await inChat();
    api.albumStorage = undefined;
    for (const res of [await album(m), await ask(m)]) expect([res.status, res.body.code]).toEqual([503, "album_storage_unavailable"]);
  });

  it("before the migration: 503 event_album_unavailable, photo reports too; the chat works without an album", async () => {
    const early = await createTestDb({ without: MIGRATION });
    const earlyApi = new TestApi(early.db);
    const a = await signUpAdmin(earlyApi);
    const o = await approvedOrganiser(earlyApi, a);
    const e = await publishedEvent(earlyApi, o, a);
    await earlyApi.db.query(`update public.events set starts_at = now() - interval '1 hour', ends_at = now() + interval '2 hours' where id = $1`, [
      e.eventId,
    ]);
    await earlyApi.call(setEventChatSettings, { token: o.token, params: { eventId: e.eventId }, body: { enabled: true }, method: "PUT" });
    const m = await member(earlyApi);
    await insertOrder(earlyApi, e, m.email);
    const joinedEarly = await earlyApi.call(joinEventChat, { token: m.token, params: { eventId: e.eventId }, body: { acceptRules: true }, method: "PUT" });
    expect(joinedEarly.status).toBe(200);
    expect(joinedEarly.body.album).toBeUndefined();
    const p = { eventId: e.eventId };
    const calls = [
      await earlyApi.call(getEventAlbum, { token: m.token, params: p }),
      await earlyApi.call(createAlbumUpload, { token: m.token, params: p, body: { contentType: "image/jpeg", sizeBytes: 10 }, method: "POST" }),
      await earlyApi.call(setEventAlbumSettings, { token: o.token, params: p, body: { enabled: false }, method: "PUT" }),
      await earlyApi.call(createReport, { token: m.token, body: { albumPhotoId: crypto.randomUUID(), reason: "spam" }, method: "POST" }),
    ];
    for (const res of calls) expect([res.status, res.body.code]).toEqual([503, "event_album_unavailable"]);
    // The cron's step skips it.
    expect(await runEventMediaDeletions(earlyApi.deps)).toBeUndefined();
  });
});

describe("adding photos", () => {
  it("asks, uploads and adds: re-encoded without any metadata, both sizes written, the staged upload deleted", async () => {
    const m = await inChat({ displayName: "Ada" });
    const original = await jpegWithGps();
    const res = await upload(m, original, { caption: "  Front  row\nat last " });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const photo = res.body;
    expect(photo).toMatchObject({
      photoId: res.uploadId,
      seq: 1,
      width: 900,
      height: 600,
      caption: "Front row at last",
      uploader: { displayName: "Ada", isHost: false, chatMemberId: m.chatMemberId },
      fromYou: true,
      downloadUrl: `/api/events/${event.eventId}/album/${res.uploadId}/download`,
    });
    expect(photo.hidden).toBeUndefined();
    expect(JSON.stringify(photo)).not.toContain(m.userId);

    const full = api.r2.objects.get(`p/${event.eventId}/${photo.photoId}/full.jpg`)!;
    const thumb = api.r2.objects.get(`p/${event.eventId}/${photo.photoId}/thumb.webp`)!;
    expect(full.contentType).toBe("image/jpeg");
    expect(thumb.contentType).toBe("image/webp");
    expect(full.cacheControl).toBe("private, max-age=86400, immutable");
    const fullMeta = await sharp(full.bytes).metadata();
    expect([fullMeta.format, fullMeta.exif, fullMeta.icc, fullMeta.xmp]).toEqual(["jpeg", undefined, undefined, undefined]);
    const thumbMeta = await sharp(thumb.bytes).metadata();
    expect([thumbMeta.format, Math.max(thumbMeta.width!, thumbMeta.height!)]).toEqual(["webp", 480]);
    expect(thumb.bytes.length).toBeLessThanOrEqual(ALBUM_THUMB_MAX_BYTES);
    for (const bytes of [full.bytes, thumb.bytes]) {
      const text = Buffer.from(bytes).toString("latin1");
      expect(text).not.toContain(CAMERA_MAKE);
      expect(text).not.toContain(CAMERA_SERIAL);
      expect(text).not.toContain("Exif");
    }

    // The staged upload goes once the response is sent.
    expect(api.r2.objects.has(res.stagedKey)).toBe(true);
    await api.runDeferred();
    expect(api.r2.objects.has(res.stagedKey)).toBe(false);
    expect(res.stagedKey).toBe(`staged/${event.eventId}/${m.userId}/${res.uploadId}`);
  });

  it("fits big photos inside 2048 px, never enlarges small ones", async () => {
    const m = await inChat();
    const big = await upload(m, await photoBytes(1, { width: 3000, height: 1000 }));
    expect([big.status, big.body.width, big.body.height]).toEqual([201, 2048, 683]);
    const small = await upload(m, await photoBytes(2));
    expect([small.body.width, small.body.height]).toEqual([64, 48]);
  });

  it("a retry of the same upload gets the photo back (200); the same image again is the one already there", async () => {
    const m = await inChat();
    const bytes = await photoBytes(3);
    const first = await upload(m, bytes);
    expect(first.status).toBe(201);
    const retry = await add(m, first.uploadId);
    expect([retry.status, retry.body.photoId]).toEqual([200, first.body.photoId]);
    const again = await upload(m, bytes);
    expect([again.status, again.body.photoId]).toEqual([200, first.body.photoId]);
    await api.runDeferred();
    expect(api.r2.keys("p/")).toHaveLength(2);
    expect(api.r2.keys("staged/")).toEqual([]);
    expect(await ids(m)).toEqual([first.body.photoId]);
  });

  it("the same image from two members is two photos (dedupe is per member)", async () => {
    const a = await inChat();
    const b = await inChat();
    const bytes = await photoBytes(4);
    const one = await upload(a, bytes);
    const two = await upload(b, bytes);
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(one.body.photoId).not.toBe(two.body.photoId);
  });

  it("the upload URL is signed for the type and exact size, for 15 minutes, into this member's staged folder", async () => {
    const m = await inChat();
    const res = await ask(m, { contentType: "image/png", sizeBytes: 4321 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ headers: { "content-type": "image/png" }, maxBytes: EVENT_ALBUM_MAX_UPLOAD_BYTES });
    const url = new URL(res.body.url);
    expect(url.origin).toBe(FAKE_R2_ORIGIN);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(stagedKeyOf(res.body.url)).toBe(`staged/${event.eventId}/${m.userId}/${res.body.uploadId}`);
  });

  it("validates: type, size (413 past 8 MB), caption, unknown fields", async () => {
    const m = await inChat();
    expect((await ask(m, { contentType: "image/heic", sizeBytes: 10 })).body.fieldErrors).toHaveProperty("contentType");
    expect((await ask(m, { contentType: "image/jpeg", sizeBytes: 0 })).status).toBe(400);
    expect((await ask(m, { contentType: "image/jpeg", sizeBytes: EVENT_ALBUM_MAX_UPLOAD_BYTES + 1 })).status).toBe(413);
    expect((await ask(m, { contentType: "image/jpeg", sizeBytes: 10, key: "staged/x" })).status).toBe(400);
    const link = await upload(m, await photoBytes(5), { caption: "see example.com" });
    expect([link.status, link.body.fieldErrors?.caption]).toEqual([400, "Captions can't include links."]);
    expect((await add(m, "not-a-uuid")).status).toBe(400);
  });

  it("refuses HEIC, GIF, animated and non-images (400 unsupported_photo), and the upload can't be used again", async () => {
    const m = await inChat();
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(40)]);
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(40)]);
    const png = Buffer.from(testPng());
    // An APNG: an acTL chunk before the image data.
    const acTL = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from("acTL"), Buffer.alloc(8), Buffer.alloc(4)]);
    const apng = Buffer.concat([png.subarray(0, 33), acTL, png.subarray(33)]);
    const cases: [Buffer, string, string][] = [
      [heic, "image/jpeg", ALBUM_IMAGE_MESSAGES.heic],
      [gif, "image/jpeg", ALBUM_IMAGE_MESSAGES.gif],
      [apng, "image/png", ALBUM_IMAGE_MESSAGES.animated],
      [Buffer.from("just some text, not a photo at all"), "image/jpeg", ALBUM_IMAGE_MESSAGES.unsupported],
    ];
    for (const [bytes, type, message] of cases) {
      const res = await upload(m, bytes, {}, type);
      expect([res.status, res.body.code, res.body.fieldErrors?.photo]).toEqual([400, "unsupported_photo", message]);
      expect((await add(m, res.uploadId)).status).toBe(410);
    }
    await api.runDeferred();
    expect(api.r2.keys()).toEqual([]);
  });

  it("refuses an image over 24 megapixels", async () => {
    const m = await inChat();
    const huge = await sharp({ create: { width: 6000, height: 4100, channels: 3, background: "#fff" } }).png().toBuffer();
    const res = await upload(m, huge, {}, "image/png");
    expect([res.status, res.body.code]).toEqual([400, "unsupported_photo"]);
  });

  it("a file bigger than it was signed for is refused (413)", async () => {
    const m = await inChat();
    const asked = await ask(m, { contentType: "image/jpeg", sizeBytes: 100 });
    api.r2.upload(stagedKeyOf(asked.body.url), await photoBytes(6));
    expect((await add(m, asked.body.uploadId)).status).toBe(413);
  });

  it("not uploaded yet: 409 upload_not_received, and the same upload works once it's there", async () => {
    const m = await inChat();
    const bytes = await photoBytes(7);
    const asked = await ask(m, { contentType: "image/jpeg", sizeBytes: bytes.length });
    const early = await add(m, asked.body.uploadId);
    expect([early.status, early.body.code]).toEqual([409, "upload_not_received"]);
    api.r2.upload(stagedKeyOf(asked.body.url), bytes);
    expect((await add(m, asked.body.uploadId)).status).toBe(201);
  });

  it("storage down while adding: 503, and the same upload can be added once it's back", async () => {
    const m = await inChat();
    const bytes = await photoBytes(8);
    const asked = await ask(m, { contentType: "image/jpeg", sizeBytes: bytes.length });
    api.r2.upload(stagedKeyOf(asked.body.url), bytes);
    api.r2.failing.add("put");
    expect((await add(m, asked.body.uploadId)).body.code).toBe("album_storage_unavailable");
    api.r2.failing.clear();
    expect((await add(m, asked.body.uploadId)).status).toBe(201);
  });

  it("someone else's upload id, or one over an hour old, is 410", async () => {
    const a = await inChat();
    const b = await inChat();
    const asked = await ask(a, { contentType: "image/jpeg", sizeBytes: 10 });
    expect((await add(b, asked.body.uploadId)).status).toBe(410);
    await api.db.query(`update private.event_photo_uploads set created_at = now() - interval '61 minutes' where id = $1`, [asked.body.uploadId]);
    expect((await add(a, asked.body.uploadId)).status).toBe(410);
  });

  it("a retry of a photo since hidden hands out no links (404), the same image again neither; the host still gets theirs", async () => {
    const m = await inChat();
    await joined(organiser);
    const bytes = await photoBytes(20);
    const first = await upload(m, bytes);
    expect(first.status).toBe(201);
    expect((await hide(organiser, first.body.photoId)).status).toBe(204);
    for (const res of [await add(m, first.uploadId), await upload(m, bytes)]) {
      expect([res.status, res.body.code, res.body.thumbUrl, res.body.fullUrl]).toEqual([404, undefined, undefined, undefined]);
    }
    expect((await unhide(organiser, first.body.photoId)).status).toBe(204);
    expect((await add(m, first.uploadId)).status).toBe(200);

    const mine = await upload(organiser, await photoBytes(21));
    expect((await hide(organiser, mine.body.photoId)).status).toBe(204);
    const again = await add(organiser, mine.uploadId);
    expect([again.status, again.body.hidden]).toEqual([200, true]);
  });

  it("a retry of a photo already added passes every gate first: suspended, out of the chat, photos off or the chat locked", async () => {
    const m = await inChat();
    const first = await upload(m, await photoBytes(22));
    expect(first.status).toBe(201);
    const retry = () => add(m, first.uploadId);

    await suspend(api, m);
    const refused = await retry();
    expect([refused.status, refused.body.code, refused.body.thumbUrl]).toEqual([403, "suspended", undefined]);
    // The database's add step answers the same, before it would call it a duplicate.
    const [direct] = await api.db.query<{ result: string; photo_id: string | null }>(
      `select result, photo_id from private.add_event_photo($1, $2, $3, null, true, true, '\\x00'::bytea, 1, 1, 1, 1, null, 30, 1000)`,
      [first.uploadId, event.eventId, m.userId],
    );
    expect(direct).toEqual({ result: "suspended", photo_id: null });
    await api.db.query(`delete from private.social_suspensions where user_id = $1`, [m.userId]);

    expect((await albumSettings(organiser, false)).status).toBe(200);
    expect((await retry()).body.code).toBe("album_off");
    expect((await albumSettings(organiser, true)).status).toBe(200);

    const lock = (locked: boolean) => api.call(adminSetEventChatLock, { token: admin.token, params: params(), body: { locked }, method: "PUT" });
    expect((await lock(true)).status).toBe(200);
    expect((await retry()).body.code).toBe("album_off");
    expect((await lock(false)).status).toBe(200);

    expect((await retry()).status).toBe(200);
    expect((await api.call(leaveEventChat, { token: m.token, params: params(), method: "DELETE" })).status).toBe(204);
    expect((await retry()).status).toBe(404);
  });

  it("an upper-case event id is the same album (lower-case keys), not a 500", async () => {
    const m = await inChat();
    const upper = { eventId: event.eventId.toUpperCase() };
    expect(upper.eventId).not.toBe(event.eventId);
    const bytes = await photoBytes(23);
    const asked = await api.call(createAlbumUpload, {
      token: m.token,
      params: upper,
      body: { contentType: "image/jpeg", sizeBytes: bytes.length },
      method: "POST",
    });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(stagedKeyOf(asked.body.url)).toBe(`staged/${event.eventId}/${m.userId}/${asked.body.uploadId}`);
    api.r2.upload(stagedKeyOf(asked.body.url), bytes);
    const res = await api.call(addAlbumPhoto, { token: m.token, params: upper, body: { uploadId: asked.body.uploadId }, method: "POST" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(api.r2.keys("p/")).toEqual([`p/${event.eventId}/${res.body.photoId}/full.jpg`, `p/${event.eventId}/${res.body.photoId}/thumb.webp`]);
    const view = await api.call(getEventAlbum, { token: m.token, params: upper });
    expect(view.body.items.map((i: { photoId: string }) => i.photoId)).toEqual([res.body.photoId]);
    const photoId = (res.body.photoId as string).toUpperCase();
    const download = await api.call(downloadAlbumPhoto, { token: m.token, params: { ...upper, photoId } });
    expect(download.status).toBe(200);
  });

  it("the thumbnail's write failing: 503, full.jpg queued for deletion, and the upload is used up (410 on a retry)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await inChat();
    const bytes = await photoBytes(24);
    const asked = await ask(m, { contentType: "image/jpeg", sizeBytes: bytes.length });
    api.r2.upload(stagedKeyOf(asked.body.url), bytes);
    const full = `p/${event.eventId}/${asked.body.uploadId}/full.jpg`;
    const thumb = `p/${event.eventId}/${asked.body.uploadId}/thumb.webp`;
    api.r2.failingPuts.add(thumb);
    const res = await add(m, asked.body.uploadId);
    expect([res.status, res.body.code]).toEqual([503, "album_storage_unavailable"]);
    expect(api.r2.keys("p/")).toEqual([full]);
    expect(await queued()).toEqual([full, thumb]);
    api.r2.failingPuts.clear();
    expect((await add(m, asked.body.uploadId)).status).toBe(410);
    await api.runDeferred();
    await runEventMediaDeletions(api.deps);
    expect(api.r2.keys()).toEqual([]);
    expect(await queued()).toEqual([]);
  });

  it("the add step failing unexpectedly queues both files and keeps the upload used; not when the photo was recorded after all", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await inChat();
    const query = api.db.query.bind(api.db);
    let commitThenFail = false;
    vi.spyOn(api.db, "query").mockImplementation(async (sql: string, params?: unknown[]) => {
      if (!sql.includes("private.add_event_photo(")) return query(sql, params);
      if (commitThenFail) await query(sql, params);
      throw new Error("connection lost");
    });

    const lost = await upload(m, await photoBytes(25));
    expect(lost.status).toBe(500);
    const keys = (uploadId: string) => [`p/${event.eventId}/${uploadId}/full.jpg`, `p/${event.eventId}/${uploadId}/thumb.webp`];
    expect(await queued()).toEqual(keys(lost.uploadId));
    expect((await add(m, lost.uploadId)).status).toBe(410);

    // The add committed and only its answer was lost: the files are the photo's, so nothing is queued.
    await api.db.query(`delete from private.event_media_deletions`);
    commitThenFail = true;
    const recorded = await upload(m, await photoBytes(26));
    expect(recorded.status).toBe(500);
    expect(await queued()).toEqual([]);
    expect((await query(`select 1 from private.event_photos where id = $1`, [recorded.uploadId])).length).toBe(1);
    vi.mocked(api.db.query).mockRestore();
    expect((await add(m, recorded.uploadId)).status).toBe(200);
    await api.runDeferred();
    expect(api.r2.keys("staged/")).toEqual([]);
  });
});

describe("who can add and see photos", () => {
  it("401 signed out; 403 unverified; 404 not in the chat, or no such event", async () => {
    const m = await inChat();
    expect((await api.call(getEventAlbum, { params: params() })).status).toBe(401);
    const unverified = await member(api, { emailVerified: false });
    expect((await album(unverified)).status).toBe(403);
    const outsider = await member(api);
    await insertOrder(api, event, outsider.email); // A ticket, but hasn't joined.
    for (const res of [await album(outsider), await ask(outsider)]) expect(res.status).toBe(404);
    const photo = await added(m);
    expect((await report(outsider, photo.photoId)).status).toBe(404);
    expect((await api.call(getEventAlbum, { token: m.token, params: { eventId: crypto.randomUUID() } })).status).toBe(404);
    expect((await api.call(getEventAlbum, { token: m.token, params: { eventId: "nope" } })).status).toBe(404);
  });

  it("a member whose ticket has gone can't see or add photos (404)", async () => {
    const m = await inChat();
    await api.db.query(`update public.orders set status = 'refunded' where lower(buyer_email) = lower($1)`, [m.email]);
    expect((await album(m)).status).toBe(404);
    expect((await ask(m)).status).toBe(403);
  });

  it("the host adds and sees photos once in the chat, without a ticket", async () => {
    const m = await inChat();
    await joined(organiser);
    const res = await upload(organiser, await photoBytes(9));
    expect(res.status).toBe(201);
    expect(res.body.uploader.isHost).toBe(true);
    expect(await ids(m)).toEqual([res.body.photoId]);
  });

  it("uploads open an hour before the start and close 72 hours after the end; photos stay visible", async () => {
    const m = await inChat();
    const photo = await added(m);
    await setTimes("-80 hours", "-73 hours");
    expect((await ask(m)).body.code).toBe("uploads_closed");
    expect(await ids(m)).toEqual([photo.photoId]);
    const state = await api.call(getEventChat, { token: m.token, params: params() });
    expect(state.body.album).toMatchObject({ enabled: true, canUpload: false, uploadsLeft: 0, photoCount: 1, yourPhotoCount: 1 });
  });

  it("caps each member at 30 photos (409 member_full), in the database too", async () => {
    const m = await inChat();
    await seedPhotos(m, EVENT_ALBUM_MEMBER_PHOTO_CAP);
    expect((await ask(m)).body.code).toBe("member_full");
    await expect(seedPhotos(m, 1)).rejects.toThrow(/event_photos_cap/);
    const other = await inChat();
    expect((await ask(other)).status).toBe(201);
  });

  it("caps the album (album_full), as the API's cap says", async () => {
    const m = await inChat();
    await seedPhotos(m, 2);
    const [row] = await api.db.query<{ result: string }>(
      `select result from private.create_event_photo_upload($1, $2, $3, 'image/jpeg', 10, true, true, '1 hour', '72 hours', 30, 2, 40, '1 day', 10000, '1 day')`,
      [event.eventId, m.userId, m.email],
    );
    expect(row.result).toBe("album_full");
  });

  it("counts asks: 429 past 40 a day", async () => {
    const m = await inChat();
    await api.db.query(
      `insert into private.rate_limits (user_id, bucket, window_started_at, hits) values ($1, 'event_album_uploads', now(), 40)`,
      [m.userId],
    );
    const res = await ask(m);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("the chat's state carries the album's summary for members", async () => {
    const m = await inChat();
    await added(m);
    const state = await api.call(getEventChat, { token: m.token, params: params() });
    expect(state.body.album).toMatchObject({
      enabled: true,
      locked: false,
      photoCount: 1,
      yourPhotoCount: 1,
      uploadsLeft: EVENT_ALBUM_MEMBER_PHOTO_CAP - 1,
      canUpload: true,
    });
    const [{ ends_at }] = await api.db.query<{ ends_at: Date }>(`select ends_at from public.events where id = $1`, [event.eventId]);
    expect(new Date(state.body.album.deletesAt).getTime() - new Date(ends_at).getTime()).toBe(EVENT_MEDIA_KEEP_DAYS * 86_400_000);
  });
});

describe("viewing", () => {
  it("newest first, with pages and `after`; links are the same within the hour and signed from its start", async () => {
    const m = await inChat();
    const one = await added(m, 1);
    const two = await added(m, 2);
    const page = await album(m);
    expect(page.body.items.map((i: { photoId: string }) => i.photoId)).toEqual([two.photoId, one.photoId]);
    expect(page.body).toMatchObject({ nextAfter: 2, hasMore: false, removedSince: [] });
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(page.body.album).toMatchObject({ photoCount: 2 });
    const again = await album(m);
    expect(again.body.items[0].thumbUrl).toBe(page.body.items[0].thumbUrl);
    const signed = new URL(page.body.items[0].fullUrl);
    expect(signed.searchParams.get("X-Amz-Date")).toMatch(/^\d{8}T\d{2}0000Z$/);
    expect(signed.searchParams.get("X-Amz-Expires")).toBe(String(EVENT_ALBUM_URL_LIFETIME_SECONDS));
    expect(signed.pathname).toBe(`/${FAKE_R2_ENV.R2_BUCKET}/p/${event.eventId}/${two.photoId}/full.jpg`);

    const three = await added(m, 3);
    const after = await album(m, { after: "2" });
    expect(after.body.items.map((i: { photoId: string }) => i.photoId)).toEqual([three.photoId]);
    expect(after.body.nextAfter).toBe(3);
    expect(after.body.album).toBeUndefined();
    const before = await album(m, { before: "3" });
    expect(before.body.items.map((i: { photoId: string }) => i.photoId)).toEqual([two.photoId, one.photoId]);
    expect((await album(m, { after: "1", before: "3" })).status).toBe(400);
  });

  it("downloads as an attachment named for the event and the photo's number (a 10-minute link, no-store)", async () => {
    const m = await inChat();
    const photo = await added(m);
    const download = (a: Account, photoId = photo.photoId) =>
      api.call(downloadAlbumPhoto, { token: a.token, params: { ...params(), photoId } });
    const res = await download(m);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.filename).toMatch(/^sheltuh-[a-z0-9-]+-1\.jpg$/);
    const url = new URL(res.body.url);
    expect(url.searchParams.get("response-content-disposition")).toBe(`attachment; filename="${res.body.filename}"`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(url.pathname).toBe(`/${FAKE_R2_ENV.R2_BUCKET}/p/${event.eventId}/${photo.photoId}/full.jpg`);
    expect(photo.downloadUrl).toBe(`/api/events/${event.eventId}/album/${photo.photoId}/download`);
    expect((await download(await member(api))).status).toBe(404);
    expect((await download(m, crypto.randomUUID())).status).toBe(404);
    await hide(admin, photo.photoId);
    expect((await download(m)).status).toBe(404);
  });

  it("blocks hide photos both ways (not from the host); a suspended member's photos are hidden and they can't take part", async () => {
    const a = await inChat();
    const b = await inChat();
    await joined(organiser);
    const fromA = await added(a, 1);
    const fromB = await added(b, 2);
    const blocked = await api.call(createBlock, { token: a.token, body: { chatMemberId: b.chatMemberId }, method: "POST" });
    expect(blocked.status).toBe(201);
    expect(await ids(a)).toEqual([fromA.photoId]);
    expect(await ids(b)).toEqual([fromB.photoId]);
    expect(await ids(organiser)).toEqual([fromB.photoId, fromA.photoId]);

    const c = await inChat();
    await suspend(api, a);
    expect(await ids(c)).toEqual([fromB.photoId]);
    expect((await album(a)).status).toBe(403);
    expect((await ask(a)).status).toBe(403);
  });
});

describe("deleting and moderation", () => {
  it("members delete their own photos (files queued and deleted); someone else's is a no-op", async () => {
    const a = await inChat();
    const b = await inChat();
    const photo = await added(a);
    await api.runDeferred();
    const del = (m: Account) => api.call(deleteAlbumPhoto, { token: m.token, params: { ...params(), photoId: photo.photoId }, method: "DELETE" });
    expect((await del(b)).status).toBe(204);
    expect(await ids(a)).toEqual([photo.photoId]);
    // An unknown id is the same silent 204 (nothing about other people's photos leaks).
    const unknown = await api.call(deleteAlbumPhoto, {
      token: a.token,
      params: { ...params(), photoId: "00000000-0000-4000-8000-000000000000" },
      method: "DELETE",
    });
    expect(unknown.status).toBe(204);
    const since = new Date(Date.now() - 1000).toISOString();
    expect((await del(a)).status).toBe(204);
    expect(await queued()).toEqual([`p/${event.eventId}/${photo.photoId}/full.jpg`, `p/${event.eventId}/${photo.photoId}/thumb.webp`]);
    await api.runDeferred();
    expect(await queued()).toEqual([]);
    expect(api.r2.keys("p/")).toEqual([]);
    expect((await album(b, { since })).body.removedSince).toEqual([photo.photoId]);
  });

  it("the host hides and shows photos; members (the uploader too) don't see hidden ones; others can't hide (404)", async () => {
    const a = await inChat();
    const b = await inChat();
    await joined(organiser);
    const photo = await added(a);
    expect((await hide(b, photo.photoId)).status).toBe(404);
    const since = new Date(Date.now() - 1000).toISOString();
    expect((await hide(organiser, photo.photoId)).status).toBe(204);
    expect(await ids(a)).toEqual([]);
    expect((await album(b, { since })).body.removedSince).toEqual([photo.photoId]);
    const hostView = await album(organiser);
    expect(hostView.body.items[0]).toMatchObject({ photoId: photo.photoId, hidden: true });
    expect((await unhide(organiser, photo.photoId)).status).toBe(204);
    expect(await ids(b)).toEqual([photo.photoId]);
    const [log] = await api.db.query(`select action, photo_id from private.event_chat_moderation_log where action = 'hide'`);
    expect(log).toEqual({ action: "hide", photo_id: photo.photoId });
  });

  it("the host can't show a photo Sheltüh hid (409); an admin can; the uploader can't delete it meanwhile (409 under_review)", async () => {
    const a = await inChat();
    const b = await inChat();
    await joined(organiser);
    const photo = await added(a);
    expect((await hide(admin, photo.photoId)).status).toBe(204);
    expect((await unhide(organiser, photo.photoId)).body.code).toBe("hidden_by_sheltuh");
    const del = (m: Account) => api.call(deleteAlbumPhoto, { token: m.token, params: { ...params(), photoId: photo.photoId }, method: "DELETE" });
    const refused = await del(a);
    expect([refused.status, refused.body.code]).toEqual([409, "under_review"]);
    // Someone else asking about it still learns nothing.
    expect((await del(b)).status).toBe(204);
    expect((await api.db.query(`select 1 from private.event_photos where id = $1`, [photo.photoId])).length).toBe(1);
    expect((await unhide(admin, photo.photoId)).status).toBe(204);
  });

  it("a photo the host hid can still be deleted by its uploader", async () => {
    const a = await inChat();
    await joined(organiser);
    const photo = await added(a);
    expect((await hide(organiser, photo.photoId)).status).toBe(204);
    expect((await api.call(deleteAlbumPhoto, { token: a.token, params: { ...params(), photoId: photo.photoId }, method: "DELETE" })).status).toBe(204);
    expect((await api.db.query(`select 1 from private.event_photos where id = $1`, [photo.photoId])).length).toBe(0);
  });

  it("the uploader can't delete a photo with an open report (409 under_review); once the report is closed they can (204)", async () => {
    const a = await inChat();
    const b = await inChat();
    const photo = await added(a);
    const filed = await report(b, photo.photoId, "spam");
    expect(filed.status).toBe(201);
    const del = () => api.call(deleteAlbumPhoto, { token: a.token, params: { ...params(), photoId: photo.photoId }, method: "DELETE" });
    const exists = async () => (await api.db.query(`select 1 from private.event_photos where id = $1`, [photo.photoId])).length === 1;
    const refused = await del();
    expect([refused.status, refused.body.code]).toEqual([409, "under_review"]);
    expect(await exists()).toBe(true);
    const closed = await api.call(adminResolveReport, {
      token: admin.token,
      params: { reportId: filed.body.reportId },
      body: { action: "dismiss" },
      method: "POST",
    });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect((await del()).status).toBe(204);
    expect(await exists()).toBe(false);
  });

  it("admins remove photos for good (files deleted, logged); others get 403", async () => {
    const a = await inChat();
    const photo = await added(a);
    await api.runDeferred();
    const remove = (m: Account) =>
      api.call(removeAlbumPhoto, { token: m.token, params: { ...params(), photoId: photo.photoId }, body: { reason: "Nudity" }, method: "POST" });
    expect((await remove(organiser)).status).toBe(403);
    expect((await remove(admin)).status).toBe(204);
    await api.runDeferred();
    expect(api.r2.keys("p/")).toEqual([]);
    expect((await remove(admin)).status).toBe(404);
    const [log] = await api.db.query(`select action, reason from private.event_chat_moderation_log where photo_id = $1`, [photo.photoId]);
    expect(log).toEqual({ action: "remove", reason: "Nudity" });
  });

  it("the host switches photos off: members get 409 album_off, the host still sees them; a lock stops uploads", async () => {
    const a = await inChat();
    await joined(organiser);
    const photo = await added(a);
    expect((await albumSettings(a, false)).status).toBe(404);
    expect((await albumSettings(organiser, false)).body).toEqual({ eventId: event.eventId, enabled: false, locked: false });
    expect((await album(a)).body.code).toBe("album_off");
    expect((await ask(a)).body.code).toBe("album_off");
    expect(await ids(organiser)).toEqual([photo.photoId]);
    expect((await albumSettings(organiser, true)).body.enabled).toBe(true);

    const locked = await api.call(adminSetEventChatLock, { token: admin.token, params: params(), body: { locked: true }, method: "PUT" });
    expect(locked.status).toBe(200);
    const refused = await albumSettings(organiser, true);
    expect([refused.status, refused.body.code]).toEqual([409, "chat_locked"]);
    expect((await album(organiser)).body.album).toMatchObject({ enabled: true, locked: true, canUpload: false });
  });

  it("admins read any album, hidden photos included, and each read is logged", async () => {
    const a = await inChat();
    const photo = await added(a);
    await hide(admin, photo.photoId);
    const read = (m: Account) => api.call(adminGetEventAlbum, { token: m.token, params: params() });
    expect((await read(organiser)).status).toBe(403);
    const res = await read(admin);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.items[0]).toMatchObject({ photoId: photo.photoId, hiddenBy: "admin" });
    const logs = await api.db.query(`select 1 from private.event_chat_moderation_log where action = 'album_admin_read'`);
    expect(logs).toHaveLength(1);
  });

  it("admins download any photo, hidden ones too, through their own route; each read logged; others 401/403, unknown 404", async () => {
    const a = await inChat();
    const photo = await added(a);
    await hide(admin, photo.photoId);
    const page = await api.call(adminGetEventAlbum, { token: admin.token, params: params() });
    expect(page.body.items[0].downloadUrl).toBe(`/api/admin/events/${event.eventId}/album/${photo.photoId}/download`);
    const download = (m: Account | undefined, photoId = photo.photoId) =>
      api.call(adminDownloadAlbumPhoto, { token: m?.token, params: { ...params(), photoId } });
    expect((await download(undefined)).status).toBe(401);
    expect((await download(organiser)).status).toBe(403);
    expect((await download(a)).status).toBe(403);
    expect((await download(admin, crypto.randomUUID())).status).toBe(404);
    expect((await download(admin, "nope")).status).toBe(404);
    const res = await download(admin);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.filename).toMatch(/^sheltuh-[a-z0-9-]+-1\.jpg$/);
    const url = new URL(res.body.url);
    expect(url.pathname).toBe(`/${FAKE_R2_ENV.R2_BUCKET}/p/${event.eventId}/${photo.photoId}/full.jpg`);
    expect(url.searchParams.get("response-content-disposition")).toBe(`attachment; filename="${res.body.filename}"`);
    const logs = await api.db.query(`select admin_id, photo_id from private.event_chat_moderation_log where action = 'album_admin_read' and photo_id is not null`);
    expect(logs).toEqual([{ admin_id: admin.userId, photo_id: photo.photoId }]);
  });
});

describe("reports", () => {
  it("`includes_me` hides the photo at once and keeps a copy for admins", async () => {
    const a = await inChat();
    const b = await inChat();
    const photo = await added(a, 1, { caption: "Us" });
    const res = await report(b, photo.photoId, "includes_me");
    expect(res.status).toBe(201);
    expect(await ids(a)).toEqual([]);
    await api.runDeferred();
    const view = await api.call(adminGetReport, { token: admin.token, params: { reportId: res.body.reportId } });
    expect(view.body).toMatchObject({
      targetType: "event_photo",
      reason: "includes_me",
      albumPhotoId: photo.photoId,
      eventId: event.eventId,
      messageBody: "Us",
      reportedPhotoUrl: `/api/admin/reports/${res.body.reportId}/photo`,
    });
    const copy = await api.callRaw(adminGetReportPhoto, {
      params: { reportId: res.body.reportId },
      headers: { authorization: `Bearer ${admin.token}` },
    });
    expect([copy.status, copy.headers.get("content-type"), copy.headers.get("cache-control")]).toEqual([200, "image/webp", "private, no-store"]);
    expect((await sharp(Buffer.from(await copy.arrayBuffer())).metadata()).format).toBe("webp");
  });

  it("`child` hides the photo at once and no copy is ever made, not even for a later report of it", async () => {
    const a = await inChat();
    const b = await inChat();
    const c = await inChat();
    const photo = await added(a);
    const first = await report(b, photo.photoId, "child");
    expect(first.status).toBe(201);
    const later = await report(c, photo.photoId, "nudity");
    expect(later.status).toBe(201);
    await api.runDeferred();
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toEqual([]);
    expect(await ids(c)).toEqual([]);
    const view = await api.call(adminGetReport, { token: admin.token, params: { reportId: first.body.reportId } });
    expect(view.body.reportedPhotoUrl).toBeUndefined();
  });

  it("a `child` report deletes copies other reports already kept", async () => {
    const a = await inChat();
    const b = await inChat();
    const c = await inChat();
    const photo = await added(a);
    const first = await report(b, photo.photoId, "includes_me");
    await api.runDeferred();
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toHaveLength(1);
    expect((await report(c, photo.photoId, "child")).status).toBe(201);
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toEqual([]);
    const [saved] = await api.db.query<{ result: string }>(`select private.save_album_report_copy($1, '\\x00'::bytea) as result`, [
      first.body.reportId,
    ]);
    expect(saved.result).toBe("child");
  });

  it("a `child` report from someone who no longer counts neither hides the photo nor deletes copies; no new copy is made", async () => {
    const a = await inChat();
    const b = await inChat();
    const c = await inChat();
    const d = await inChat();
    const photo = await added(a);
    expect((await report(b, photo.photoId, "nudity")).status).toBe(201);
    await api.runDeferred();
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toHaveLength(1);
    expect((await api.call(leaveEventChat, { token: c.token, params: params(), method: "DELETE" })).status).toBe(204);
    expect((await report(c, photo.photoId, "child")).status).toBe(201);
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toHaveLength(1);
    expect(await ids(d)).toEqual([photo.photoId]);
    expect((await report(d, photo.photoId, "spam")).status).toBe(201);
    await api.runDeferred();
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toHaveLength(1);
    // From a reporter who counts, it does both.
    expect((await report(d, photo.photoId, "child")).status).toBe(200);
    expect(await api.db.query(`select 1 from private.album_report_copies`)).toEqual([]);
    expect(await ids(d)).toEqual([]);
  });

  it("a photo report names only the photo (400 with another target); unknown ids are 404", async () => {
    const a = await inChat();
    const b = await inChat();
    const photo = await added(a);
    const mixed = await api.call(createReport, {
      token: b.token,
      body: { albumPhotoId: photo.photoId, eventId: event.eventId, reason: "spam" },
      method: "POST",
    });
    expect(mixed.status).toBe(400);
    expect((await report(b, photo.photoId, "impersonation")).status).toBe(400);
    expect((await report(b, crypto.randomUUID())).status).toBe(404);
    expect((await report(b, "nope")).status).toBe(404);
  });

  it("three members hide a photo; two don't; never the host's own this way; not your own (400)", async () => {
    const a = await inChat();
    const [r1, r2, r3] = [await inChat(), await inChat(), await inChat()];
    await joined(organiser);
    const photo = await added(a);
    const hostPhoto = (await upload(organiser, await photoBytes(12))).body;
    expect((await report(a, photo.photoId)).status).toBe(400);
    await report(r1, photo.photoId);
    await report(r2, photo.photoId);
    await report(r1, hostPhoto.photoId);
    await report(r2, hostPhoto.photoId);
    await report(r3, hostPhoto.photoId);
    expect(await ids(r3)).toEqual([hostPhoto.photoId, photo.photoId]);
    await report(r3, photo.photoId);
    expect(await ids(r3)).toEqual([hostPhoto.photoId]);
    expect((await report(r1, hostPhoto.photoId, "includes_me")).status).toBe(200);
    expect(await ids(r3)).toEqual([]);
  });
});

describe("the deletion queue and retention", () => {
  it("retries what fails, backing off, and deletes the rest", async () => {
    const a = await inChat();
    const one = await added(a, 1);
    const two = await added(a, 2);
    await api.runDeferred();
    await api.db.query(`delete from private.event_photos where event_id = $1`, [event.eventId]);
    expect(await queued()).toHaveLength(4);
    api.r2.failing.add("remove");
    expect(await drainEventMediaDeletions(api.db, api.r2.storage)).toEqual({ deleted: 0, failed: 4 });
    const [row] = await api.db.query<{ attempts: number; later: boolean }>(
      `select attempts, next_attempt_at > now() as later from private.event_media_deletions limit 1`,
    );
    expect(row).toEqual({ attempts: 1, later: true });
    // Not due yet: nothing is tried.
    api.r2.failing.clear();
    expect(await drainEventMediaDeletions(api.db, api.r2.storage)).toEqual({ deleted: 0, failed: 0 });
    await api.db.query(`update private.event_media_deletions set next_attempt_at = now()`);
    api.r2.undeletable.add(`p/${event.eventId}/${one.photoId}/full.jpg`);
    expect(await drainEventMediaDeletions(api.db, api.r2.storage)).toEqual({ deleted: 3, failed: 1 });
    expect(await queued()).toEqual([`p/${event.eventId}/${one.photoId}/full.jpg`]);
    expect(api.r2.keys("p/")).toEqual([`p/${event.eventId}/${one.photoId}/full.jpg`]);
    expect(two.photoId).toBeTruthy();
  });

  it("a 200 from DeleteObjects that isn't a DeleteResult deletes nothing from the queue", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await inChat();
    await added(a);
    await api.runDeferred();
    await api.db.query(`delete from private.event_photos where event_id = $1`, [event.eventId]);
    api.r2.deleteAnswer = "<html>Bad gateway</html>";
    expect(await drainEventMediaDeletions(api.db, api.r2.storage)).toEqual({ deleted: 0, failed: 2 });
    expect(await queued()).toHaveLength(2);
    api.r2.deleteAnswer = undefined;
    await api.db.query(`update private.event_media_deletions set next_attempt_at = now()`);
    expect(await drainEventMediaDeletions(api.db, api.r2.storage)).toEqual({ deleted: 2, failed: 0 });
    expect(api.r2.keys("p/")).toEqual([]);
  });

  it("the daily purge deletes old upload ids and removals, and an album 90 days after its event (files queued)", async () => {
    const a = await inChat();
    const photo = await added(a);
    await api.db.query(`update private.event_photo_uploads set created_at = now() - interval '2 days'`);
    await api.db.query(`insert into private.event_photo_removals (event_id, photo_id, removed_at) values ($1, gen_random_uuid(), now() - interval '3 days')`, [
      event.eventId,
    ]);
    const [first] = await api.db.query(`select * from private.purge_event_media()`);
    expect(first).toMatchObject({ photos_deleted: 0, chats_deleted: 0, uploads_deleted: 1, photo_removals_deleted: 1 });
    expect(await ids(a)).toEqual([photo.photoId]);
    await setTimes(`-${EVENT_MEDIA_KEEP_DAYS + 2} days`, `-${EVENT_MEDIA_KEEP_DAYS + 1} days`);
    const [result] = await api.db.query(`select * from private.purge_event_media()`);
    expect(result).toMatchObject({ photos_deleted: 1, chats_deleted: 1 });
    expect(await queued()).toEqual([`p/${event.eventId}/${photo.photoId}/full.jpg`, `p/${event.eventId}/${photo.photoId}/thumb.webp`]);
    await runEventMediaDeletions(api.deps);
    expect(api.r2.keys("p/")).toEqual([]);
  });

  it("deleting a member's profile or account takes their photos (files queued); reports keep their copies", async () => {
    const a = await inChat();
    const b = await inChat();
    const photo = await added(a);
    const filed = await report(b, photo.photoId, "includes_me");
    await api.runDeferred();
    await api.db.query(`delete from public.profiles where user_id = $1`, [a.userId]);
    expect(await api.db.query(`select 1 from private.event_photos`)).toEqual([]);
    expect(await queued()).toHaveLength(2);
    const [kept] = await api.db.query<{ album_photo_id: string | null; copies: number }>(
      `select r.album_photo_id, (select count(*)::int from private.album_report_copies c where c.report_id = r.id) as copies
         from private.user_reports r where r.id = $1`,
      [filed.body.reportId],
    );
    expect(kept).toEqual({ album_photo_id: null, copies: 1 });
    const other = await added(b, 2);
    await api.db.query(`delete from auth.users where id = $1`, [b.userId]);
    expect(await queued()).toContain(`p/${event.eventId}/${other.photoId}/full.jpg`);
  });
});
