/**
 * The event album's server side (docs/architecture.md, "Event album"):
 * whether it's switched on, migrated and has storage, input parsing, the SQL
 * the handlers share, object keys and signed links, and the records they
 * answer with. The rules themselves are lib/event-album-rules.ts; the
 * handlers lib/server/handlers/event-album.ts; the atomic steps
 * supabase/migrations/20270108000000_event_album.sql.
 */
import { eventAlbumUploadsEnabled, eventAlbumViewingEnabled } from "@/lib/event-album-flag";
import {
  EVENT_ALBUM_CAPTION_MAX_LENGTH,
  EVENT_ALBUM_CLAIM_WITHIN_MINUTES,
  EVENT_ALBUM_EVENT_PHOTO_CAP,
  EVENT_ALBUM_MAX_UPLOAD_BYTES,
  EVENT_ALBUM_MEMBER_PHOTO_CAP,
  EVENT_ALBUM_ON_BY_DEFAULT,
  EVENT_ALBUM_UPLOAD_TYPES,
  EVENT_ALBUM_UPLOADS_CLOSE_AFTER_END_HOURS,
  EVENT_ALBUM_UPLOADS_OPEN_BEFORE_START_HOURS,
  EVENT_ALBUM_URL_LIFETIME_SECONDS,
  EVENT_ALBUM_URL_WINDOW_SECONDS,
  eventAlbumTimes,
  type EventAlbumUploadType,
} from "@/lib/event-album-rules";
import { EVENT_CHAT_TICKET_REQUIRED } from "@/lib/event-chat-rules";
import type { Caller } from "./auth";
import { pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";
import { chatHostSql } from "./event-chat";
import { HttpError } from "./http";
import { parseMessageText } from "./message-input";
import type { ObjectStorage } from "./object-storage";
import { isUuid } from "./pagination";
import { containsLink } from "./profile-input";
import { tablesReady } from "./schema-ready";
import type { AdminEventPhoto, EventAlbumSummary, EventPhoto } from "./types";
import { fail } from "./validation";

/** Whether 20270108000000_event_album.sql is applied. */
export const eventAlbumReady = tablesReady(
  "private.event_photo_uploads",
  "private.event_photos",
  "private.event_photo_removals",
  "private.event_media_deletions",
  "private.album_report_copies",
);

export const EVENT_ALBUM_UNAVAILABLE = "Event photos aren't available yet.";
export const PHOTO_NOT_FOUND = "Photo not found.";

/** 503 `event_album_unavailable` until the migration is applied. Everything that touches the tables. */
export async function requireEventAlbumTables(db: Db): Promise<void> {
  if (!(await eventAlbumReady(db))) throw new HttpError(503, EVENT_ALBUM_UNAVAILABLE, undefined, { code: "event_album_unavailable" });
}

/** 503 `event_album_off` while photo viewing is switched off (lib/event-album-flag.ts), then the tables. */
export async function requireEventAlbumViewing(db: Db): Promise<void> {
  if (!eventAlbumViewingEnabled()) throw new HttpError(503, "Event photos are switched off.", undefined, { code: "event_album_off" });
  await requireEventAlbumTables(db);
}

/** 503 `album_uploads_off` while adding photos is switched off; viewing must be on too. */
export async function requireEventAlbumUploads(db: Db): Promise<void> {
  await requireEventAlbumViewing(db);
  if (!eventAlbumUploadsEnabled()) {
    throw new HttpError(503, "Adding photos is switched off for now.", undefined, { code: "album_uploads_off" });
  }
}

/** The album's storage, or 503 `album_storage_unavailable` when R2 isn't configured. */
export function requireAlbumStorage(deps: Pick<Deps, "albumStorage">): ObjectStorage {
  const storage = deps.albumStorage();
  if (!storage) throw new HttpError(503, "Event photos aren't available right now.", undefined, { code: "album_storage_unavailable" });
  return storage;
}

/** The rules' hours as the database functions take them (intervals). */
export const UPLOADS_OPEN_BEFORE = `${EVENT_ALBUM_UPLOADS_OPEN_BEFORE_START_HOURS} hours`;
export const UPLOADS_CLOSE_AFTER = `${EVENT_ALBUM_UPLOADS_CLOSE_AFTER_END_HOURS} hours`;
export const CLAIM_WITHIN = `${EVENT_ALBUM_CLAIM_WITHIN_MINUTES} minutes`;

// ---------------------------------------------------------------------------
// Object keys and links
// ---------------------------------------------------------------------------

/** Where the phone or browser uploads: built here from the event, the caller's account and a fresh upload id. */
export function stagedPhotoKey(eventId: string, userId: string, uploadId: string): string {
  return `staged/${eventId}/${userId}/${uploadId}`;
}

/** Where the server writes a photo's files (the trigger event_photos_removed builds the same). */
export function photoKey(eventId: string, photoId: string, size: "full" | "thumb"): string {
  return `p/${eventId}/${photoId}/${size === "full" ? "full.jpg" : "thumb.webp"}`;
}

/** Cache-Control stored with each file: it never changes (a new photo is a new id). */
export const PHOTO_CACHE_CONTROL = "private, max-age=86400, immutable";

/** The start of the hour `now` is in: every link signed within it is the same link. */
export function linkWindowStart(now: number): Date {
  const window = EVENT_ALBUM_URL_WINDOW_SECONDS * 1000;
  return new Date(Math.floor(now / window) * window);
}

/** A photo's thumbnail and full links, signed for the hour `now` is in (EVENT_ALBUM_URL_LIFETIME_SECONDS from its start). */
export function photoLinks(storage: ObjectStorage, eventId: string, photoId: string, now: number): { thumbUrl: string; fullUrl: string } {
  const signedAt = linkWindowStart(now);
  const expiresSeconds = EVENT_ALBUM_URL_LIFETIME_SECONDS;
  return {
    thumbUrl: storage.presignGet(photoKey(eventId, photoId, "thumb"), { signedAt, expiresSeconds }),
    fullUrl: storage.presignGet(photoKey(eventId, photoId, "full"), { signedAt, expiresSeconds }),
  };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/**
 * An id in the path (the event's or the photo's), in lower case: object keys
 * and the key checks are lower case, so an upper-case UUID must not reach
 * them. Malformed can't exist, so it's the same 404 as an unknown one.
 */
export function albumPathId(value: string, notFound: string): string {
  if (!isUuid(value)) throw new HttpError(404, notFound);
  return value.toLowerCase();
}

function onlyKeys(body: Record<string, unknown>, keys: string[], errors: Record<string, string>): void {
  const extra = Object.keys(body).filter((key) => !keys.includes(key));
  if (extra.length > 0) errors[extra[0]] = "Not a field this takes.";
}

/** POST …/album/uploads {contentType, sizeBytes}. 413 over EVENT_ALBUM_MAX_UPLOAD_BYTES. */
export function parseAlbumUploadRequest(body: Record<string, unknown>): { contentType: EventAlbumUploadType; sizeBytes: number } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["contentType", "sizeBytes"], errors);
  const { contentType, sizeBytes } = body;
  if (Number.isSafeInteger(sizeBytes) && (sizeBytes as number) > EVENT_ALBUM_MAX_UPLOAD_BYTES) {
    throw new HttpError(413, "That photo is too large to add.", { sizeBytes: "At most 8 MB: shrink it first." });
  }
  if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) < 1) errors.sizeBytes = "The file's size in bytes.";
  const type = typeof contentType === "string" ? contentType.toLowerCase() : "";
  if (!(EVENT_ALBUM_UPLOAD_TYPES as readonly string[]).includes(type)) errors.contentType = "A JPEG, PNG or WebP photo.";
  if (Object.keys(errors).length > 0) fail(errors);
  return { contentType: type as EventAlbumUploadType, sizeBytes: sizeBytes as number };
}

