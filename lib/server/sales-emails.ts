import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";

/**
 * Someone's other addresses, each with a name (docs/architecture.md, "Sales
 * tracker", "More than one address"), come with
 * 20261230000300_sales_named_emails.sql. The code can be live first: until
 * it's applied nobody has any, the main address has no name, and only saving
 * either answers 503.
 */
export async function salesEmailsReady(db: Db): Promise<boolean> {
  const [row] = await db.query<{ ready: boolean }>(`select to_regclass('private.sales_person_emails') is not null as ready`);
  return row?.ready === true;
}

/** True when the catalogue confirms that migration isn't applied, after an error that could mean it. */
export async function salesEmailsMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_COLUMN && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    return !(await salesEmailsReady(db));
  } catch {
    return false;
  }
}
