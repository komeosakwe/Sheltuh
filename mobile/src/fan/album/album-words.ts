import { eventAlbumEnabled } from "~/config/env";
import {
  EVENT_ALBUM_EVENT_PHOTO_CAP,
  EVENT_ALBUM_MEMBER_PHOTO_CAP,
  formatDayMonth,
  formatDayTime,
  formatDayWithYear,
  type EventAlbumSummary,
  type EventChatState,
  type EventPhoto,
} from "~/shared";

/*
 * The event album's words (docs/design/event-chat.md §6), and the pure rules that pick them. "Host", never "organiser";
 * sentence case; curly apostrophes.
 */

/** Photos picked at once, at most (§5.10): the rest are added after these. */
export const PICK_AT_ONCE = 10;

// Entry (§5.1) and the album (§5.9).
export const PHOTOS = "Photos";
export const ENTRY_FIRST = "Add the first photos";
export const ADD_PHOTOS = "Add photos";
export const JOIN_TO_ADD = "Join to add photos";
export const ALBUM_OPTIONS = "Album options";
export const ALBUM_SETTINGS = "Album settings";
export const PHOTOS_ON = "Photos on";
export const LOADING_PHOTOS = "Loading photos";
export const LOAD_MORE = "Load more photos";
export const LOADING_MORE = "Loading more photos";
export const ALL_SHOWN = "That’s every photo.";
export const MORE_FAILED = "Couldn’t load more photos. Try again.";
export const HIDDEN_TILE = "Hidden";
export const TILE_FAILED = "Couldn’t load this photo. Tap to try again.";
/** A tile that didn't load, as a screen reader says what a tap does. */
export const TILE_RETRY_HINT = "Loads the photo again";
export const OPENS_PHOTO = "Opens the photo";

// States (§5.14).
export const EMPTY_TITLE = "No photos yet";
export const EMPTY_OPEN = "Add yours during or after the event.";
export const EMPTY_CLOSED = "No one added photos.";
export const LOAD_FAILED = "Couldn’t load the photos";
export const NOT_AVAILABLE = "Photos aren’t available";
export const NOT_AVAILABLE_BODY = "They may have been switched off, or you’re not in this event’s chat.";
export const OFF_TITLE = "Photos are off for this event";
export const OFF_BODY = "The host has turned them off.";
export const HOST_OFF_NOTICE = "Photos are off. Only you can see them.";
export const NOT_JOINED_TITLE = "Photos are for people in the chat";
export const NOT_JOINED_BODY = "Join the event’s chat to see and add photos.";
/** …once adding photos has closed: they can still see them. */
export const NOT_JOINED_BODY_CLOSED = "Join the event’s chat to see them.";
export const JOIN_TO_SEE = "Join to see photos";
export const BUSY_LOAD = "Lots of people are here right now. Try again in a minute.";
export const POLL_FAILED = "Can’t reach Sheltüh. Trying again.";
/** Offline with photos in the tray: they carry on by themselves once the phone is back online (upload-queue.ts). */
export const OFFLINE_NOTICE = "You’re offline. Photos add when you’re back.";

// Upload (§5.10).
export const CAPTION_LABEL = "Caption (optional)";
/** A caption's label in the review: "Caption (optional) for photo 2 of 7". */
export const captionLabel = (n: number, total: number) => `${CAPTION_LABEL} for photo ${n} of ${total}`;
export const CAPTION_HELP = "Helps people using screen readers.";
export const REMOVE = "Remove";
export const REVIEW_NOTE = "People at this event can see and save these. Only add photos you took.";
export const DETAILS = "Details";
export const CANCEL = "Cancel";
export const TRY_AGAIN = "Try again";
export const UPLOADS_CLOSED = "Adding photos has closed.";
export const ALBUM_FULL = "This album is full.";
export const MEMBER_FULL = `You’ve added ${EVENT_ALBUM_MEMBER_PHOTO_CAP} photos, the most for one event.`;
export const PICKER_FAILED = "Couldn’t open your photos. Try again.";
export const PREPARING = "Getting photos ready…";

