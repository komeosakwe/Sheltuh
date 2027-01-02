import { orBeforeMigration } from "../event-extra-photos";
import { HttpError } from "../http";
import { parseIfNoneMatch } from "../if-none-match";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { EVENT_IMAGE_CACHE, requireUnpublishedImageAccess } from "./event-images";

/**
 * Serves an extra event photo (docs/architecture/admin-authoring.md, "Extra event photos").
 * Apart from the admin's writes (event-extra-photos.ts), which load the
 * suburb table with admin-authoring.ts; this public route must not.
 */

const PHOTO_NOT_FOUND = "Image not found.";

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
