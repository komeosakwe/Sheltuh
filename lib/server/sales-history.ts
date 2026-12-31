import { PG_UNDEFINED_FUNCTION, pgErrorCode, type Db } from "./db";

/**
 * Who added and who deleted people in the sales tracker is kept in
 * private.sales_people_history (docs/architecture.md, "Sales tracker"), from
 * 20270106000000_sales_people_history.sql. The code can be live first: until
 * it's applied people are deleted as before, and nothing is kept.
 */

/** Logged once per process while the database lacks the migration. */
let missingWarned = false;

/** True when `err` is an undefined function and the catalogue confirms that migration isn't applied. */
async function salesHistoryMissing(db: Db, err: unknown): Promise<boolean> {
  if (pgErrorCode(err) !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(`select to_regprocedure('private.delete_sales_person(uuid, uuid)') is null as missing`);
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!missingWarned) {
    missingWarned = true;
    console.warn("Sales tracker: migration 20270106000000_sales_people_history.sql isn't applied; deletions aren't recorded until it is.");
  }
  return true;
}

/**
 * private.delete_sales_person, saying who did it: the deletion and its record
 * are one statement. Before that migration, the one-argument version from
 * before it (which may itself be missing: the caller handles that).
 */
export async function deleteSalesPerson(db: Db, personId: string, by: string): Promise<void> {
  try {
    await db.query(`select private.delete_sales_person($1::uuid, $2::uuid)`, [personId, by]);
  } catch (err) {
    if (!(await salesHistoryMissing(db, err))) throw err;
    await db.query(`select private.delete_sales_person($1)`, [personId]);
  }
}
