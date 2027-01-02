import { EXTRA_PHOTOS_FULL } from "@/lib/event-extra-photos";
import { requireAdmin } from "../auth";
import { orBeforeMigration } from "../event-extra-photos";
import { HttpError, okPrivate } from "../http";
import { parsePhotoDescription } from "../member-profile-input";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { EVENT_NOT_FOUND, requireAdminEvent, requireEventExists } from "./admin-authoring";
import { readEventImage } from "./event-images";

/**
 * Extra event photos (docs/architecture/admin-authoring.md, "Extra event photos";
 * supabase/migrations/20261224000000_event_extra_photos.sql): up to
 * MAX_EVENT_EXTRA_PHOTOS photos beside an event's main one, added and removed
 * by admins only, on any event, whatever its status. Served by
 * event-extra-photo-view.ts, apart, so the public route doesn't load this.
 *
 * Before the migration is applied (see ../event-extra-photos.ts) adding one is
 * a 503, and there are none to remove.
 */

const PHOTO_NOT_FOUND = "Image not found.";
export const EXTRA_PHOTOS_UNAVAILABLE = "Extra photos can't be added yet. Try again later.";
export const EXTRA_PHOTO_EXISTS =
  "One of these photos is already on the event with a different description. To change its description, remove the saved copy and save again.";

/** Runs a shared photo or description check, its error under this form's own field (`extraPhotos`). */
async function asExtraPhotoError<T>(check: () => T | Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (err) {
    if (!(err instanceof HttpError) || !err.fieldErrors) throw err;
    const message = err.fieldErrors.image ?? err.fieldErrors.description ?? err.message;
    throw new HttpError(err.statusCode, err.message, { extraPhotos: message });
  }
}

/**
 * POST /api/admin/events/[eventId]/photos[?description=] — raw image bytes,
 * any status. The main photo's rules (readEventImage: at most 2 MB, 413;
 * JPEG, PNG or WebP by its own bytes, 400; re-encoded with no metadata), and
 * an optional description (a member photo's checks: one line, at most 100
 * characters, no links; 400), errors under `fieldErrors.extraPhotos`. Added
 * after the others, logged `edited` (`changes.extraPhotos`, how many there
 * were and are). The same image again adds nothing (a retried upload), and is
 * a 409 with another description: the saved one is never quietly kept. 200
 * with the event; 404; 409 with MAX_EVENT_EXTRA_PHOTOS already; 503 before
 * the migration.
 */
export const adminPostEventExtraPhoto: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { db, verifyAccessToken } = deps;
  const admin = await requireAdmin(req, verifyAccessToken);
  // Before the body is read: an unknown event isn't worth reading 2 MB for.
  await requireEventExists(db, eventId);
  const description = await asExtraPhotoError(() =>
    parsePhotoDescription({ description: new URL(req.url).searchParams.get("description") }),
  );
  const { bytes, contentType } = await asExtraPhotoError(() => readEventImage(req));
  const [row] = await orBeforeMigration(
    db,
    () =>
      db.query<{ result: "added" | "exists" | "full" | "not_found" }>(
        `select private.admin_add_event_photo($1, $2, $3, $4::bytea, $5) as result`,
        [eventId, admin.userId, contentType, bytes, description],
      ),
    () => {
      throw new HttpError(503, EXTRA_PHOTOS_UNAVAILABLE, { extraPhotos: EXTRA_PHOTOS_UNAVAILABLE });
    },
  );
  if (row.result === "not_found") throw new HttpError(404, EVENT_NOT_FOUND);
  if (row.result === "full") throw new HttpError(409, EXTRA_PHOTOS_FULL, { extraPhotos: EXTRA_PHOTOS_FULL });
  if (row.result === "exists") {
    const [saved] = await db.query<{ description: string | null }>(
      `select description from private.event_extra_photos where event_id = $1 and data = $2::bytea`,
      [eventId, bytes],
    );
    if (saved?.description !== description) throw new HttpError(409, EXTRA_PHOTO_EXISTS, { extraPhotos: EXTRA_PHOTO_EXISTS });
  }
  if (row.result === "added") deps.revalidateEventPages();
  return okPrivate(await requireAdminEvent(db, eventId));
};

/**
 * DELETE /api/admin/events/[eventId]/photos/[photoId] — any status; logged
 * `edited` when the event had that photo (already gone, or another event's:
 * nothing changes). 200 with the event; 404 unknown event.
 */
export const adminDeleteEventExtraPhoto: Handler<{ eventId: string; photoId: string }> = async (
  req,
  { eventId, photoId },
  deps,
) => {
  const { db, verifyAccessToken } = deps;
  const admin = await requireAdmin(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, EVENT_NOT_FOUND);
  if (!isUuid(photoId)) throw new HttpError(404, PHOTO_NOT_FOUND);
  const [row] = await orBeforeMigration(
    db,
    () =>
      db.query<{ result: "removed" | "unchanged" | "not_found" }>(
        `select private.admin_remove_event_photo($1, $2, $3) as result`,
        [eventId, admin.userId, photoId],
      ),
    () => [{ result: "unchanged" as const }],
  );
  if (row.result === "not_found") throw new HttpError(404, EVENT_NOT_FOUND);
  if (row.result === "removed") deps.revalidateEventPages();
  return okPrivate(await requireAdminEvent(db, eventId));
};
