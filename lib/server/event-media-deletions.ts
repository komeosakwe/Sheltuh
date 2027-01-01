/**
 * The album's deletion queue (private.event_media_deletions): the R2 files of
 * photos whose rows have gone, queued by trigger event_photos_removed
 * (supabase/migrations/20270108000000_event_album.sql) whatever removed them.
 * Worked by the 5-minute cron (/api/cron/email-outbox, after the email
 * steps) and, for a deletion someone just asked for, straight after the
 * response. Each batch is leased first (its next attempt pushed back), so two
 * runs at once never take the same rows; a key that fails stays queued and
 * is tried again later, backing off to once a day. Never throws: the cron's
 * other steps, and the response, don't depend on it.
 */
import { pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";
import { eventAlbumReady } from "./event-album";
import type { ObjectStorage } from "./object-storage";

/** Keys per DeleteObjects call (S3's and R2's most). */
export const EVENT_MEDIA_DELETE_BATCH = 1000;
/** Batches per cron run: at most 5,000 files every 5 minutes. */
export const EVENT_MEDIA_DELETE_BATCHES_PER_RUN = 5;
/** No new batch is started after this long, so the cron stays well inside its maxDuration. */
export const EVENT_MEDIA_DELETE_BUDGET_MS = 20_000;

export interface DrainResult {
  deleted: number;
  failed: number;
}

/** Leases up to `limit` due rows, pushing each one's next attempt back (1 minute, doubling, at most a day). */
async function lease(db: Db, limit: number): Promise<{ id: string; object_key: string }[]> {
  return db.query<{ id: string; object_key: string }>(
    `with due as (
       select d.id from private.event_media_deletions d
        where d.next_attempt_at <= now()
        order by d.next_attempt_at, d.id
        limit $1
          for update skip locked)
     update private.event_media_deletions d
        set attempts = d.attempts + 1,
            next_attempt_at = now() + least(interval '1 minute' * power(2, least(d.attempts, 11)), interval '1 day')
       from due
      where d.id = due.id
     returning d.id::text, d.object_key`,
    [limit],
  );
}

/** Works the queue: up to `batches` batches of `batchSize`. Storage failures leave rows queued (counted as failed). */
export async function drainEventMediaDeletions(
  db: Db,
  storage: ObjectStorage,
  { batches = EVENT_MEDIA_DELETE_BATCHES_PER_RUN, batchSize = EVENT_MEDIA_DELETE_BATCH, budgetMs = EVENT_MEDIA_DELETE_BUDGET_MS } = {},
): Promise<DrainResult> {
  const result: DrainResult = { deleted: 0, failed: 0 };
  const started = Date.now();
  for (let i = 0; i < batches && Date.now() - started < budgetMs; i += 1) {
    const rows = await lease(db, batchSize);
    if (rows.length === 0) break;
    let failed: Set<string>;
    try {
      failed = new Set(await storage.remove(rows.map((r) => r.object_key)));
    } catch (err) {
      // The whole batch waits for its next attempt. No keys in the log.
      console.error("Album deletions: storage unreachable:", err instanceof Error ? err.message : "unknown error");
      result.failed += rows.length;
      break;
    }
    const done = rows.filter((r) => !failed.has(r.object_key)).map((r) => r.id);
    if (done.length > 0) await db.query(`delete from private.event_media_deletions where id = any($1::bigint[])`, [done]);
    result.deleted += done.length;
    result.failed += rows.length - done.length;
    if (rows.length < batchSize) break;
  }
  if (result.failed > 0) console.error(`Album deletions: ${result.failed} file(s) not deleted; they'll be tried again.`);
  return result;
}

/**
 * The cron's step: skipped (undefined) without storage or before the
 * migration; never throws (logged by SQLSTATE only).
 */
export async function runEventMediaDeletions(deps: Pick<Deps, "db" | "albumStorage">): Promise<DrainResult | undefined> {
  try {
    const storage = deps.albumStorage();
    if (!storage || !(await eventAlbumReady(deps.db))) return undefined;
    return await drainEventMediaDeletions(deps.db, storage);
  } catch (err) {
    console.error("Album deletions failed:", pgErrorCode(err) ?? "unknown error");
    return undefined;
  }
}

/** After a deletion someone asked for: one batch, once the response has gone (the cron picks up anything left). */
export function drainEventMediaDeletionsSoon(deps: Pick<Deps, "db" | "albumStorage" | "defer">): void {
  if (!deps.albumStorage()) return;
  deps.defer(async () => {
    const storage = deps.albumStorage();
    if (!storage) return;
    try {
      await drainEventMediaDeletions(deps.db, storage, { batches: 1 });
    } catch (err) {
      console.error("Album deletions failed:", pgErrorCode(err) ?? "unknown error");
    }
  });
}
