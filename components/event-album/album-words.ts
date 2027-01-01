import { isSessionExpired } from "@/components/messages/shared";
import { ApiError } from "@/lib/api/client";
import type { EventAlbumSummary, EventPhoto } from "@/lib/api/types";
import { EVENT_ALBUM_MEMBER_PHOTO_CAP } from "@/lib/event-album-rules";
import { EVENT_MEDIA_KEEP_DAYS } from "@/lib/event-chat-rules";
import { eventAlbumUploadsEnabled, eventAlbumViewingEnabled } from "@/lib/event-album-flag";
import { chatDate } from "@/lib/event-chat-view";
import { formatDayTime } from "@/lib/format";
import { errorCode } from "@/components/event-chat/shared";

/**
 * The album's words and the decisions behind them (docs/design/event-chat.md §5.9 to §5.11, §6): pure, so the page,
 * the viewer, the upload tray and their tests share one copy.
 */

/** Photos picked at once, at most (§5.10: the least of 10, what's left of their 30 and the album's 1,000). */
export const PICK_AT_ONCE = 10;

/** An action's sentence when the session has gone (as the chat's). */
export const SESSION_ACTION = "Your session has expired. Sign in again, then try again.";

/** "1 photo", "48 photos". */
export function photosText(count: number): string {
  return `${count} ${count === 1 ? "photo" : "photos"}`;
}

/** The photo's alt text: its caption, else who took it (§4.2, §5.9). */
export function photoAlt(photo: Pick<EventPhoto, "caption" | "uploader" | "fromYou">): string {
  const caption = photo.caption?.trim();
  if (caption) return caption;
  return photo.fromYou ? "Photo by you" : `Photo by ${photo.uploader.displayName}`;
}

/** A tile's name: the caption, else "Photo 3 of 48", then who added it; hidden ones say so (§5.9). */
export function tileLabel(photo: EventPhoto, index: number, total: number): string {
  const caption = photo.caption?.trim();
  const who = photo.fromYou ? "added by you" : `added by ${photo.uploader.displayName}`;
  const base = caption ? `${caption}, ${who}` : `Photo ${index + 1} of ${Math.max(total, index + 1)}, ${who}`;
  return photo.hidden ? `${base}, hidden from members` : base;
}

/** "Added by Mia T. · Sat 14 Nov, 11:02 pm" ("by you"). */
export function addedByLine(photo: EventPhoto, now: Date, timeZone: string): string {
  const who = photo.fromYou ? "you" : photo.uploader.displayName;
  return `Added by ${who} · ${formatDayTime(photo.addedAt, now, timeZone)}`;
}

/** The line under the album's actions (§5.9 item 3). */
export function albumNotice(summary: EventAlbumSummary, now: Date, timeZone: string): string {
  const deletes = chatDate(summary.deletesAt, now, timeZone);
  if (now.getTime() >= Date.parse(summary.uploadsCloseAt)) {
    return `Adding photos closed on ${chatDate(summary.uploadsCloseAt, now, timeZone)}. Deleted on ${deletes}.`;
  }
  return `For people at this event. Ask before you post someone. Deleted on ${deletes}.`;
}

/** The empty album's line (§5.14). */
export function emptyLine(summary: EventAlbumSummary, now: Date): string {
  return now.getTime() < Date.parse(summary.uploadsCloseAt) ? "Add yours during or after the event." : "No one added photos.";
}

/**
 * Whether the web shows "Add photos": the uploads flag, and the server's say-so (which knows the times, caps and
 * locks). With nothing left of their 30 or the album's 1,000 it still shows while photos are being taken, so a tap
 * can say why nothing can be added (§5.10).
 */
export function canAdd(summary: EventAlbumSummary | undefined, now: Date = new Date()): boolean {
  if (!summary || !eventAlbumUploadsEnabled()) return false;
  if (summary.canUpload) return true;
  const open = now.getTime() >= Date.parse(summary.uploadsOpenAt) && now.getTime() < Date.parse(summary.uploadsCloseAt);
  return summary.uploadsLeft === 0 && summary.enabled && !summary.locked && open;
}

/** Whether the album can be shown at all (the viewing flag and a summary from the server). */
export function albumShown(summary: EventAlbumSummary | undefined): summary is EventAlbumSummary {
  return Boolean(summary) && eventAlbumViewingEnabled();
}

/** How many can be picked now: at most 10, and what's left of their 30 and the album's 1,000. */
export function pickLimit(summary: EventAlbumSummary): number {
  return Math.max(0, Math.min(PICK_AT_ONCE, summary.uploadsLeft));
}

/** Why nothing can be picked (a limit of 0): the member's cap or the album's. */
export function noRoomText(summary: EventAlbumSummary): string {
  return summary.yourPhotoCount >= EVENT_ALBUM_MEMBER_PHOTO_CAP
    ? `You’ve added ${EVENT_ALBUM_MEMBER_PHOTO_CAP} photos, the most for one event.`
    : "This album is full.";
}

/** "Only the first 10 are added. Add the rest after these." */
export function overLimitText(limit: number): string {
  return limit === 1 ? "Only the first is added. Add the rest after it." : `Only the first ${limit} are added. Add the rest after these.`;
}

