/**
 * The event album (docs/architecture.md, "Event album"): photos in an
 * event's chat, for its members and its host. The files are in Cloudflare R2
 * (lib/server/object-storage.ts); this API hands out signed links and never
 * serves the bytes itself. Every response is `private, no-store`. Someone
 * who isn't in the chat gets the same 404 for its photos as for an event
 * that doesn't exist. Who can do what is decided again, under locks, by the
 * database functions (supabase/migrations/20270108000000_event_album.sql).
 *
 * Adding a photo:
 *   1. POST …/album/uploads {contentType, sizeBytes}: an upload id and a URL
 *      signed for one PUT of that type and exact size, for 15 minutes, to
 *      staged/{eventId}/{callerId}/{uploadId}: the key is built here (event
 *      from the path, account from the token, a fresh id), never taken
 *      from the client.
 *   2. The phone or browser PUTs the file there.
 *   3. POST …/album {uploadId, caption?}: the upload is claimed (once: then
 *      410), fetched with its size capped, checked and re-encoded
 *      (lib/server/album-image.ts: no metadata survives), written as
 *      p/{eventId}/{photoId}/full.jpg and thumb.webp, and recorded
 *      (private.add_event_photo, which checks everything again with the
 *      chat row locked). The staged upload is deleted after the response,
 *      and R2's lifecycle rule deletes any left after a day.
 */
