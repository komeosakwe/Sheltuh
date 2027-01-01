import { apiFetch, type GetToken } from "./client";
import type {
  AdminEventAlbumPage,
  EventAlbumAddInput,
  EventAlbumPage,
  EventAlbumSettings,
  EventAlbumUpload,
  EventAlbumUploadInput,
  EventPhoto,
  EventPhotoDownload,
  EventPhotoModerationInput,
  EventPhotoReportInput,
  ReportReceipt,
} from "./types";

/**
 * The event album (docs/architecture.md, "Event album"): photos in an event's
 * chat, for its members and host. Every call needs a signed-in member;
 * viewing and adding a verified email too. The server answers 503
 * `event_album_off` while photos are switched off, `album_uploads_off` while
 * only adding them is, `album_storage_unavailable` without storage, and
 * `event_album_unavailable` before its migration: hide the album (or its add
 * button) for those. An album the caller isn't in is always ApiError 404;
 * 409 `album_off` while the host has switched it off.
 *
 * Adding a photo, three steps: createAlbumUpload (the type and exact size),
 * PUT the file's bytes to `upload.url` with exactly `upload.headers` (no
 * token: it's signed), then addAlbumPhoto with the upload id. 409
 * `upload_not_received` from the last step: the PUT hadn't finished, try
 * again; 410 `upload_gone`: start again. The server re-encodes the photo
 * (no location or camera details survive).
 *
 * Links (`thumbUrl`, `fullUrl`) are signed for 1 to 2 hours and identical for
 * every read in the same hour, so images can be cached by them; read the page
 * again for fresh ones.
 */

const album = (eventId: string) => `/events/${encodeURIComponent(eventId)}/album`;
const photo = (eventId: string, photoId: string) => `${album(eventId)}/${encodeURIComponent(photoId)}`;

/**
 * Photos, newest first: the newest 60 by default (with the album's summary), `after` a seq the ones added since,
 * `before` the 60 before it. `since`: the previous answer's serverTime, for `removedSince`.
 */
export async function getEventAlbum(
  eventId: string,
  getToken: GetToken,
  page: { after?: number; before?: number; since?: string } = {},
  signal?: AbortSignal,
) {
  const token = await getToken();
  const qs = new URLSearchParams();
  if (page.after !== undefined) qs.set("after", String(page.after));
  if (page.before !== undefined) qs.set("before", String(page.before));
  if (page.since) qs.set("since", page.since);
  const query = qs.toString();
  return apiFetch<EventAlbumPage>(`${album(eventId)}${query ? `?${query}` : ""}`, { token, signal });
}

/** Step 1: where to PUT one photo. ApiError 403, 404, 409 `album_off` / `uploads_closed` / `album_full` / `member_full`, 413, 429. */
export async function createAlbumUpload(eventId: string, input: EventAlbumUploadInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventAlbumUpload>(`${album(eventId)}/uploads`, { method: "POST", body: input, token });
}

/** Step 2: the file's bytes to R2 (not this API), with exactly the signed headers. Throws on a failed upload. */
export async function putAlbumUpload(upload: EventAlbumUpload, file: Blob, signal?: AbortSignal): Promise<void> {
  const res = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: file, signal, credentials: "omit" });
  if (!res.ok) throw new Error(`Photo upload failed (HTTP ${res.status}).`);
}

/** Step 2's failure: `status` 0 when the request never got an answer (offline, refused, cancelled by the network). */
export class AlbumPutError extends Error {
  constructor(public readonly status: number) {
    super(status === 0 ? "Photo upload failed (no connection)." : `Photo upload failed (HTTP ${status}).`);
    this.name = "AlbumPutError";
  }
}

/**
 * Step 2 with progress (the website's upload tray): an XMLHttpRequest, since fetch can't report how much of a body
 * has gone. `onProgress` gets the fraction sent, 0 to 1. Rejects with AlbumPutError, or an AbortError once `signal`
 * aborts. The signed `content-length` is the browser's to send (it can't be set by script; the body is that size).
 */
