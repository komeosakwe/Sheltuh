import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";

/** Logged once per process while the database lacks the migration. */
let missingWarned = false;

async function migrationMissing(db: Db): Promise<boolean> {
  const [row] = await db.query<{ missing: boolean }>(
    `select to_regclass('private.sales_hash_key') is null
         or to_regprocedure('private.sales_address_hash(text)') is null
         or to_regprocedure('private.delete_sales_person(uuid)') is null
         or to_regprocedure('private.sales_people_address_changed()') is null
         or not exists (select 1 from pg_catalog.pg_attribute
                         where attrelid = to_regclass('private.sales_mailboxes') and attname = 'sorting_failed_since' and not attisdropped) as missing`,
  );
  return row?.missing === true;
}

/** Whether the address of someone who asked us to stop can be remembered: the database does it itself once the migration is applied. */
export const stoppedAreRemembered = async (db: Db): Promise<boolean> => !(await migrationMissing(db));

/**
 * True when `err` is an undefined table, column or function error AND the
 * catalogue confirms 20261229000400_sales_mail_privacy.sql isn't applied (as
 * hostPlansMissing, ./host-plan.ts): the sales tracker works without it, with
 * the Gmail link off.
 */
export async function salesPrivacyMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION && code !== PG_UNDEFINED_COLUMN) return false;
  try {
    if (!(await migrationMissing(db))) return false;
  } catch {
    return false;
  }
  if (!missingWarned) {
    missingWarned = true;
    console.warn("Sales tracker: migration 20261229000400_sales_mail_privacy.sql isn't applied; the Gmail link is off until it is.");
  }
  return true;
}