import {
  EVENT_ALBUM_CLAIM_LIMIT,
  EVENT_ALBUM_DOWNLOAD_URL_SECONDS,
  EVENT_ALBUM_EVENT_PHOTO_CAP,
  EVENT_ALBUM_MAX_UPLOAD_BYTES,
  EVENT_ALBUM_MEMBER_PHOTO_CAP,
  EVENT_ALBUM_ON_BY_DEFAULT,
  EVENT_ALBUM_PAGE_SIZE,
  EVENT_ALBUM_PLATFORM_UPLOAD_LIMIT,
  EVENT_ALBUM_READ_LIMIT,
  EVENT_ALBUM_SETTINGS_LIMIT,
  EVENT_ALBUM_UPLOAD_LIMIT,
  EVENT_ALBUM_UPLOAD_URL_SECONDS,
  eventAlbumDownloadName,
} from "@/lib/event-album-rules";
import {
  EVENT_CHAT_MODERATION_LIMIT,
  EVENT_CHAT_REMOVALS_CAP,
  EVENT_CHAT_REMOVALS_OVERLAP_SECONDS,
  EVENT_CHAT_TICKET_REQUIRED,
} from "@/lib/event-chat-rules";
import { encodeAlbumPhoto, type EncodedAlbumPhoto } from "../album-image";
import { requireAdmin, requireCaller, requireVerifiedCaller, type Caller } from "../auth";
import { pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import {
  albumPathId,
  albumSummarySql,
  CLAIM_WITHIN,
  parseAlbumAdd,
  parseAlbumSettings,
  parseAlbumUploadRequest,
  PHOTO_CACHE_CONTROL,
  PHOTO_JOINS,
  PHOTO_NOT_FOUND,
  photoJson,
  photoKey,
  photoVisible,
  requireAlbumStorage,
  requireEventAlbumTables,
  requireEventAlbumUploads,
  requireEventAlbumViewing,
  stagedPhotoKey,
  toAdminEventPhoto,
  toEventAlbumSummary,
  toEventPhoto,
  UPLOADS_CLOSE_AFTER,
  UPLOADS_OPEN_BEFORE,
  type AlbumSummaryRow,
  type PhotoRow,
} from "../event-album";
import { chatHostSql, EVENT_NOT_FOUND, parseChatHide, parseSeqParam, parseSinceParam } from "../event-chat";
import { drainEventMediaDeletionsSoon } from "../event-media-deletions";
import {
  createdPrivate,
  HttpError,
  noContentPrivate,
  okPrivate,
  readJson,
  retryAfterHeader,
  tooManyRequests,
  windowSeconds,
} from "../http";
import { ObjectStorageError, type ObjectStorage } from "../object-storage";
import type { Handler } from "../route";
import type {
  AdminEventAlbumPage,
  EventAlbumPage,
  EventAlbumSettings,
  EventAlbumSummary,
  EventAlbumUpload,
  EventPhoto,
  EventPhotoDownload,
} from "../types";
import { fail } from "../validation";
import { logAdminRead } from "./member-profiles";

type EventParams = { eventId: string };
type PhotoParams = EventParams & { photoId: string };

const SUSPENDED = "Your profile can't take part in event chats right now.";

const verifiedEmail = (caller: Caller) => (caller.emailVerified && caller.email ? caller.email : null);

function conflict(message: string, code: string): HttpError {
  return new HttpError(409, message, undefined, { code });
}

/** A storage failure is a 503 (logged without a key, a URL or anything personal); anything else goes on as it was. */
function storageFailed(err: unknown): never {
  if (err instanceof ObjectStorageError) {
    console.error(err.message);
    throw new HttpError(503, "Couldn't reach photo storage. Try again in a minute.", undefined, { code: "album_storage_unavailable" });
  }
  throw err;
}

/** Deletes objects after the response, best-effort (R2's lifecycle rule is the backstop for staged uploads). */
function removeLater(deps: Deps, storage: ObjectStorage, keys: string[]): void {
  deps.defer(async () => {
    const failed = await storage.remove(keys);
    if (failed.length > 0) console.error(`Album storage: ${failed.length} staged upload(s) not deleted; the lifecycle rule will.`);
  });
}

/** The refusals the upload and add steps share, as HTTP errors. */
function refusal(result: string): HttpError {
  switch (result) {
    case "not_found":
      return new HttpError(404, EVENT_NOT_FOUND);
    case "suspended":
      return new HttpError(403, SUSPENDED, undefined, { code: "suspended" });
    case "no_ticket":
      return new HttpError(403, "Only people with a ticket for this event can add photos.", undefined, { code: "no_ticket" });
    case "album_off":
      return conflict("Photos are switched off for this event.", "album_off");
    case "uploads_closed":
      return conflict("This album isn't taking photos now.", "uploads_closed");
    case "album_full":
      return conflict("This album is full.", "album_full");
    case "member_full":
      return conflict(`You've added ${EVENT_ALBUM_MEMBER_PHOTO_CAP} photos, the most for one event.`, "member_full");
    case "gone":
      return new HttpError(410, "That upload has expired or was already used. Add the photo again.", undefined, { code: "upload_gone" });
    case "rate_limited":
      return tooManyRequests("Too many uploads today. Try again tomorrow.", windowSeconds(EVENT_ALBUM_UPLOAD_LIMIT.window));
    case "platform_limited":
      return new HttpError(
        503,
        "Lots of photos are being added right now. Try again later.",
        undefined,
        { code: "album_busy" },
        retryAfterHeader(60 * 60),
      );
  }
  return new HttpError(500, "Something went wrong.");
}

// ---------------------------------------------------------------------------
// Adding photos
// ---------------------------------------------------------------------------

/**
 * POST /api/events/[eventId]/album/uploads {contentType, sizeBytes} — 201
 * EventAlbumUpload: where to PUT one photo (signed for that type and exact
 * size, 15 minutes). Members in the chat (and the host, once in it) with a
 * verified email, while the album is on and taking photos. 400; 403
 * `suspended` / `no_ticket`; 404 not in the chat; 409 `album_off`,
 * `uploads_closed`, `album_full`, `member_full`; 413 over 8 MB; 429 past 40 a
 * day; 503 switched off, no storage, or `album_busy` (the platform's daily cap).
 */
export const createAlbumUpload: Handler<EventParams> = async (req, { eventId }, deps) => {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  await requireEventAlbumUploads(deps.db);
  const input = parseAlbumUploadRequest(await readJson(req));
  const storage = requireAlbumStorage(deps);
  const id = albumPathId(eventId, EVENT_NOT_FOUND);
  const [row] = await deps.db.query<{ result: string; upload_id: string | null }>(
    `select result, upload_id from private.create_event_photo_upload(
       $1, $2, $3, $4, $5, $6, $7, $8::interval, $9::interval, $10, $11, $12, $13::interval, $14, $15::interval)`,
    [
      id,
      caller.userId,
      verifiedEmail(caller),
      input.contentType,
      input.sizeBytes,
      EVENT_CHAT_TICKET_REQUIRED,
      EVENT_ALBUM_ON_BY_DEFAULT,
      UPLOADS_OPEN_BEFORE,
      UPLOADS_CLOSE_AFTER,
      EVENT_ALBUM_MEMBER_PHOTO_CAP,
      EVENT_ALBUM_EVENT_PHOTO_CAP,
      EVENT_ALBUM_UPLOAD_LIMIT.hits,
      EVENT_ALBUM_UPLOAD_LIMIT.window,
      EVENT_ALBUM_PLATFORM_UPLOAD_LIMIT.hits,
      EVENT_ALBUM_PLATFORM_UPLOAD_LIMIT.window,
    ],
  );
  if (row.result !== "created") throw refusal(row.result);
  const uploadId = row.upload_id as string;
  const at = new Date();
  const signed = storage.presignPut(
    stagedPhotoKey(id, caller.userId, uploadId),
    input.contentType,
    input.sizeBytes,
    EVENT_ALBUM_UPLOAD_URL_SECONDS,
    at,
  );
  const body: EventAlbumUpload = {
    uploadId,
    url: signed.url,
    headers: signed.headers,
    expiresAt: new Date(at.getTime() + EVENT_ALBUM_UPLOAD_URL_SECONDS * 1000).toISOString(),
    maxBytes: EVENT_ALBUM_MAX_UPLOAD_BYTES,
  };
  return createdPrivate(body);
};

/**
 * One of the viewer's own photos (just added, a retry, or the same image again), as they see it: with the album's
 * visibility rules, so a photo the host, an admin or reports hid is the same 404 as a missing one (no links for
 * it), except to the host, who sees hidden photos anyway. The gates before it (the claim, add_event_photo) have
 * already checked they may take part.
 */
async function readPhoto(db: Db, storage: ObjectStorage, viewerId: string, eventId: string, photoId: string): Promise<EventPhoto> {
  const [row] = await db.query<{ photo: PhotoRow }>(
    `select ${photoJson("$3", "o.owner_user_id", "o.display_name")} as photo
       from private.event_photos p ${PHOTO_JOINS}
       join public.events e on e.id = p.event_id
       join public.organisers o on o.id = e.organiser_id
      where p.id = $1 and p.event_id = $2 and p.uploader_id = $3 and ${photoVisible("$3", chatHostSql("$3"))}`,
    [photoId, eventId, viewerId],
  );
  if (!row) throw new HttpError(404, PHOTO_NOT_FOUND);
  return toEventPhoto(row.photo, eventId, storage, Date.now());
}

/** Gives a claim back after storage failed or the file hadn't arrived, so the same upload can be added again. */
async function releaseClaim(db: Db, uploadId: string, eventId: string, userId: string): Promise<void> {
  try {
    await db.query(
      `update private.event_photo_uploads u set claimed_at = null
        where u.id = $1 and u.event_id = $2 and u.user_id = $3
          and not exists (select 1 from private.event_photos p where p.id = u.id)`,
      [uploadId, eventId, userId],
    );
  } catch (err) {
    // The error still goes out; they add the photo again from the start on a retry (410).
    console.error("Couldn't release a photo upload claim:", pgErrorCode(err) ?? "unknown error");
  }
}

/**
 * Queues files written under an upload's id that never became a photo for deletion from R2, unless a photo with that
 * id exists after all (an add that committed although its answer was lost), whose files they are. Only ever for a
 * claim that is kept, so the id can't become a photo later. Never throws: a failure is logged (no keys) and the
 * files stay in R2 until its backstop lifecycle rule.
 */
async function queueUnadded(db: Db, uploadId: string, keys: string[]): Promise<void> {
  try {
    await db.query(
      `insert into private.event_media_deletions (object_key)
       select k from unnest($2::text[]) k
        where not exists (select 1 from private.event_photos p where p.id = $1)
       on conflict (object_key) do nothing`,
      [uploadId, keys],
    );
  } catch (err) {
    console.error(`Album storage: ${keys.length} unused file(s) not queued for deletion:`, pgErrorCode(err) ?? "unknown error");
  }
}

/** The staged upload, fetched (capped at the size its address was signed for) and re-encoded. */
async function processStaged(storage: ObjectStorage, staged: string, sizeBytes: number): Promise<EncodedAlbumPhoto | "missing"> {
  let bytes: Uint8Array | "missing" | "too_large";
  try {
    bytes = await storage.get(staged, Math.min(sizeBytes, EVENT_ALBUM_MAX_UPLOAD_BYTES));
  } catch (err) {
    storageFailed(err);
  }
  if (bytes === "missing") return "missing";
  if (bytes === "too_large") throw new HttpError(413, "That photo is too large to add.", { photo: "At most 8 MB: shrink it first." });
  return encodeAlbumPhoto(bytes);
}

/**
 * POST /api/events/[eventId]/album {uploadId, caption?} — adds an uploaded
 * photo: 201 EventPhoto; 200 with the photo when this upload was added
 * already (a retry), or the same image of theirs is in the album (nothing
 * added), after the same checks as a new photo and only while they can see
 * it (hidden: 404, no links). 400 caption, or a file that isn't a photo the album takes
 * (`unsupported_photo`: HEIC, GIF, animated, not an image, too big to
 * decode); 403 / 404 / 409 as asking for the upload; 409
 * `upload_not_received` (the PUT hadn't finished: try again); 410
 * `upload_gone` (expired, already used, or not theirs); 413; 429 past 40 a
 * day; 503 switched off, storage unreachable or busy.
 */
export const addAlbumPhoto: Handler<EventParams> = async (req, { eventId }, deps) => {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  const { db } = deps;
  await requireEventAlbumUploads(db);
  const input = parseAlbumAdd(await readJson(req));
  const storage = requireAlbumStorage(deps);
  const id = albumPathId(eventId, EVENT_NOT_FOUND);
  const email = verifiedEmail(caller);

  const [claim] = await db.query<{ result: string; size_bytes: number | null }>(
    `select result, size_bytes from private.claim_event_photo_upload(
       $1, $2, $3, $4, $5, $6, $7::interval, $8::interval, $9::interval, $10, $11, $12, $13::interval)`,
    [
      input.uploadId,
      id,
      caller.userId,
      email,
      EVENT_CHAT_TICKET_REQUIRED,
      EVENT_ALBUM_ON_BY_DEFAULT,
      UPLOADS_OPEN_BEFORE,
      UPLOADS_CLOSE_AFTER,
      CLAIM_WITHIN,
      EVENT_ALBUM_MEMBER_PHOTO_CAP,
      EVENT_ALBUM_EVENT_PHOTO_CAP,
      EVENT_ALBUM_CLAIM_LIMIT.hits,
      EVENT_ALBUM_CLAIM_LIMIT.window,
    ],
  );
  if (claim.result === "added") return okPrivate(await readPhoto(db, storage, caller.userId, id, input.uploadId));
  if (claim.result === "rate_limited") {
    throw tooManyRequests("Too many uploads today. Try again tomorrow.", windowSeconds(EVENT_ALBUM_CLAIM_LIMIT.window));
  }
  if (claim.result !== "claimed") throw refusal(claim.result);

  const staged = stagedPhotoKey(id, caller.userId, input.uploadId);
  let encoded: EncodedAlbumPhoto | "missing";
  try {
    encoded = await processStaged(storage, staged, claim.size_bytes as number);
  } catch (err) {
    // Storage failed or the server was busy: nothing was recorded, so the same upload may be added again. A refused
    // file keeps its claim (it won't become a photo by trying again) and is deleted.
    if (err instanceof HttpError && err.statusCode === 503) await releaseClaim(db, input.uploadId, id, caller.userId);
    else removeLater(deps, storage, [staged]);
    throw err;
  }
  if (encoded === "missing") {
    await releaseClaim(db, input.uploadId, id, caller.userId);
    throw conflict("We haven't received that photo yet. Finish uploading it, then try again.", "upload_not_received");
  }

  // The same image of theirs already in the album: that one, and nothing written.
  const [same] = await db.query<{ id: string }>(
    `select p.id from private.event_photos p where p.event_id = $1 and p.uploader_id = $2 and p.sha256 = $3`,
    [id, caller.userId, encoded.sha256],
  );
  if (same) {
    removeLater(deps, storage, [staged]);
    return okPrivate(await readPhoto(db, storage, caller.userId, id, same.id));
  }

  const full = photoKey(id, input.uploadId, "full");
  const thumb = photoKey(id, input.uploadId, "thumb");
  try {
    await storage.put(full, encoded.full, "image/jpeg", PHOTO_CACHE_CONTROL);
  } catch (err) {
    // Nothing recorded: a retry of the same upload writes the same key again.
    await releaseClaim(db, input.uploadId, id, caller.userId);
    storageFailed(err);
  }
  try {
    await storage.put(thumb, encoded.thumb, "image/webp", PHOTO_CACHE_CONTROL);
  } catch (err) {
    // full.jpg is written and may be nobody's: queued for deletion, so the claim is kept (this id can never become
    // a photo whose file the queue then deletes) and they add the photo again from the start (410 on a retry).
    await queueUnadded(db, input.uploadId, [full, thumb]);
    removeLater(deps, storage, [staged]);
    storageFailed(err);
  }

  let added: { result: string; photo_id: string | null };
  try {
    [added] = await db.query<{ result: string; photo_id: string | null }>(
      `select result, photo_id from private.add_event_photo($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        input.uploadId,
        id,
        caller.userId,
        email,
        EVENT_CHAT_TICKET_REQUIRED,
        EVENT_ALBUM_ON_BY_DEFAULT,
        encoded.sha256,
        encoded.width,
        encoded.height,
        encoded.full.length,
        encoded.thumb.length,
        input.caption,
        EVENT_ALBUM_MEMBER_PHOTO_CAP,
        EVENT_ALBUM_EVENT_PHOTO_CAP,
      ],
    );
  } catch (err) {
    // Unexpected (the database failed, or a constraint nothing checked first): both files are queued unless the
    // photo was recorded after all, and the claim is kept, as for a refusal. The error still goes out.
    await queueUnadded(db, input.uploadId, [full, thumb]);
    removeLater(deps, storage, [staged]);
    throw err;
  }
  removeLater(deps, storage, [staged]);
  if (added.result === "added") return createdPrivate(await readPhoto(db, storage, caller.userId, id, input.uploadId));
  // Refused, or another photo of theirs won: the files just written under this upload's id are nobody's. The
  // upload stays claimed, so this id can never become a photo, and the queue can delete them.
  if (added.photo_id !== input.uploadId) await queueUnadded(db, input.uploadId, [full, thumb]);
  if (added.result === "duplicate") return okPrivate(await readPhoto(db, storage, caller.userId, id, added.photo_id as string));
  throw refusal(added.result);
};

// ---------------------------------------------------------------------------
// Viewing
// ---------------------------------------------------------------------------

interface AccessRow {
  ok: boolean;
  member: boolean | null;
  suspended: boolean | null;
  is_host: boolean | null;
  enabled: boolean | null;
}

/**
 * SQL for the caller's access to an album, as CTEs `allowance` and `w`: $1
 * event, $2 caller, $3 the read limit's hits, $4 its window, $5 the album's
 * default, $6 whether members need a ticket, $7 their confirmed email. `w`
 * has the host's id and name, whether they're the host, the album's switch
 * and counter, the event's slug, and whether they're a member (in the chat
 * and, unless the host, holding a ticket).
 */
const ACCESS_CTES = `
  allowance as (select private.take_rate_limit($2, 'event_album_reads', $3, $4::interval) as ok),
  v as (
    select o.owner_user_id as host_id, o.display_name as host_name, ${chatHostSql("$2")} as is_host,
           c.photo_last_seq, coalesce(coalesce(c.album_enabled, $5::boolean), false) as enabled, e.slug,
           (x.user_id is not null and x.left_at is null) as in_chat,
           exists (select 1 from private.social_suspensions s where s.user_id = $2) as suspended
      from public.events e
      join public.organisers o on o.id = e.organiser_id
      join private.event_chats c on c.event_id = e.id
      left join private.event_chat_members x on x.event_id = e.id and x.user_id = $2
     where e.id = $1 and e.status = 'published' and e.ticketing_mode = 'sheltuh'),
  w as (
    select v.*, v.in_chat and (v.is_host or not $6::boolean
             or ($7::text is not null
                 and exists (select 1 from private.member_held_tickets($2, $7::text) h where h.event_id = $1))) as member
      from v)`;

/** The access CTEs' parameters ($1–$7). */
function accessParams(eventId: string, caller: Caller): unknown[] {
  return [
    eventId,
    caller.userId,
    EVENT_ALBUM_READ_LIMIT.hits,
    EVENT_ALBUM_READ_LIMIT.window,
    EVENT_ALBUM_ON_BY_DEFAULT,
    EVENT_CHAT_TICKET_REQUIRED,
    verifiedEmail(caller),
  ];
}

/** 429, 404 (not a member), 403 (suspended), 409 `album_off` (a member, while it's off; never the host). */
function checkAccess(row: AccessRow | undefined): { isHost: boolean } {
  if (!row?.ok) throw tooManyRequests("You're looking at photos very often. Try again in a few minutes.", windowSeconds(EVENT_ALBUM_READ_LIMIT.window));
  if (row.member !== true) throw new HttpError(404, EVENT_NOT_FOUND);
  if (row.suspended) throw new HttpError(403, SUSPENDED, undefined, { code: "suspended" });
  if (row.enabled !== true && row.is_host !== true) throw conflict("Photos are switched off for this event.", "album_off");
  return { isHost: row.is_host === true };
}

interface PageRow extends AccessRow {
  photo_last_seq: number | string | null;
  items: PhotoRow[];
  removed: string[];
  server_time: Date | string;
}

async function readSummary(db: Db, caller: Caller, eventId: string): Promise<EventAlbumSummary> {
  const [row] = await db.query<AlbumSummaryRow>(albumSummarySql(), [
    eventId,
    caller.userId,
    EVENT_ALBUM_ON_BY_DEFAULT,
    verifiedEmail(caller),
    EVENT_CHAT_TICKET_REQUIRED,
  ]);
  return toEventAlbumSummary(row);
}

/**
 * GET /api/events/[eventId]/album?after|before&since — the album's photos,
 * newest first, each with links signed for the hour (EventAlbumPage). By
 * default the newest 60 (with the album's summary); `after` (a seq) the ones
 * added since, for refreshing; `before` the 60 before it. `since` (the
 * previous answer's serverTime): photos hidden or deleted since then, in
 * `removedSince`. Members in the chat (and the host) only: 404 for anyone
 * else; 403 `suspended`; 409 `album_off` for a member while the host has it
 * off; 429 past 300 reads per 10 minutes (with single downloads); 503
 * switched off or no storage. One statement for the page.
 */
export const getEventAlbum: Handler<EventParams> = async (req, { eventId }, deps) => {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  const { db } = deps;
  await requireEventAlbumViewing(db);
  const storage = requireAlbumStorage(deps);
  const qs = new URL(req.url).searchParams;
  const after = parseSeqParam(qs.get("after"), "after");
  const before = parseSeqParam(qs.get("before"), "before");
  if (after !== undefined && before !== undefined) fail({ after: "Use either after or before, not both." });
  const since = parseSinceParam(qs.get("since"));
  const id = albumPathId(eventId, EVENT_NOT_FOUND);

  const page = after !== undefined ? "p.seq > $9::bigint" : before !== undefined ? "p.seq < $9::bigint" : "$9::bigint is null";
  const order = after !== undefined ? "asc" : "desc";
  const [row] = await db.query<PageRow>(
    `with ${ACCESS_CTES}
     select a.ok, w.member, w.suspended, w.is_host, w.enabled, w.photo_last_seq,
            (select coalesce(json_agg(pg.photo order by pg.seq desc), '[]'::json) from (
               select p.seq, ${photoJson("$2", "w.host_id", "w.host_name")} as photo
                 from private.event_photos p ${PHOTO_JOINS}
                where w.member and not w.suspended and (w.enabled or w.is_host) and p.event_id = $1 and ${page}
                  and ${photoVisible("$2", "w.is_host")}
                order by p.seq ${order}
                limit $8) pg) as items,
            (select coalesce(json_agg(r.photo_id order by r.removed_at), '[]'::json) from (
               select r.photo_id, r.removed_at
                 from private.event_photo_removals r
                where w.member and not w.suspended and r.event_id = $1
                  and r.removed_at > coalesce($10::timestamptz, now()) - make_interval(secs => $11)
                order by r.removed_at
                limit $12) r) as removed,
            now() as server_time
       from allowance a left join w on true`,
    [
      ...accessParams(id, caller),
      EVENT_ALBUM_PAGE_SIZE + 1,
      after ?? before ?? null,
      since?.toISOString() ?? null,
      EVENT_CHAT_REMOVALS_OVERLAP_SECONDS,
      EVENT_CHAT_REMOVALS_CAP + 1,
    ],
  );
  checkAccess(row);

  // Items come newest first. An `after` page took the oldest (page + 1) after it: its extra is the newest.
  const hasMore = row.items.length > EVENT_ALBUM_PAGE_SIZE;
  const rows = !hasMore ? row.items : after !== undefined ? row.items.slice(1) : row.items.slice(0, EVENT_ALBUM_PAGE_SIZE);
  const now = Date.now();
  const items = rows.map((r) => toEventPhoto(r, id, storage, now));
  const lastSeq = Number(row.photo_last_seq ?? 0);
  let nextAfter: number | undefined;
  if (after !== undefined) nextAfter = hasMore ? items[0].seq : Math.max(after, lastSeq);
  else if (before === undefined) nextAfter = lastSeq;
  const reload = row.removed.length > EVENT_CHAT_REMOVALS_CAP;
  const body: EventAlbumPage = {
    items,
    ...(nextAfter !== undefined ? { nextAfter } : {}),
    hasMore,
    removedSince: reload ? [] : row.removed,
    ...(reload ? { reload: true as const } : {}),
    serverTime: new Date(row.server_time).toISOString(),
    ...(after === undefined && before === undefined ? { album: await readSummary(db, caller, id) } : {}),
  };
  return okPrivate(body);
};

/**
 * GET /api/events/[eventId]/album/[photoId]/download — EventPhotoDownload: a
 * link, for 10 minutes, that downloads the photo's JPEG as an attachment
 * named `sheltuh-{event}-{n}.jpg` (open it: no token needed). JSON rather
 * than a redirect, because the caller's token can't go with a browser's
 * navigation. Whoever can see the photo in the album (the same 404
 * otherwise); counts towards the album's reads. `private, no-store`.
 */
export const downloadAlbumPhoto: Handler<PhotoParams> = async (req, { eventId, photoId }, deps) => {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  const { db } = deps;
  await requireEventAlbumViewing(db);
  const storage = requireAlbumStorage(deps);
  const id = albumPathId(eventId, EVENT_NOT_FOUND);
  const photo = albumPathId(photoId, PHOTO_NOT_FOUND);
  const [row] = await db.query<AccessRow & { slug: string | null; seq: number | string | null }>(
    `with ${ACCESS_CTES}
     select a.ok, w.member, w.suspended, w.is_host, w.enabled, w.slug,
            (select p.seq from private.event_photos p
              where w.member and not w.suspended and p.id = $8 and p.event_id = $1 and ${photoVisible("$2", "w.is_host")}) as seq
       from allowance a left join w on true`,
    [...accessParams(id, caller), photo],
  );
  checkAccess(row);
  if (row.seq === null) throw new HttpError(404, PHOTO_NOT_FOUND);
  const signedAt = new Date();
  const filename = eventAlbumDownloadName(row.slug, Number(row.seq));
  const url = storage.presignGet(photoKey(id, photo, "full"), {
    signedAt,
    expiresSeconds: EVENT_ALBUM_DOWNLOAD_URL_SECONDS,
    download: { filename, contentType: "image/jpeg" },
  });
  const body: EventPhotoDownload = {
    url,
    filename,
    expiresAt: new Date(signedAt.getTime() + EVENT_ALBUM_DOWNLOAD_URL_SECONDS * 1000).toISOString(),
  };
  return okPrivate(body);
};

// ---------------------------------------------------------------------------
// Deleting and moderation
// ---------------------------------------------------------------------------

/**
 * DELETE /api/events/[eventId]/album/[photoId] — deletes the caller's own
 * photo, for everyone (its files are queued for deletion; reports keep their
 * copy). 204, idempotent; someone else's id, or an unknown one, is a silent
 * 204 too (nothing about other people's photos leaks). Always allowed,
 * switched on or not, but their own photo that an admin or members' reports
 * hid, or one with an open report, is left as it is until an admin shows it
 * again or closes the reports, so what Sheltüh is reviewing isn't destroyed
 * under it: 409 `under_review`. One statement, so the check and the delete
 * see the same rows.
 */
export const deleteAlbumPhoto: Handler<PhotoParams> = async (req, { eventId, photoId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  await requireEventAlbumTables(deps.db);
  const [row] = await deps.db.query<{ found: boolean; deleted: boolean }>(
    `with own as (
       select p.id,
              (p.hidden_by is null or p.hidden_by = 'host')
                and not exists (select 1 from private.user_reports r where r.album_photo_id = p.id and r.status = 'open') as deletable
         from private.event_photos p
        where p.id = $1 and p.event_id = $2 and p.uploader_id = $3
     ), gone as (
       delete from private.event_photos p using own o where p.id = o.id and o.deletable returning 1
     )
     select exists (select 1 from own) as found, exists (select 1 from gone) as deleted`,
    [albumPathId(photoId, PHOTO_NOT_FOUND), albumPathId(eventId, EVENT_NOT_FOUND), caller.userId],
  );
  if (row?.deleted) {
    drainEventMediaDeletionsSoon(deps);
    return noContentPrivate();
  }
  if (row?.found) throw conflict("It's under review, so it can't be deleted yet.", "under_review");
  return noContentPrivate();
};

const moderationLimited = () =>
  tooManyRequests("You've made a lot of moderation changes. Try again later.", windowSeconds(EVENT_CHAT_MODERATION_LIMIT.window));

function setHidden(hidden: boolean): Handler<PhotoParams> {
  return async (req, { eventId, photoId }, deps) => {
    const caller = await requireCaller(req, deps.verifyAccessToken);
    const { db } = deps;
    await requireEventAlbumTables(db);
    const input = parseChatHide(await readJson(req));
    const event = albumPathId(eventId, EVENT_NOT_FOUND);
    const photo = albumPathId(photoId, PHOTO_NOT_FOUND);
    const [{ result }] = await db.query<{ result: string }>(
      `select result from private.set_event_photo_hidden($1, $2, $3, $4, $5, $6, $7, $8::interval)`,
      [
        event,
        photo,
        caller.userId,
        caller.isAdmin,
        hidden,
        input.reason ?? null,
        EVENT_CHAT_MODERATION_LIMIT.hits,
        EVENT_CHAT_MODERATION_LIMIT.window,
      ],
    );
    switch (result) {
      case "hidden":
      case "shown":
      case "unchanged":
        return noContentPrivate();
      case "not_found":
        throw new HttpError(404, PHOTO_NOT_FOUND);
      case "hidden_by_sheltuh":
        throw conflict("Sheltüh hid this photo. Contact support to have it shown again.", "hidden_by_sheltuh");
      case "rate_limited":
        throw moderationLimited();
    }
    throw new Error(`Unexpected set_event_photo_hidden result: ${result}`);
  };
}

/**
 * POST /api/events/[eventId]/album/[photoId]/hide {reason?} — the event's
 * host or an admin hides a photo from members (logged). 204, also when it
 * already was; 404 for anyone else, or an unknown photo. Works whether
 * photos are switched on or off. Shares the host's 120 moderation changes an
 * hour with the chat (429).
 */
export const hideAlbumPhoto = setHidden(true);

/** POST …/unhide {reason?} — shows it again. A host can't show one Sheltüh hid: 409 `hidden_by_sheltuh`. */
export const unhideAlbumPhoto = setHidden(false);

/**
 * POST /api/events/[eventId]/album/[photoId]/remove {reason?} — admin:
 * deletes a photo for good (its files are queued for deletion and the queue
 * is worked straight after the response; reports keep their copies).
 * Logged. 204; 404 an unknown photo.
 */
export const removeAlbumPhoto: Handler<PhotoParams> = async (req, { eventId, photoId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  await requireEventAlbumTables(deps.db);
  const input = parseChatHide(await readJson(req));
  const [{ result }] = await deps.db.query<{ result: string }>(`select private.remove_event_photo($1, $2, $3, $4) as result`, [
    albumPathId(eventId, EVENT_NOT_FOUND),
    albumPathId(photoId, PHOTO_NOT_FOUND),
    admin.userId,
    input.reason ?? null,
  ]);
  if (result !== "removed") throw new HttpError(404, PHOTO_NOT_FOUND);
  drainEventMediaDeletionsSoon(deps);
  return noContentPrivate();
};

/**
 * PUT /api/events/[eventId]/album/settings {enabled} — the event's host (an
 * approved organiser) or an admin switches photos on or off ("Photos on"),
 * at any status. Off: members can neither see nor add photos; the host
 * still sees them. 200 EventAlbumSettings (also when unchanged); 403
 * organiser not approved; 404 not theirs; 409 `external` or `chat_locked`
 * (on while Sheltüh has locked the chat); 429 past 30 changes an hour (not
 * admins). Works whether viewing is switched on or off.
 */
export const setEventAlbumSettings: Handler<EventParams> = async (req, { eventId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  await requireEventAlbumTables(deps.db);
  const input = parseAlbumSettings(await readJson(req));
  const id = albumPathId(eventId, EVENT_NOT_FOUND);
  const [row] = await deps.db.query<{ result: string; enabled: boolean; locked: boolean }>(
    `select result, enabled, locked from private.set_event_album_settings($1, $2, $3, $4, $5, $6, $7::interval)`,
    [id, caller.userId, caller.isAdmin, input.enabled, EVENT_ALBUM_ON_BY_DEFAULT, EVENT_ALBUM_SETTINGS_LIMIT.hits, EVENT_ALBUM_SETTINGS_LIMIT.window],
  );
  switch (row.result) {
    case "updated":
    case "unchanged":
      return okPrivate({ eventId: id, enabled: row.enabled, locked: row.locked } satisfies EventAlbumSettings);
    case "not_found":
      throw new HttpError(404, EVENT_NOT_FOUND);
    case "not_approved":
      throw new HttpError(403, "Your organiser application must be approved before you can change this.");
    case "external":
      throw conflict("Tickets for this event are sold on another site, so it has no photos.", "external");
    case "locked":
      throw new HttpError(409, "Sheltüh turned this event's chat off. Contact support.", { enabled: "Sheltüh turned this chat off." }, {
        code: "chat_locked",
      });
    case "rate_limited":
      throw tooManyRequests("Too many changes. Try again later.", windowSeconds(EVENT_ALBUM_SETTINGS_LIMIT.window));
  }
  throw new Error(`Unexpected set_event_album_settings result: ${row.result}`);
};

/**
 * GET /api/admin/events/[eventId]/album?before — admin: any event's album,
 * hidden photos and suspended members' included, newest 60 first, with
 * links. Works whatever the switches say (moderation), with storage. Every
 * read is logged by ids only (the moderation log's `album_admin_read`, and
 * the server log).
 */
export const adminGetEventAlbum: Handler<EventParams> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const { db } = deps;
  await requireEventAlbumTables(db);
  const storage = requireAlbumStorage(deps);
  const before = parseSeqParam(new URL(req.url).searchParams.get("before"), "before");
  const id = albumPathId(eventId, EVENT_NOT_FOUND);
  const [event] = await db.query<{
    title: string;
    owner_user_id: string | null;
    display_name: string;
    album_enabled: boolean | null;
    locked_at: Date | null;
  }>(
    `select e.title, o.owner_user_id, o.display_name, c.album_enabled, c.locked_at
       from public.events e join public.organisers o on o.id = e.organiser_id
       left join private.event_chats c on c.event_id = e.id
      where e.id = $1`,
    [id],
  );
  if (!event) throw new HttpError(404, EVENT_NOT_FOUND);
  const rows = await db.query<{ photo: PhotoRow }>(
    `select ${photoJson("$4", "$5::uuid", "$6::text")} as photo
       from private.event_photos p ${PHOTO_JOINS}
      where p.event_id = $1 and ($2::bigint is null or p.seq < $2::bigint)
      order by p.seq desc limit $3`,
    [id, before ?? null, EVENT_ALBUM_PAGE_SIZE + 1, admin.userId, event.owner_user_id, event.display_name],
  );
  await db.query(`insert into private.event_chat_moderation_log (event_id, admin_id, action) values ($1, $2, 'album_admin_read')`, [
    id,
    admin.userId,
  ]);
  logAdminRead(admin.userId, `the album of event ${id}`);
  const now = Date.now();
  const body: AdminEventAlbumPage = {
    eventId: id,
    eventTitle: event.title,
    enabled: event.album_enabled ?? EVENT_ALBUM_ON_BY_DEFAULT,
    locked: event.locked_at !== null,
    items: rows.slice(0, EVENT_ALBUM_PAGE_SIZE).map((r) => toAdminEventPhoto(r.photo, id, storage, now)),
    hasMore: rows.length > EVENT_ALBUM_PAGE_SIZE,
  };
  return okPrivate(body);
};

/**
 * GET /api/admin/events/[eventId]/album/[photoId]/download — admin: as a
 * member's download (EventPhotoDownload, a 10-minute attachment link), for
 * any photo, hidden ones too, whatever the switches say. Each read is logged
 * by ids only (the moderation log's `album_admin_read` with the photo, and
 * the server log). 403 not an admin; 404 an unknown event or photo.
 */
export const adminDownloadAlbumPhoto: Handler<PhotoParams> = async (req, { eventId, photoId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const { db } = deps;
  await requireEventAlbumTables(db);
  const storage = requireAlbumStorage(deps);
  const id = albumPathId(eventId, EVENT_NOT_FOUND);
  const photo = albumPathId(photoId, PHOTO_NOT_FOUND);
  // The read is logged in the same statement that finds the photo, so no link goes out unlogged.
  const [row] = await db.query<{ slug: string | null; seq: number | string }>(
    `with p as (
       select p.seq, e.slug from private.event_photos p join public.events e on e.id = p.event_id
        where p.id = $2 and p.event_id = $1),
     logged as (
       insert into private.event_chat_moderation_log (event_id, admin_id, action, photo_id)
       select $1, $3, 'album_admin_read', $2 from p
       returning 1)
     select p.slug, p.seq from p`,
    [id, photo, admin.userId],
  );
  if (!row) throw new HttpError(404, PHOTO_NOT_FOUND);
  logAdminRead(admin.userId, `photo ${photo} of the album of event ${id}`);
  const signedAt = new Date();
  const filename = eventAlbumDownloadName(row.slug, Number(row.seq));
  const url = storage.presignGet(photoKey(id, photo, "full"), {
    signedAt,
    expiresSeconds: EVENT_ALBUM_DOWNLOAD_URL_SECONDS,
    download: { filename, contentType: "image/jpeg" },
  });
  const body: EventPhotoDownload = {
    url,
    filename,
    expiresAt: new Date(signedAt.getTime() + EVENT_ALBUM_DOWNLOAD_URL_SECONDS * 1000).toISOString(),
  };
  return okPrivate(body);
};
