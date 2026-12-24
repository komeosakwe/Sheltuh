import { PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import { TICKET_LEFT_COLUMN } from "./records";

/**
 * General admission holds on a database without their migration
 * (supabase/migrations/20261230000000_ga_ticket_holds.sql;
 * docs/architecture.md, "General admission holds"), which may be applied
 * after the app deploys. Until it is, nothing is held and everything answers
 * as it did before holds: checkouts insert the order themselves, whoever pays
 * first gets the tickets, and a payment for tickets that have gone is
 * refunded. The same approach as payout-schema.ts: every query here is its
 * own transaction, so a failed one can't spoil the fallback.
 */

/** The error code of a 409 for tickets that are left but all in other people's baskets (general admission holds). */
export const TICKETS_HELD_CODE = "tickets_held";

/**
 * How long a database is remembered to lack the migration, so the public
 * pages don't try (and fail) first on every read. Once it's applied, holds
 * start within this long; a checkout meanwhile is made as before holds, which
 * the migration allows for.
 */
const REMEMBER_MISSING_MS = 30_000;
let missingUntil = new WeakMap<Db, number>();

/** Logged once per process while the database lacks the migration. */
let warned = false;

/**
 * True when `err` is an undefined table / function error AND the catalogue
 * confirms private.ticket_holds doesn't exist; any other error must still be
 * thrown.
 */
async function ticketHoldsMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(`select to_regclass('private.ticket_holds') is null as missing`);
    if (row?.missing !== true) return false;
  } catch {
    // Can't tell, so not confirmed: the caller throws the original error.
    return false;
  }
  missingUntil.set(db, Date.now() + REMEMBER_MISSING_MS);
  if (!warned) {
    warned = true;
    console.warn("Ticket holds: migration 20261230000000_ga_ticket_holds.sql isn't applied; no tickets are held until it is.");
  }
  return true;
}

/** Test hook: forget which databases lack the migration, and that the warning was logged. */
export function resetTicketHoldsMissing(): void {
  missingUntil = new WeakMap();
  warned = false;
}

/** Runs `withHolds`, or `before` (what the app did before holds) on a database without the migration. */
export async function orBeforeTicketHolds<T>(db: Db, withHolds: () => Promise<T>, before: () => Promise<T>): Promise<T> {
  if ((missingUntil.get(db) ?? 0) > Date.now()) return before();
  try {
    return await withHolds();
  } catch (err) {
    if (await ticketHoldsMissing(db, err)) return before();
    throw err;
  }
}

/**
 * Runs a read whose SQL has TICKET_LEFT_COLUMN (PUBLIC_EVENT_SELECT, the feed,
 * EVENT_DETAIL_SELECT): one query, or, while the migration is missing, the
 * same read without the holds (toPublicEventFromRow then shows what's unsold,
 * as before). `query`: how it's run, when not simply `db.query`.
 */
export async function queryWithTicketsLeft(
  db: Db,
  sql: string,
  params: unknown[],
  query: (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]> = (s, p) => db.query(s, p),
): Promise<Record<string, unknown>[]> {
  return orBeforeTicketHolds(
    db,
    () => query(sql, params),
    () => query(sql.replace(TICKET_LEFT_COLUMN, "null as ticket_left"), params),
  );
}
