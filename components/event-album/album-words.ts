import type { EventAlbumSummary, EventPhoto } from "@/lib/api/types";
import { EVENT_ALBUM_MEMBER_PHOTO_CAP } from "@/lib/event-album-rules";
import { eventAlbumUploadsEnabled, eventAlbumViewingEnabled } from "@/lib/event-album-flag";
import { chatDate } from "@/lib/event-chat-view";
import { formatDayTime } from "@/lib/format";

/**
 * The album's words and the decisions behind them (docs/design/event-chat.md §5.9 to §5.11, §6): pure, so the page,
 * the viewer, the upload tray and their tests share one copy. Failures' words are shared with the app, in
 * lib/event-album-failures.ts (read through album-errors.ts).
 */

/** Photos picked at once, at most (§5.10: the least of 10, what's left of their 30 and the album's 1,000). */
export const PICK_AT_ONCE = 10;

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
    return `Adding photos closed on ${chatDate(summary.uploadsCloseAt, now, timeZone)}. Photos are deleted on ${deletes}.`;
  }
  return `For people at this event. Ask before you post someone. Photos are deleted on ${deletes}.`;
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