export function putAlbumUploadWithProgress(
  upload: EventAlbumUpload,
  file: Blob,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", upload.url);
    for (const [name, value] of Object.entries(upload.headers)) {
      if (!/^(content-length|host)$/i.test(name)) xhr.setRequestHeader(name, value);
    }
    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => signal?.removeEventListener("abort", onAbort);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(1, event.loaded / event.total));
    };
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve();
      } else reject(new AlbumPutError(xhr.status));
    };
    xhr.onerror = () => {
      done();
      reject(new AlbumPutError(0));
    };
    xhr.ontimeout = xhr.onerror;
    xhr.onabort = () => {
      done();
      reject(new DOMException("Aborted", "AbortError"));
    };
    xhr.send(file);
  });
}

/** Step 3: adds the uploaded photo. The photo (201, or 200 for one already added). ApiError 400 `unsupported_photo`, 409, 410. */
export async function addAlbumPhoto(eventId: string, input: EventAlbumAddInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventPhoto>(album(eventId), { method: "POST", body: input, token });
}

/** A 10-minute link that downloads the photo as `sheltuh-{event}-{n}.jpg` (navigate to it). */
export async function getAlbumPhotoDownload(eventId: string, photoId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventPhotoDownload>(`${photo(eventId, photoId)}/download`, { token });
}

/**
 * Deletes the caller's own photo, for everyone. Idempotent: someone else's photo, or one already gone, is a silent
 * success too. ApiError 409 `under_review` when it's theirs but Sheltüh is reviewing it (an open report, or hidden by
 * an admin or by reports): it stays until that's done.
 */
export async function deleteAlbumPhoto(eventId: string, photoId: string, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(photo(eventId, photoId), { method: "DELETE", token });
}

/** Reports a photo. `includes_me` and `child` hide it at once. 201, or 200 adding to their open report. */
export async function reportAlbumPhoto(input: EventPhotoReportInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<ReportReceipt>("/reports", { method: "POST", body: input, token });
}

/** Host or admin: hides a photo from members. */
export async function hideAlbumPhoto(eventId: string, photoId: string, input: EventPhotoModerationInput, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${photo(eventId, photoId)}/hide`, { method: "POST", body: input, token });
}

/** Host or admin: shows it again. ApiError 409 `hidden_by_sheltuh` for a host. */
export async function unhideAlbumPhoto(eventId: string, photoId: string, input: EventPhotoModerationInput, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${photo(eventId, photoId)}/unhide`, { method: "POST", body: input, token });
}

/** Host or admin: "Photos on". ApiError 409 `chat_locked` turning it on while Sheltüh has locked the chat. */
export async function setEventAlbumSettings(eventId: string, enabled: boolean, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventAlbumSettings>(`${album(eventId)}/settings`, { method: "PUT", body: { enabled }, token });
}

/** Admin: any event's album, hidden photos included (each read is logged). */
export async function adminGetEventAlbum(eventId: string, getToken: GetToken, before?: number) {
  const token = await getToken();
  const qs = before !== undefined ? `?before=${before}` : "";
  return apiFetch<AdminEventAlbumPage>(`/admin/events/${encodeURIComponent(eventId)}/album${qs}`, { token });
}

/**
 * Admin: a 10-minute link that downloads any photo, hidden ones too (AdminEventPhoto.downloadUrl; each read is
 * logged). ApiError 404 for an unknown photo.
 */
export async function adminGetAlbumPhotoDownload(eventId: string, photoId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<EventPhotoDownload>(
    `/admin/events/${encodeURIComponent(eventId)}/album/${encodeURIComponent(photoId)}/download`,
    { token },
  );
}

/** Admin: deletes a photo for good (its files too). */
export async function adminRemoveAlbumPhoto(eventId: string, photoId: string, input: EventPhotoModerationInput, getToken: GetToken) {
  const token = await getToken();
  await apiFetch<void>(`${photo(eventId, photoId)}/remove`, { method: "POST", body: input, token });
}
