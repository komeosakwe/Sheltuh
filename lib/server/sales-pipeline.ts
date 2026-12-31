import { PG_CHECK_VIOLATION, PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import { HttpError } from "./http";
import type { Handler } from "./route";
import { salesEmailsMissing } from "./sales-emails";

/** The function is one of 20261229000400's, which the pipeline's migration needs. */
const MISSING_CODES = [PG_UNDEFINED_TABLE, PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_CHECK_VIOLATION];

/**
 * True when the catalogue confirms 20261229000500_sales_pipeline.sql isn't
 * applied, after an error that could mean it (as salesPrivacyMissing, ./sales-privacy.ts).
 */
export async function salesPipelineMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (!code || !MISSING_CODES.includes(code)) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(`select to_regclass('private.sales_moves') is null as missing`);
    return row?.missing === true;
  } catch {
    return false;
  }
}

/** The same for 20261230000200_sales_event_cycle.sql: the three columns for someone's next event. */
export async function salesEventsMissing(db: Db, err: unknown): Promise<boolean> {
  if (pgErrorCode(err) !== PG_UNDEFINED_COLUMN) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select not exists (select 1 from pg_attribute where attrelid = to_regclass('private.sales_people') and attname = 'event_on' and not attisdropped) as missing`,
    );
    return row?.missing === true;
  } catch {
    return false;
  }
}

/**
 * A handler that reads or writes what those migrations add. Without the
 * pipeline's there's nothing to fall back to: it says so (503), and nothing is
 * saved. Without the event columns everyone is still read, with no event
 * (./handlers/sales-board.ts, salesCards), and only saving one says so; the
 * same for other addresses and their names (./sales-emails.ts). The run
 * that reads Gmail (./sales-sync.ts) carries on without it: it logs and sorts
 * with the functions from before, and offers a venue as a sponsor.
 */
export function withSalesPipeline<P extends Record<string, string>>(handler: Handler<P>): Handler<P> {
  return async (req, params, deps) => {
    try {
      return await handler(req, params, deps);
    } catch (err) {
      if (await salesPipelineMissing(deps.db, err)) {
        console.warn("Sales tracker: migration 20261229000500_sales_pipeline.sql isn't applied; the page is off until it is.");
        throw new HttpError(503, "Sales can’t be used until the database is updated.");
      }
      if (await salesEventsMissing(deps.db, err)) {
        console.warn("Sales tracker: migration 20261230000200_sales_event_cycle.sql isn't applied; nobody's event can be saved until it is.");
        throw new HttpError(503, "Their event can’t be saved until the database is updated.");
      }
      if (await salesEmailsMissing(deps.db, err)) {
        console.warn("Sales tracker: migration 20261231000060_sales_named_emails.sql isn't applied; other emails and their names can't be saved until it is.");
        throw new HttpError(503, "Other emails and their names can’t be saved until the database is updated.");
      }
      throw err;
    }
  };
}