// Viewer (§5.11).
export const CLOSE = "Close";
export const PHOTO_OPTIONS = "Photo options";
export const PREVIOUS = "Previous";
export const NEXT = "Next";
export const FIRST_PHOTO = "First photo";
export const LAST_PHOTO = "Last photo";
export const SHARE = "Share";
export const SHARING = "Preparing…";
export const OPEN_IN = "Open";
export const SHARE_FAILED = "Couldn’t share it. Try again.";
export const HIDDEN_NOTICE = "Hidden from members.";
export const UNHIDE = "Unhide";
export const PHOTO_GONE = "This photo isn’t available any more.";
export const MORE = "More";
export const LESS = "Less";
export const REPORT_PHOTO = "Report photo";
export const HIDE_PHOTO = "Hide photo";
export const UNHIDE_PHOTO = "Unhide photo";
export const DELETE_PHOTO = "Delete photo";
export const DELETE_QUESTION = "Delete this photo?";
/** Not "removed" outright: a photo under review (a report, or hidden by Sheltüh) can't be deleted yet (409 `under_review`). */
export const DELETE_BODY = "It’s removed for everyone, unless it’s under review.";
export const DELETE = "Delete";
export const DELETING = "Deleting…";
export const DELETED = "Photo deleted.";
export const HIDDEN = "Photo hidden.";
export const UNHIDDEN = "Photo shown again.";
export const ACTION_FAILED = "Couldn’t change that. Try again.";
/** The host's Hide or Unhide didn't work: the line shown, then why. */
export const hideFailedText = (hiding: boolean, why: string) => `${hiding ? "Couldn’t hide the photo." : "Couldn’t unhide the photo."} ${why}`;
/** The viewer's mark on a photo the host added. */
export const HOST_MARK = "Host";
/** The report page's done line for a photo reported as showing the reporter, or a child (hidden at once). */
export const REPORT_HIDDEN = "Thanks. The photo is hidden while we review it.";
/** …and for any other reason. */
export const REPORT_REVIEW = "We’ll review it.";

/** "1 photo", "48 photos". */
export const photosText = (count: number) => `${count.toLocaleString("en-AU")} ${count === 1 ? "photo" : "photos"}`;

/** The album's title block meta (§5.9 item 1): "{Event title} · {n} photos". */
export function albumMeta(eventTitle: string | null, count: number | null): string | null {
  return [eventTitle, count === null ? null : photosText(count)].filter(Boolean).join(" · ") || null;
}

/** Photos can be added now, by the clock (the summary's own `canUpload` has the rest). */
export function uploadsOpen(album: Pick<EventAlbumSummary, "uploadsOpenAt" | "uploadsCloseAt">, now: Date): boolean {
  const at = now.getTime();
  return at >= Date.parse(album.uploadsOpenAt) && at < Date.parse(album.uploadsCloseAt);
}

/**
 * Whether "Add photos" shows (as the web's canAdd): the server's `canUpload` (which knows the times, caps, locks and
 * the member's standing), or, with nothing left of their 30 or the album's 1,000 while photos are still being taken,
 * so a tap can say why nothing more can be added (§5.10).
 */
export function canAddPhotos(album: EventAlbumSummary, now: Date): boolean {
  if (album.canUpload) return true;
  return album.uploadsLeft === 0 && album.enabled && !album.locked && uploadsOpen(album, now);
}

/** The notice under the album's actions (§5.9 item 3). */
export function noticeLine(album: EventAlbumSummary, now: Date, zone: string): string {
  const deleted = formatDayMonth(album.deletesAt, zone);
  if (now.getTime() >= Date.parse(album.uploadsCloseAt)) {
    return `Adding photos closed on ${formatDayWithYear(album.uploadsCloseAt, now, zone)}. Photos are deleted on ${deleted}.`;
  }
  return `For people at this event. Ask before you post someone. Photos are deleted on ${deleted}.`;
}

/** The empty album's line (§5.14): uploads open, or closed. */
export const emptyBody = (album: EventAlbumSummary | null, now: Date) => (album && now.getTime() >= Date.parse(album.uploadsCloseAt) ? EMPTY_CLOSED : EMPTY_OPEN);

