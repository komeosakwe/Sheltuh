/**
 * Event photos at fixed widths (docs/architecture.md, "Event photo sizes"). Every organiser photo is also stored
 * as WebP copies EVENT_PHOTO_WIDTHS wide (never wider than the photo itself), made on the server when it's
 * uploaded (lib/server/event-image.ts), and served from the photo's own URL with `&w=<width>`:
 *
 *   /api/events/{id}/image?v={version}           the photo as stored (JPEG, PNG or WebP), unchanged
 *   /api/events/{id}/image?v={version}&w=640     the 640 px wide WebP copy
 *
 * A copy that doesn't exist yet (a photo stored before sizes) is made by the first request for it and stored; only
 * a photo that can't have copies is answered with the photo as stored, so a sized URL always works. Any other `w` is a 400.
 *
 * Browser-safe and free of imports, so the native app may share it (mobile/shared-modules.json).
 */

/** The widths every event photo is stored at, in pixels, smallest first. */
export const EVENT_PHOTO_WIDTHS = [320, 640, 1280, 1920] as const;

export type EventPhotoWidth = (typeof EVENT_PHOTO_WIDTHS)[number];

/** The copy `src` falls back to where `srcset` isn't used: sharp enough for a card or a phone's event page. */
export const EVENT_PHOTO_DEFAULT_WIDTH: EventPhotoWidth = 1280;

/** An event photo's URL exactly as the API gives it out (records.ts image_url): its path and its version. */
const EVENT_PHOTO_URL = /^\/api\/events\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/image\?v=\d{1,20}$/i;

/** Whether `url` is an event photo's URL as the API gives it out (`/api/events/{id}/image?v={version}`). */
export function isEventPhotoUrl(url: string): boolean {
  return EVENT_PHOTO_URL.test(url);
}

/** Whether `value` (a `w` query value) names one of EVENT_PHOTO_WIDTHS, written exactly as a plain number. */
export function parseEventPhotoWidth(value: string): EventPhotoWidth | null {
  return EVENT_PHOTO_WIDTHS.find((width) => String(width) === value) ?? null;
}

/**
 * The copy of an event photo `width` pixels wide: the API's `imageUrl` with `&w={width}`. Any other URL (an
 * object URL for a photo being uploaded, the demo's stock photos, another site's) is returned unchanged.
 */
export function eventPhotoUrl(imageUrl: string, width: EventPhotoWidth): string {
  return isEventPhotoUrl(imageUrl) ? `${imageUrl}&w=${width}` : imageUrl;
}

/** An `<img srcset>` of every copy (`… 320w, … 640w, …`), or undefined for a URL that isn't an event photo's. */
export function eventPhotoSrcSet(imageUrl: string): string | undefined {
  if (!isEventPhotoUrl(imageUrl)) return undefined;
  return EVENT_PHOTO_WIDTHS.map((width) => `${imageUrl}&w=${width} ${width}w`).join(", ");
}