/** Per-photo upload errors (§5.10). */
export const UPLOAD_WORDS = {
  tooLarge: "Too large to add.",
  notPhoto: "This file isn’t a photo we can use.",
  heic: "This browser can’t open HEIC photos. Save it as a JPEG, then add it.",
  full: "The album is full.",
  memberFull: `You’ve added ${EVENT_ALBUM_MEMBER_PHOTO_CAP} photos, the most for one event.`,
  closed: "Adding photos has closed.",
  off: "Photos are switched off for this event.",
  network: "Couldn’t upload. Check your connection.",
  daily: "Too many uploads today. Try again tomorrow.",
  busy: "Lots of photos are being added right now. Try again later.",
  paused: "Adding photos is switched off for now.",
  unavailable: "Couldn’t reach photo storage. Try again in a minute.",
  other: "Couldn’t add it. Try again.",
} as const;

/** What an upload's failure means for the photo: its words, and whether Try again can help. */
export interface UploadFailure {
  message: string;
  retry: boolean;
  /** The session ran out: sign in again, then try again. */
  session?: boolean;
  /** Stop the rest of the batch too (the album is full or closed, the daily limit). */
  stopAll?: boolean;
}

export function uploadFailure(err: unknown): UploadFailure {
  if (isSessionExpired(err)) return { message: SESSION_ACTION, retry: true, session: true };
  if (!(err instanceof ApiError)) return { message: UPLOAD_WORDS.network, retry: true };
  const code = errorCode(err);
  switch (err.status) {
    case 0:
      return { message: UPLOAD_WORDS.network, retry: true };
    case 400:
      if (code === "unsupported_photo") return { message: UPLOAD_WORDS.notPhoto, retry: false };
      if (err.fieldErrors?.caption) return { message: err.fieldErrors.caption, retry: false };
      return { message: UPLOAD_WORDS.notPhoto, retry: false };
    case 409:
      if (code === "album_full") return { message: UPLOAD_WORDS.full, retry: false, stopAll: true };
      if (code === "member_full") return { message: UPLOAD_WORDS.memberFull, retry: false, stopAll: true };
      if (code === "uploads_closed") return { message: UPLOAD_WORDS.closed, retry: false, stopAll: true };
      if (code === "album_off") return { message: UPLOAD_WORDS.off, retry: false, stopAll: true };
      return { message: UPLOAD_WORDS.network, retry: true };
    case 413:
      return { message: UPLOAD_WORDS.tooLarge, retry: false };
    case 429:
      return { message: UPLOAD_WORDS.daily, retry: false, stopAll: true };
    case 503:
      if (code === "album_busy") return { message: UPLOAD_WORDS.busy, retry: true, stopAll: true };
      if (code === "album_uploads_off" || code === "event_album_off") return { message: UPLOAD_WORDS.paused, retry: false, stopAll: true };
      return { message: UPLOAD_WORDS.unavailable, retry: true };
    default:
      return err.status >= 500 ? { message: UPLOAD_WORDS.unavailable, retry: true } : { message: UPLOAD_WORDS.other, retry: true };
  }
}

/** The album's own screens for "not here" (§5.14). */
export type AlbumGone = "unavailable" | "off" | "deleted" | "paused" | "suspended";

export function albumGoneWords(reason: AlbumGone): { title: string; line: string } {
  switch (reason) {
    case "off":
      return { title: "Photos are off for this event", line: "The host has turned them off." };
    case "deleted":
      return { title: "These photos have been deleted", line: `Chats and photos are deleted ${EVENT_MEDIA_KEEP_DAYS} days after the event.` };
    case "paused":
      return { title: "Photos aren’t available right now", line: "Try again later." };
    case "suspended":
      return { title: "These photos aren’t available", line: "Your profile can’t take part in event chats right now." };
    case "unavailable":
      return { title: "These photos aren’t available", line: "They may have been deleted, or you no longer have a ticket." };
  }
}

/** A failed album read, as the page shows it. */
export type AlbumLoadFailure = { status: "session" } | { status: "gone"; reason: AlbumGone } | { status: "error"; message: string };

export function albumLoadFailure(err: unknown): AlbumLoadFailure {
  if (isSessionExpired(err)) return { status: "session" };
  if (err instanceof ApiError) {
    const code = errorCode(err);
    if (err.status === 404) return { status: "gone", reason: "unavailable" };
    if (err.status === 409 && code === "album_off") return { status: "gone", reason: "off" };
    if (err.status === 403 && code === "suspended") return { status: "gone", reason: "suspended" };
    if (err.status === 503) return { status: "gone", reason: "paused" };
    if (err.status === 429) return { status: "error", message: "Lots of people are here right now. Try again in a minute." };
    if (err.status === 403 || err.status === 0) return { status: "error", message: err.message };
  }
  return { status: "error", message: "Something went wrong. Try again." };
}

/** The viewer's and the menu's action failures, in a sentence. */
export function actionText(err: unknown, fallback: string): string {
  if (isSessionExpired(err)) return SESSION_ACTION;
  if (err instanceof ApiError && err.status === 429) return "You’ve made a lot of changes. Try again later.";
  if (err instanceof ApiError && err.status === 0) return "You’re offline. Check your connection, then try again.";
  return fallback;
}