/** POST …/album {uploadId, caption?}: the upload id (lower case) and the cleaned caption (one line), or null. */
export function parseAlbumAdd(body: Record<string, unknown>): { uploadId: string; caption: string | null } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["uploadId", "caption"], errors);
  if (typeof body.uploadId !== "string" || !isUuid(body.uploadId)) errors.uploadId = "The uploadId from asking to upload.";
  let caption: string | null = null;
  if (body.caption !== undefined && body.caption !== null && body.caption !== "") {
    const text = parseMessageText(body.caption, "caption", errors, {
      allowLinks: true,
      label: "Captions",
      maxLength: EVENT_ALBUM_CAPTION_MAX_LENGTH,
    });
    if (text && containsLink(text)) errors.caption = "Captions can't include links.";
    // One line: runs of whitespace, line breaks included, become one space.
    caption = text ? text.replace(/\s+/g, " ").trim() || null : null;
  }
  if (Object.keys(errors).length > 0) fail(errors);
  return { uploadId: (body.uploadId as string).toLowerCase(), caption };
}

/** PUT …/album/settings {enabled}. */
export function parseAlbumSettings(body: Record<string, unknown>): { enabled: boolean } {
  const errors: Record<string, string> = {};
  onlyKeys(body, ["enabled"], errors);
  if (typeof body.enabled !== "boolean") errors.enabled = "Must be true or false.";
  if (Object.keys(errors).length > 0) fail(errors);
  return { enabled: body.enabled as boolean };
}

