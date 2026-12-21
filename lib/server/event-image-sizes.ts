import { createHash } from "node:crypto";
import type { Db } from "./db";
import type { EventImageSize } from "./event-image";

/**
 * Writes an event photo's sized copies (private.event_image_sizes;
 * docs/architecture.md, "Event photo sizes") for the photo whose stored bytes
 * are `source`, in one statement. Used after every photo write (the
 * organiser's and the admin's) and by the owner's backfill.
 *
 * - Written only while `source` is still the event's photo (SHA-256 of the
 *   stored bytes): copies made from a photo someone replaced or removed
 *   meanwhile are dropped, never attached to the new one. Each copy records
 *   the photo's version (`source_updated_at = event_images.updated_at`), and
 *   GET /api/events/{id}/image only serves a copy whose version is the
 *   photo's, so a photo replaced by anything that doesn't write copies (the
 *   app before this, the metadata backfill) falls back to the photo itself.
 * - Locks: the image row `for share`, then the copies. `for share` (not
 *   just the foreign key's key share) conflicts with a replacement's
 *   `for no key update` as well as a deletion's `for update`: a photo being
 *   replaced or removed makes this wait for that write to commit, and the
 *   row is then re-checked at its newest version (Read Committed), where the
 *   SHA-256 no longer matches, so nothing is written; and a replacement
 *   arriving while this holds the lock waits for these copies to commit, so
 *   copies of the old photo can't land after (and over) the new photo's own.
 *   Deadlock-free: every photo writer takes the event row, then the image
 *   row, then (a deletion's cascade) the copies, and never waits for a copy
 *   while holding the image row; this takes no event row, and the image row
 *   before any copy. Two copy writers share the image row and upsert the
 *   copies in the same order (smallest width first), so one simply waits
 *   for the other.
 *
 * Returns the number of copies written (0: the photo changed, or none given).
 */
export async function storeEventImageSizes(db: Db, eventId: string, source: Uint8Array, sizes: readonly EventImageSize[]): Promise<number> {
  if (sizes.length === 0) return 0;
  const params: unknown[] = [eventId, createHash("sha256").update(source).digest()];
  // Smallest width first, always (the lock order above).
  const values = [...sizes].sort((a, b) => a.width - b.width).map((size) => {
    params.push(size.width, size.bytes);
    return `($${params.length - 1}::smallint, $${params.length}::bytea)`;
  });
  const written = await db.query<{ width: number }>(
    `insert into private.event_image_sizes (event_id, width, source_updated_at, data)
     select i.event_id, s.width, i.updated_at, s.data
       from public.event_images i
      cross join (values ${values.join(", ")}) as s(width, data)
      where i.event_id = $1::uuid and sha256(i.data) = $2::bytea
        for share of i
     on conflict (event_id, width) do update
        set source_updated_at = excluded.source_updated_at, data = excluded.data
     returning width`,
    params,
  );
  return written.length;
}

/**
 * storeEventImageSizes after a photo upload, best effort: the photo is already
 * written (its own statement), so a failure here mustn't turn the upload into
 * an error the person would retry. The photo is served as stored until its
 * copies exist; the failure is logged (no ids, no image data) and the owner's
 * backfill (scripts/backfill-event-image-sizes.ts) makes them.
 */
export async function attachEventImageSizes(db: Db, eventId: string, source: Uint8Array, sizes: readonly EventImageSize[]): Promise<void> {
  try {
    await storeEventImageSizes(db, eventId, source, sizes);
  } catch {
    console.warn("event photo: the sized copies couldn't be saved; the photo is served as stored until the backfill runs");
  }
}
