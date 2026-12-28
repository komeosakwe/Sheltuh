import { createHash } from "node:crypto";
import type { Db } from "./db";
import type { EventPhotoWidth } from "../event-photo-sizes";
import { encodeEventImageSizesOnDemand, type EventImageSize } from "./event-image";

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

/**
 * A photo's copies being made right now, by event and photo version: a page
 * asks for several photos, and several visitors for the same one, so a
 * second request for a photo whose copies are under way waits for those
 * instead of decoding it again.
 */
const makingSizes = new Map<string, Promise<EventImageSize[] | "busy" | null>>();

/**
 * Photos whose copies can't be made (animated, or they don't decode), by
 * event and photo version, and when to try again: such a photo is served as
 * stored, and without this every request for it would decode it again to
 * find out. An hour, and at most ON_DEMAND_FAILURES_KEPT photos (the oldest
 * is forgotten first). Per server instance; a busy queue is never recorded.
 */
const failedSizes = new Map<string, number>();
const ON_DEMAND_FAILURE_MS = 60 * 60 * 1000;
const ON_DEMAND_FAILURES_KEPT = 500;

/**
 * Photos whose freshly made copies couldn't be saved (a read-only or failing
 * database), by event and photo version, and when to try again: without this
 * every request for such a photo would decode and encode it again, for as
 * long as the database refuses. A minute; the same cap as failedSizes.
 */
const unsavedSizes = new Map<string, number>();
export const ON_DEMAND_UNSAVED_MS = 60 * 1000;

function remember(memo: Map<string, number>, key: string, forMs: number): void {
  if (memo.size >= ON_DEMAND_FAILURES_KEPT) memo.delete(memo.keys().next().value as string);
  memo.set(key, Date.now() + forMs);
}

function remembered(memo: Map<string, number>, key: string): boolean {
  const until = memo.get(key);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  memo.delete(key);
  return false;
}

/** Forgets every remembered failure and in-flight encode (tests). */
export function resetEventImageSizesOnDemand(): void {
  makingSizes.clear();
  failedSizes.clear();
  unsavedSizes.clear();
}

/**
 * What makeEventImageSizeOnDemand has for a request: the copy, or none. With
 * none, `later` says whether a copy is still to come (the on-demand queue was
 * full, or the copies couldn't be saved a moment ago), so the photo standing
 * in must not be cached for long at the sized URL; false when the photo
 * can't have copies at all (animated, or it doesn't decode).
 */
export type OnDemandEventImageSize = { bytes: Buffer } | { bytes: null; later: boolean };

/**
 * The `width` copy of an event photo that has no current copy at that width
 * (one stored before copies were made, or by a writer that doesn't make
 * them): made now, from the stored bytes the read already holds, with every
 * other width, and stored (storeEventImageSizes, so only while those bytes
 * are still the photo's), so it's made once and every later request is a
 * plain read. The cost is the CPU of one decode and four small WebP encodes,
 * on the first request for the photo only.
 *
 * No bytes when there's no copy to serve (the photo is animated or doesn't
 * decode, the on-demand queue is full, or its copies couldn't be saved a
 * moment ago): the caller serves the photo itself, as it always has. Never
 * throws. A failure to store the copies is logged (no ids, no image data)
 * and the copy is still served to the requests that were waiting for it;
 * for the next minute (ON_DEMAND_UNSAVED_MS) the photo stands in, then the
 * copies are made again.
 */
export async function makeEventImageSizeOnDemand(
  db: Db,
  eventId: string,
  version: string,
  stored: Uint8Array,
  width: EventPhotoWidth,
): Promise<OnDemandEventImageSize> {
  const key = `${eventId}:${version}`;
  if (remembered(failedSizes, key)) return { bytes: null, later: false };
  let making = makingSizes.get(key);
  if (!making) {
    if (remembered(unsavedSizes, key)) return { bytes: null, later: true };
    making = (async () => {
      const made = await encodeEventImageSizesOnDemand(stored);
      if (!made.sizes) {
        if (!made.busy) remember(failedSizes, key, ON_DEMAND_FAILURE_MS);
        return made.busy ? "busy" : null;
      }
      try {
        await storeEventImageSizes(db, eventId, stored, made.sizes);
      } catch {
        remember(unsavedSizes, key, ON_DEMAND_UNSAVED_MS);
        console.warn("event photo: the sized copies made for a request couldn't be saved; they'll be made again");
      }
      return made.sizes;
    })().finally(() => makingSizes.delete(key));
    makingSizes.set(key, making);
  }
  const sizes = await making;
  if (sizes === "busy") return { bytes: null, later: true };
  if (sizes === null) return { bytes: null, later: false };
  const bytes = sizes.find((size) => size.width === width)?.bytes;
  return bytes ? { bytes } : { bytes: null, later: false };
}
