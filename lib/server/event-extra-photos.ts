import { PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import { EXTRA_PHOTOS_COLUMN } from "./records";

/**
 * Extra event photos on a database without their migration
 * (supabase/migrations/20261224000000_event_extra_photos.sql;
 * docs/architecture/admin-authoring.md, "Extra event photos"), which may be applied after the
 * app deploys: until then no event has any and every read answers as before
 * (the same approach as payout-schema.ts). Every query here is its own
 * transaction, so a failed one can't spoil the read that follows. Nothing
 * remembers that the table was missing: the first request after the migration
 * finds it.
 */

/** Logged once per process while the database lacks the migration. */
let warned = false;

/**
 * True when `err` is an undefined table / function error AND the catalogue
 * confirms private.event_extra_photos doesn't exist; any other error must
 * still be thrown.
 */
export async function extraPhotosMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select to_regclass('private.event_extra_photos') is null as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    // Can't tell, so not confirmed: the caller throws the original error.
    return false;
  }
  if (!warned) {
    warned = true;
    console.warn("Extra event photos: migration 20261224000000_event_extra_photos.sql isn't applied; no event has any until it is.");
  }
  return true;
}

/** Test hook: forget that the warning was logged. */
export function resetExtraPhotosWarning(): void {
  warned = false;
}

/**
 * Runs a read whose SQL has EXTRA_PHOTOS_COLUMN (EVENT_DETAIL_SELECT,
 * ADMIN_EVENT_ONE_SELECT): one query, or, while the migration is missing, the
 * same read again without the photos.
 */
export async function queryWithExtraPhotos(db: Db, sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
  try {
    return await db.query(sql, params);
  } catch (err) {
    if (await extraPhotosMissing(db, err)) return db.query(sql.replace(EXTRA_PHOTOS_COLUMN, "null as extra_photos"), params);
    throw err;
  }
}

/** Runs `work`; `missing`'s answer (or throw) instead when it fails because the migration isn't applied yet. */
export async function orBeforeMigration<T>(db: Db, work: () => Promise<T>, missing: () => T): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (await extraPhotosMissing(db, err)) return missing();
    throw err;
  }
}