/** Whether a POST /api/reports body is about an album photo. */
export const isEventPhotoReport = (body: Record<string, unknown>) => body.albumPhotoId !== undefined && body.albumPhotoId !== null;

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

/**
 * SQL: the photo aliased `p` can be seen by `viewer`. `host`: SQL that's
 * true (never null) when the viewer is the event's host, who sees hidden
 * photos (marked) and every member's, blocks or not (as in the chat, so
 * nobody can hide from the album's moderation). Nobody else sees a hidden
 * photo, its uploader included; photos of suspended members are left out,
 * and so, for anyone but the host, are those between members who block one
 * another either way.
 */
export function photoVisible(viewer: string, host: string): string {
  return `(p.hidden_at is null or ${host})
    and (p.uploader_id = ${viewer} or (
      not exists (select 1 from private.social_suspensions s where s.user_id = p.uploader_id)
      and (${host} or not exists (select 1 from public.user_blocks b
                       where (b.blocker_id = ${viewer} and b.blocked_id = p.uploader_id)
                          or (b.blocker_id = p.uploader_id and b.blocked_id = ${viewer})))))`;
}

/** SQL: a photo aliased `p` as JSON, its uploader as the viewer sees them (the member row `um`, the profile `up`). */
export function photoJson(viewer: string, hostId: string, hostName: string): string {
  return `json_build_object(
    'photoId', p.id, 'seq', p.seq, 'width', p.width, 'height', p.height, 'caption', p.caption,
    'addedAt', p.created_at, 'hiddenBy', p.hidden_by, 'chatMemberId', um.public_id,
    'displayName', coalesce(case when p.uploader_id = ${hostId} then ${hostName} end, up.display_name, 'Former member'),
    'isHost', coalesce(p.uploader_id = ${hostId}, false),
    'fromYou', p.uploader_id = ${viewer})`;
}

/** The joins photoJson needs, after `from private.event_photos p`. */
export const PHOTO_JOINS = `
  join private.event_chat_members um on um.event_id = p.event_id and um.user_id = p.uploader_id
  left join public.profiles up on up.user_id = p.uploader_id`;

/** A photo as photoJson built it. */
export interface PhotoRow {
  photoId: string;
  seq: number | string;
  width: number;
  height: number;
  caption: string | null;
  addedAt: string;
  hiddenBy: "host" | "admin" | "reports" | null;
  chatMemberId: string;
  displayName: string;
  isHost: boolean;
  fromYou: boolean;
}

const iso = (value: string | Date) => new Date(value).toISOString();

/** Where a member gets a link that downloads a photo with its file name (GET with the token: EventPhotoDownload). */
export function photoDownloadPath(eventId: string, photoId: string): string {
  return `/api/events/${eventId}/album/${photoId}/download`;
}

/** The admin's equivalent: any photo, hidden ones too, and each read is logged. */
export function adminPhotoDownloadPath(eventId: string, photoId: string): string {
  return `/api/admin/events/${eventId}/album/${photoId}/download`;
}

export function toEventPhoto(row: PhotoRow, eventId: string, storage: ObjectStorage, now: number): EventPhoto {
  return {
    photoId: row.photoId,
    seq: Number(row.seq),
    width: row.width,
    height: row.height,
    ...(row.caption ? { caption: row.caption } : {}),
    addedAt: iso(row.addedAt),
    uploader: { chatMemberId: row.chatMemberId, displayName: row.displayName, isHost: row.isHost },
    fromYou: row.fromYou,
    ...photoLinks(storage, eventId, row.photoId, now),
    downloadUrl: photoDownloadPath(eventId, row.photoId),
    ...(row.hiddenBy ? { hidden: true as const } : {}),
  };
}

export function toAdminEventPhoto(row: PhotoRow, eventId: string, storage: ObjectStorage, now: number): AdminEventPhoto {
  return {
    photoId: row.photoId,
    seq: Number(row.seq),
    width: row.width,
    height: row.height,
    ...(row.caption ? { caption: row.caption } : {}),
    addedAt: iso(row.addedAt),
    uploader: { chatMemberId: row.chatMemberId, displayName: row.displayName, isHost: row.isHost },
    ...photoLinks(storage, eventId, row.photoId, now),
    downloadUrl: adminPhotoDownloadPath(eventId, row.photoId),
    ...(row.hiddenBy ? { hiddenBy: row.hiddenBy } : {}),
  };
}

