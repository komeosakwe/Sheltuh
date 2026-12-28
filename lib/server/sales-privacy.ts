import { PG_CHECK_VIOLATION, PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgConstraint, pgErrorCode, type Db } from "./db";

export const STOPPED = "They asked us not to contact them, so they can’t be added.";

/** What was refused because it belongs to someone who asked us to stop (the trigger sales_people_stopped). */
export function stoppedField(err: unknown): "email" | "phone" | null {
  if (pgErrorCode(err) !== PG_CHECK_VIOLATION) return null;
  const broken = pgConstraint(err);
  return broken === "sales_people_stopped_email" ? "email" : broken === "sales_people_stopped_phone" ? "phone" : null;
}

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

/**
 * True when `err` is an undefined table, column or function error AND the
 * catalogue confirms 20261229000400_sales_mail_privacy.sql isn't applied (as
 * hostPlansMissing, ./host-plan.ts): the Gmail link is off without it. The
 * pipeline's migration needs it, so then the page is off too (./sales-pipeline.ts).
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
