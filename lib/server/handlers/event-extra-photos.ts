import { EXTRA_PHOTOS_FULL } from "@/lib/event-extra-photos";
import { requireAdmin } from "../auth";
import type { Db } from "../db";
import { extraPhotosMissing } from "../event-extra-photos";
import { HttpError, okPrivate } from "../http";
import { parseIfNoneMatch } from "../if-none-match";
import { parsePhotoDescription } from "../member-profile-input";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { EVENT_NOT_FOUND, requireAdminEvent, requireEventExists } from "./admin-authoring";
import { EVENT_IMAGE_CACHE, readEventImage, requireUnpublishedImageAccess } from "./event-images";

/**
 * Extra event photos (docs/architecture.md, "Extra event photos";
 * supabase/migrations/20261224000000_event_extra_photos.sql): up to
 * MAX_EVENT_EXTRA_PHOTOS photos beside an event's main one, added and removed
 * by admins only, on any event, whatever its status. Read by whoever may read
 * the event's main photo.
 *
 * Before the migration is applied (see ../event-extra-photos.ts) adding one is
 * a 503, and there are none to remove or read.
 */

const PHOTO_NOT_FOUND = "Image not found.";
export const EXTRA_PHOTOS_UNAVAILABLE = "Extra photos can't be added yet. Try again later.";

/** Runs `work`; `missing`'s answer (or throw) instead when it fails because the migration isn't applied yet. */
async function orBeforeMigration<T>(db: Db, work: () => Promise<T>, missing: () => T): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (await extraPhotosMissing(db, err)) return missing();
    throw err;
  }
}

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
 * were and are). The same image again adds nothing (a retried upload). 200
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

/**
 * GET /api/events/[eventId]/photos/[photoId] — as the main photo's
 * (getEventImage): public while the event is published (EVENT_IMAGE_CACHE, so
 * a removed photo or a takedown stops being served within about an hour),
 * otherwise its organiser or an admin only, never cached. A photo's bytes
 * never change, so its id is its ETag (a match is a 304, after the same
 * access check, without reading the bytes).
 */
export const getEventExtraPhoto: Handler<{ eventId: string; photoId: string }> = async (
  req,
  { eventId, photoId },
  { db, verifyAccessToken },
) => {
  if (!isUuid(eventId) || !isUuid(photoId)) throw new HttpError(404, PHOTO_NOT_FOUND);
  const claimed = parseIfNoneMatch(req.headers.get("if-none-match"));
  const [row] = await orBeforeMigration(
    db,
    () =>
      db.query<{
        id: string;
        content_type: string;
        data: Uint8Array | null;
        status: string;
        organiser_id: string;
        created_at: string | Date;
      }>(
        `select p.id, p.content_type, p.created_at, e.status::text as status, e.organiser_id,
                case when $3::boolean or p.id::text = any($4::text[]) then null else p.data end as data
           from private.event_extra_photos p
           join public.events e on e.id = p.event_id
          where p.id = $2 and p.event_id = $1`,
        [eventId, photoId, claimed === "*", claimed === "*" ? [] : claimed],
      ),
    () => [],
  );
  if (!row) throw new HttpError(404, PHOTO_NOT_FOUND);
  const published = row.status === "published";
  if (!published) await requireUnpublishedImageAccess(req, { db, verifyAccessToken }, row.organiser_id);

  const headers = {
    "content-type": row.content_type,
    "x-content-type-options": "nosniff",
    "cache-control": published ? EVENT_IMAGE_CACHE : "private, no-store",
    etag: `"${row.id}"`,
    "last-modified": new Date(row.created_at).toUTCString(),
  };
  if (row.data === null) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(row.data), { status: 200, headers });
};