// ---------------------------------------------------------------------------
// The album's summary
// ---------------------------------------------------------------------------

/** What albumSummarySql reads. */
export interface AlbumSummaryRow {
  now: Date | string;
  starts_at: Date | string;
  ends_at: Date | string;
  listed: boolean;
  is_host: boolean;
  member: boolean;
  suspended: boolean;
  enabled: boolean;
  locked: boolean;
  visible: number | null;
  mine: number;
  total: number;
}

/**
 * The caller's view of an event's album, in one statement. $1 event, $2
 * caller, $3 the default (EVENT_ALBUM_ON_BY_DEFAULT), $4 their confirmed
 * email, $5 whether members need a ticket. Read-only (the chat's state takes
 * a member whose ticket has gone out of the chat).
 */
export function albumSummarySql(): string {
  const host = chatHostSql("$2");
  return `
    with st as (
      select now() as now, e.id as event_id, e.starts_at, e.ends_at,
             (e.status = 'published' and e.ticketing_mode = 'sheltuh') as listed,
             ${host} as is_host,
             (x.user_id is not null and x.left_at is null
                and (${host} or not $5::boolean
                     or ($4::text is not null
                         and exists (select 1 from private.member_held_tickets($2, $4::text) h where h.event_id = e.id)))) as member,
             exists (select 1 from private.social_suspensions s where s.user_id = $2) as suspended,
             coalesce(coalesce(c.album_enabled, $3::boolean), false) as enabled,
             c.locked_at is not null as locked
        from public.events e
        join public.organisers o on o.id = e.organiser_id
        left join private.event_chats c on c.event_id = e.id
        left join private.event_chat_members x on x.event_id = e.id and x.user_id = $2
       where e.id = $1)
    select st.now, st.starts_at, st.ends_at, st.listed, st.is_host, st.member, st.suspended, st.enabled, st.locked,
           case when st.member or st.is_host then
             (select count(*)::int from private.event_photos p where p.event_id = st.event_id and ${photoVisible("$2", "st.is_host")})
           end as visible,
           (select count(*)::int from private.event_photos p where p.event_id = st.event_id and p.uploader_id = $2) as mine,
           (select count(*)::int from private.event_photos p where p.event_id = st.event_id) as total
      from st`;
}

export function toEventAlbumSummary(row: AlbumSummaryRow): EventAlbumSummary {
  const now = new Date(row.now).getTime();
  const times = eventAlbumTimes(row.starts_at, row.ends_at);
  const isHost = row.is_host === true;
  const member = row.member === true;
  const enabled = row.enabled === true;
  const locked = row.locked === true;
  const open = now >= times.uploadsOpenAt.getTime() && now < times.uploadsCloseAt.getTime();
  const left = Math.max(0, Math.min(EVENT_ALBUM_MEMBER_PHOTO_CAP - row.mine, EVENT_ALBUM_EVENT_PHOTO_CAP - row.total));
  const canUpload = member && row.suspended === false && enabled && !locked && open && left > 0;
  return {
    enabled,
    locked,
    uploadsOpenAt: times.uploadsOpenAt.toISOString(),
    uploadsCloseAt: times.uploadsCloseAt.toISOString(),
    deletesAt: times.deletesAt.toISOString(),
    // Members and the host only (and for members only while the album is on).
    photoCount: (member || isHost) && (enabled || isHost) && typeof row.visible === "number" ? row.visible : null,
    yourPhotoCount: row.mine,
    uploadsLeft: member && enabled && !locked && open ? left : 0,
    canUpload,
  };
}

/**
 * The album's summary for GET …/chat (EventChatState.album): undefined while
 * viewing is switched off, before the migration, or for an event that isn't
 * listed. Never fails the chat's state: an error is logged and left out.
 */
export async function albumSummaryForChat(db: Db, caller: Pick<Caller, "userId" | "email" | "emailVerified">, eventId: string): Promise<EventAlbumSummary | undefined> {
  try {
    if (!eventAlbumViewingEnabled() || !(await eventAlbumReady(db))) return undefined;
    const [row] = await db.query<AlbumSummaryRow>(albumSummarySql(), [
      eventId,
      caller.userId,
      EVENT_ALBUM_ON_BY_DEFAULT,
      caller.emailVerified && caller.email ? caller.email : null,
      EVENT_CHAT_TICKET_REQUIRED,
    ]);
    return row?.listed ? toEventAlbumSummary(row) : undefined;
  } catch (err) {
    console.error("Event chat: reading the album's summary failed:", pgErrorCode(err) ?? "unknown error");
    return undefined;
  }
}
