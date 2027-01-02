import { MAX_MEMBER_PHOTO_DESCRIPTION_LENGTH } from "@/lib/member-photo-rules";

/**
 * Extra event photos (docs/architecture/admin-authoring.md, "Extra event photos"): the
 * photos an admin adds beside an event's main photo. Shared by the API and
 * the browser: no server-only imports.
 */

/** Extra photos per event (private.admin_add_event_photo enforces it too). */
export const MAX_EVENT_EXTRA_PHOTOS = 6;
/** A description's bound, in characters: a member photo's (the same check, parsePhotoDescription). */
export const EXTRA_PHOTO_DESCRIPTION_MAX_LENGTH = MAX_MEMBER_PHOTO_DESCRIPTION_LENGTH;
export const EXTRA_PHOTOS_FULL = `An event can have up to ${MAX_EVENT_EXTRA_PHOTOS} extra photos. Remove one to add another.`;

/** One extra photo, in the order they were added. */
export interface EventExtraPhoto {
  photoId: string;
  /** Same-origin path. A photo's bytes never change (a new photo is a new id). */
  url: string;
  /** What the photo shows, when the admin said. */
  description?: string;
}
