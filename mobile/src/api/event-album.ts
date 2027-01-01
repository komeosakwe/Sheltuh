import type {
  EventAlbumAddInput,
  EventAlbumPage,
  EventAlbumSettings,
  EventAlbumUpload,
  EventAlbumUploadInput,
  EventPhoto,
  EventPhotoDownload,
  EventPhotoReportInput,
  ReportReceipt,
} from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { NotFoundError } from "./events";
import { isUuid } from "./ids";

/**
 * An event's photo album (docs/architecture.md, "Event album"), over the API the web uses (lib/api/event-album.ts),
 * with the account's token. An album the account isn't in is NotFoundError, and so is an id that isn't a uuid (no
 * request is made). The server answers ApiError 503 with `code` `event_album_off` (switched off),
 * `event_album_unavailable` (not ready yet) or `album_storage_unavailable` (no storage): isEventAlbumUnavailable, hide
 * the album for those; `album_uploads_off`: hide only adding photos. 409 `album_off`: the host has switched photos off.
 *
 * Adding a photo: createAlbumUpload (type and exact size; convert HEIC to JPEG first, and keep it under
 * EVENT_ALBUM_MAX_UPLOAD_BYTES), putAlbumUpload (the bytes straight to storage, signed), then addAlbumPhoto. 409
 * `upload_not_received`: the upload hadn't finished, try the last step again; 410 `upload_gone`: start again.
 *
 * `thumbUrl` and `fullUrl` are signed for 1 to 2 hours and are the same for every read within an hour: cache images
 * by `photoId` (not the URL), and read the album again for fresh links once one stops working.
 */

/** The server has no album for now (switched off, not set up, or no such route): hide every way in. */
export function isEventAlbumUnavailable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 503) {
    const code = error.body?.code;
    return code === "event_album_off" || code === "event_album_unavailable" || code === "album_storage_unavailable";
  }
  return error.bodyMissing && (error.status === 404 || error.status === 405);
}

function checked(id: string): string {
  if (!isUuid(id)) throw new NotFoundError();
  return id;
}

const album = (eventId: string) => `/events/${checked(eventId)}/album`;
const photo = (eventId: string, photoId: string) => `${album(eventId)}/${checked(photoId)}`;

/** The API's own 404 as NotFoundError; anything else as it came. */
async function found<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && !error.bodyMissing) throw new NotFoundError(error.message);
    throw error;
  }
}

/** Photos, newest first: the newest 60 (with the album's summary), or `after` / `before` a seq. */
export async function getEventAlbum(
  api: ApiClient,
  eventId: string,
  page: { after?: number; before?: number; since?: string } = {},
  signal?: AbortSignal,
): Promise<EventAlbumPage> {
  const qs: string[] = [];
  if (page.after !== undefined) qs.push(`after=${Math.trunc(page.after)}`);
  if (page.before !== undefined) qs.push(`before=${Math.trunc(page.before)}`);
  if (page.since) qs.push(`since=${encodeURIComponent(page.since)}`);
  return found(api.request<EventAlbumPage>(`${album(eventId)}${qs.length ? `?${qs.join("&")}` : ""}`, { signal }));
}

/** Step 1: where to upload one photo. ApiError 403, 409 (`album_off`, `uploads_closed`, `album_full`, `member_full`), 413, 429. */
export async function createAlbumUpload(api: ApiClient, eventId: string, input: EventAlbumUploadInput): Promise<EventAlbumUpload> {
  return found(api.request<EventAlbumUpload>(`${album(eventId)}/uploads`, { method: "POST", body: input }));
}

/** Step 2: the file's bytes to storage (not the API: no token), with exactly the signed headers. Throws on failure. */
export async function putAlbumUpload(upload: EventAlbumUpload, file: Blob, signal?: AbortSignal): Promise<void> {
  const res = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: file, signal });
  if (!res.ok) throw new Error(`Photo upload failed (HTTP ${res.status}).`);
}

/** Step 3: adds it. The photo (also for one already added). ApiError 400 `unsupported_photo`, 409, 410 `upload_gone`. */
export async function addAlbumPhoto(api: ApiClient, eventId: string, input: EventAlbumAddInput): Promise<EventPhoto> {
  checked(input.uploadId);
  return found(api.request<EventPhoto>(album(eventId), { method: "POST", body: input }));
}

/** A 10-minute link that downloads the photo as `sheltuh-{event}-{n}.jpg` (no token needed to open it). */
export async function getAlbumPhotoDownload(api: ApiClient, eventId: string, photoId: string): Promise<EventPhotoDownload> {
  return found(api.request<EventPhotoDownload>(`${photo(eventId, photoId)}/download`));
}

/**
 * Deletes the account's own photo, for everyone. Idempotent: one already gone is NotFoundError, which is what they
 * wanted. ApiError 409 `under_review` while it has an open report or Sheltüh has hidden it: it stays until the review
 * is over (isUnderReview), so nothing on screen may say it's gone.
 */
export async function deleteAlbumPhoto(api: ApiClient, eventId: string, photoId: string): Promise<void> {
  await found(api.request<void>(photo(eventId, photoId), { method: "DELETE", noContent: true }));
}

/** A delete refused because the photo is under review (409 `under_review`). */
export function isUnderReview(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.body?.code === "under_review";
}

/** Reports a photo to Sheltüh. `includes_me` and `child` hide it at once. ApiError 400 their own, 429. */
export async function reportAlbumPhoto(api: ApiClient, report: EventPhotoReportInput): Promise<ReportReceipt> {
  checked(report.albumPhotoId);
  return found(api.request<ReportReceipt>("/reports", { method: "POST", body: report }));
}

// The host's.

/** Hides a photo from members. NotFoundError for anyone but the host; ApiError 429 past 120 changes an hour. */
export async function hideAlbumPhoto(api: ApiClient, eventId: string, photoId: string, reason?: string): Promise<void> {
  await found(api.request<void>(`${photo(eventId, photoId)}/hide`, { method: "POST", body: reason ? { reason } : {}, noContent: true }));
}

/** Shows it again. ApiError 409 `hidden_by_sheltuh` when Sheltüh hid it. */
export async function unhideAlbumPhoto(api: ApiClient, eventId: string, photoId: string): Promise<void> {
  await found(api.request<void>(`${photo(eventId, photoId)}/unhide`, { method: "POST", body: {}, noContent: true }));
}

/** "Photos on". ApiError 409 `chat_locked` / `external`, 403 organiser not approved, 429. */
export async function setEventAlbumSettings(api: ApiClient, eventId: string, enabled: boolean): Promise<EventAlbumSettings> {
  return found(api.request<EventAlbumSettings>(`${album(eventId)}/settings`, { method: "PUT", body: { enabled } }));
}
