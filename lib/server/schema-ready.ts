import type { Db } from "./db";

/**
 * Deploy-order tolerance: whether a migration's tables are there yet. The
 * migration goes first (docs/DEPLOYMENT.md), but an app that starts before it
 * must not break the pages that already worked. `tables`: schema-qualified
 * names the migration makes. The answer is remembered per database only once
 * it's yes (a migration is never un-applied while an app runs), so a running
 * app picks the migration up on the next request.
 */
export function tablesReady(...tables: string[]): (db: Db) => Promise<boolean> {
  const ready = new WeakSet<Db>();
  return async (db) => {
    if (ready.has(db)) return true;
    const [row] = await db.query<{ applied: boolean }>(
      `select not exists (select 1 from unnest($1::text[]) t where to_regclass(t) is null) as applied`,
      [tables],
    );
    if (row?.applied !== true) return false;
    ready.add(db);
    return true;
  };
}