/**
 * Whether an event's chat state offers its album to this account (§5.1, "hidden, not dead"): a build with photos on
 * (EXPO_PUBLIC_EVENT_ALBUM), a server that has them (the state carries `album`), the host's switch on (the host sees
 * theirs either way), and someone in the chat (`photoCount` is null for anyone else). The album is the chat's: a host
 * who hasn't joined it is sent to join first, as on the web (AlbumScreen's "Join to add photos").
 */
export function albumVisible(chat: EventChatState): boolean {
  const album = chat.album;
  if (!eventAlbumEnabled() || !album || album.photoCount === null) return false;
  if (!chat.me.member) return false;
  return album.enabled || chat.me.isHost;
}

/** The Photos entry row's line (§5.1). */
export function entryPhotosLine(chat: EventChatState, zone: string, now: Date = new Date()): string {
  const album = chat.album;
  const count = album?.photoCount ?? 0;
  if (chat.phase === "read_only" && album) return `${photosText(count)} · save them by ${formatDayMonth(album.deletesAt, zone)}`;
  if (count === 0 && album?.canUpload && uploadsOpen(album, now)) return ENTRY_FIRST;
  return photosText(count);
}

/** The Photos entry row's label: "Photos, 48 photos". */
export const entryPhotosLabel = (chat: EventChatState, zone: string, now?: Date) => `${PHOTOS}, ${entryPhotosLine(chat, zone, now).replace(" · ", ", ")}`;

/** How many the picker may offer (§5.10): the least of 10 and what the caps leave. */
export const pickLimit = (album: Pick<EventAlbumSummary, "uploadsLeft">) => Math.max(0, Math.min(PICK_AT_ONCE, album.uploadsLeft));

/** What "Add photos" says instead of opening the picker when nothing more can be added. */
export function noRoomText(album: EventAlbumSummary, now: Date): string {
  if (!uploadsOpen(album, now)) return UPLOADS_CLOSED;
  if (album.yourPhotoCount >= EVENT_ALBUM_MEMBER_PHOTO_CAP) return MEMBER_FULL;
  if ((album.photoCount ?? 0) >= EVENT_ALBUM_EVENT_PHOTO_CAP) return ALBUM_FULL;
  return album.uploadsLeft <= 0 ? ALBUM_FULL : UPLOADS_CLOSED;
}

/** "Only the first 10 are added. Add the rest after these." */
export const onlyFirstText = (count: number) => `Only the first ${count} are added. Add the rest after these.`;

/** The review sheet's title and button: "Add 7 photos" ("Add 1 photo"). */
export const addCountText = (count: number) => `Add ${photosText(count)}`;
/** The tray's title: "Adding 7 photos". */
export const addingText = (count: number) => `Adding ${photosText(count)}`;
/** Said as uploads start: "Adding 7 photos." */
export const addingSaid = (count: number) => `${addingText(count)}.`;
/** The tray's done: "7 photos added". */
export const addedText = (count: number) => `${photosText(count)} added`;
/** "3 done". */
export const doneText = (count: number) => `${count.toLocaleString("en-AU")} done`;
/** "2 couldn't be added." */
export const failedText = (count: number) => `${count.toLocaleString("en-AU")} couldn’t be added.`;
/** The tray's bar, for a screen reader: "3 of 7". */
export const ofText = (done: number, total: number) => `${done.toLocaleString("en-AU")} of ${total.toLocaleString("en-AU")}`;

/** A tile's label (§5.9): the caption, else "Photo 3 of 48", then who added it (and, for the host, that it's hidden). */
export function tileLabel(photo: EventPhoto, index: number, total: number): string {
  const name = photo.caption?.trim() || `Photo ${index} of ${total}`;
  const by = photo.fromYou ? ", added by you" : `, added by ${photo.uploader.displayName}`;
  return `${name}${by}${photo.hidden ? ", hidden from members" : ""}`;
}

/** The viewer's meta (§5.11): "Added by Mia T. · Sat 14 Nov, 11:02 pm" ("by you"). */
export function addedLine(photo: EventPhoto, now: Date, zone: string): string {
  const who = photo.fromYou ? "you" : photo.uploader.displayName;
  return `Added by ${who} · ${formatDayTime(photo.addedAt, now, zone)}`;
}

/** The viewer's counter: "12 of 48". */
export const counterText = (index: number, total: number) => ofText(index, total);
