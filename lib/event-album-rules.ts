/**
 * The event album's rules (docs/architecture.md, "Event album"): the owner's
 * decisions as named values, shared by the API (lib/server/event-album.ts,
 * which passes them to the database functions) and the web and app (copy,
 * pickers and limits). No server-only imports: safe in client code and on
 * the phone (mobile/shared-modules.json).
 *
 * The album is part of an event's chat: its members (and host) are the
 * chat's (lib/event-chat-rules.ts), and everything in it is deleted with the
 * chat, EVENT_MEDIA_KEEP_DAYS after the event ends.
 *
 * Changing one changes the API's behaviour on the next deploy, except the two
 * caps, which the database also holds (trigger event_photos_cap,
 * supabase/migrations/20270108000000_event_album.sql): change both, in a new
 * migration (tests/server/event-album.test.ts holds them together).
 */
import { EVENT_MEDIA_KEEP_DAYS } from "./event-chat-rules";

// D1: timing. Deletion is the chat's (EVENT_MEDIA_KEEP_DAYS after the end).

/** Photos can be added from this many hours before the event starts. */
export const EVENT_ALBUM_UPLOADS_OPEN_BEFORE_START_HOURS = 1;
/** ...until this many hours after it ends. Members can still view and save them until the album is deleted. */
export const EVENT_ALBUM_UPLOADS_CLOSE_AFTER_END_HOURS = 72;

// D2: the host's switch.

/**
 * Whether an event's album is on before its host (or an admin) has chosen.
 * On: an event whose host switched its chat on has photos too, and the host
 * can switch them off (a sensitive event). The chat itself stays off until
 * the host turns it on (EVENT_CHAT_ON_BY_DEFAULT), and nobody can join
 * without it.
 */
export const EVENT_ALBUM_ON_BY_DEFAULT = true;

// D6: automatic hiding.

/** A photo reported by this many different members is hidden until an admin looks at it. */
export const EVENT_ALBUM_AUTO_HIDE_REPORTERS = 3;
/**
 * Report reasons that hide the photo at once, until an admin looks: someone
 * in it who wants it gone, and anything involving a child. Never copied
 * into the report for `child` (legal advice on evidence first).
 */
export const EVENT_ALBUM_INSTANT_HIDE_REASONS = ["includes_me", "child"] as const;

/** Whether a photo report for this reason hides the photo at once (EVENT_ALBUM_INSTANT_HIDE_REASONS). */
export function eventAlbumReportHidesAtOnce(reason: string): boolean {
  return (EVENT_ALBUM_INSTANT_HIDE_REASONS as readonly string[]).includes(reason);
}

// D9, D12: sizes, caps and limits.

/** Photos per member per event (also a database rule). */
export const EVENT_ALBUM_MEMBER_PHOTO_CAP = 30;
/** Photos per event (also a database rule). */
export const EVENT_ALBUM_EVENT_PHOTO_CAP = 1000;
/** The largest upload, in bytes: the phone or browser shrinks each photo well below it first. */
export const EVENT_ALBUM_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** What may be uploaded, by the bytes themselves (the declared type is only what the upload address is signed for). */
export const EVENT_ALBUM_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type EventAlbumUploadType = (typeof EVENT_ALBUM_UPLOAD_TYPES)[number];
/** The longest side of the photo the album keeps (full.jpg), in pixels. Never enlarged. No originals are kept. */
export const EVENT_ALBUM_FULL_SIDE = 2048;
/** The longest side of its thumbnail (thumb.webp), in pixels. */
export const EVENT_ALBUM_THUMB_SIDE = 480;
/** A caption's longest length, in characters. Optional; used as the photo's alt text. */
export const EVENT_ALBUM_CAPTION_MAX_LENGTH = 200;
/** Photos per page. */
export const EVENT_ALBUM_PAGE_SIZE = 60;
/** How long an upload address works, in seconds. Ask for a new one after that. */
export const EVENT_ALBUM_UPLOAD_URL_SECONDS = 15 * 60;
/** An upload must be added (POST …/album) within this many minutes of asking for its address. */
export const EVENT_ALBUM_CLAIM_WITHIN_MINUTES = 60;
/** Upload addresses per member. */
export const EVENT_ALBUM_UPLOAD_LIMIT = { hits: 40, window: "1 day" } as const;
/** Uploads added (checked and re-encoded) per member. */
export const EVENT_ALBUM_CLAIM_LIMIT = { hits: 40, window: "1 day" } as const;
/** Upload addresses across the platform: a cost safety switch. */
export const EVENT_ALBUM_PLATFORM_UPLOAD_LIMIT = { hits: 10_000, window: "1 day" } as const;
/** Album pages and single downloads per member, together. */
export const EVENT_ALBUM_READ_LIMIT = { hits: 300, window: "10 minutes" } as const;
/** The host's album switch changes per account (as the chat's). */
export const EVENT_ALBUM_SETTINGS_LIMIT = { hits: 30, window: "1 hour" } as const;

/**
 * Photo links: each is signed for the hour it's asked for in
 * (EVENT_ALBUM_URL_WINDOW_SECONDS, from the top of the hour), and works for
 * EVENT_ALBUM_URL_LIFETIME_SECONDS from then. So every page read within one
 * hour gets the same links (browsers and the app cache them), each working
 * for 1 to 2 hours after it's handed out.
 */
export const EVENT_ALBUM_URL_WINDOW_SECONDS = 60 * 60;
export const EVENT_ALBUM_URL_LIFETIME_SECONDS = 2 * 60 * 60;
/** A single download's link (with its file name), in seconds. */
export const EVENT_ALBUM_DOWNLOAD_URL_SECONDS = 10 * 60;

const HOUR_MS = 3_600_000;

/** When photos can be added (from, until) and when the album is deleted. */
export function eventAlbumTimes(
  startsAt: string | Date,
  endsAt: string | Date,
): { uploadsOpenAt: Date; uploadsCloseAt: Date; deletesAt: Date } {
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  return {
    uploadsOpenAt: new Date(start - EVENT_ALBUM_UPLOADS_OPEN_BEFORE_START_HOURS * HOUR_MS),
    uploadsCloseAt: new Date(end + EVENT_ALBUM_UPLOADS_CLOSE_AFTER_END_HOURS * HOUR_MS),
    deletesAt: new Date(end + EVENT_MEDIA_KEEP_DAYS * 24 * HOUR_MS),
  };
}

/**
 * A single download's file name: `sheltuh-{slug}-{n}.jpg`, `n` the photo's
 * number in the album. Only [a-z0-9-] from the slug (at most 60 characters),
 * so it's safe in a Content-Disposition header.
 */
export function eventAlbumDownloadName(slug: string | null | undefined, seq: number): string {
  const safe = (slug ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
    .replace(/-$/, "");
  return `sheltuh-${safe || "event"}-${Math.max(1, Math.floor(seq))}.jpg`;
}
