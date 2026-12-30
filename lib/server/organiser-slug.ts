import { isOrganiserSlug } from "@/lib/organiser-profile";
import { PG_UNDEFINED_COLUMN, pgErrorCode, type Db } from "./db";
import { isUuid } from "./pagination";

/**
 * Finding an organiser by what's in their page's address
 * (docs/architecture.md, "Organiser addresses"): their slug
 * (organisers.slug, 20270104000000_organiser_slugs.sql) or, as before, their
 * id. Both keep working: /organisers/{id} redirects to the slug's address.
 *
 * On a database without the migration (it may be applied after the code
 * deploys) no organiser has a slug: a lookup by one finds nothing, and the id
 * works as it always did. Every query here is its own statement outside any
 * transaction, so a failed one spoils nothing.
 */

/** What an address segment names: an organiser's id or their slug. */
export type OrganiserKey = { by: "id" | "slug"; value: string };

/** The key in an address segment, or null when it can be neither an id nor a slug (no query needed). */
export function organiserKey(segment: string): OrganiserKey | null {
  if (isUuid(segment)) return { by: "id", value: segment };
  if (isOrganiserSlug(segment)) return { by: "slug", value: segment };
  return null;
}

/** Logged once per process while the database lacks the migration. */
let warned = false;

/**
 * True when `err` is an undefined-column error AND the catalogue confirms
 * public.organisers has no slug column yet; any other error must be thrown.
 */
async function slugColumnMissing(db: Db, err: unknown): Promise<boolean> {
  if (pgErrorCode(err) !== PG_UNDEFINED_COLUMN) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select not exists (select 1 from pg_attribute
                           where attrelid = 'public.organisers'::regclass and attname = 'slug' and not attisdropped) as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!warned) {
    warned = true;
    console.warn("Organiser addresses: migration 20270104000000_organiser_slugs.sql isn't applied; organiser pages use their ids until it is.");
  }
  return true;
}

/**
 * Runs `sql(column)`, whose one parameter `$1` is the key's value compared
 * with `column` (`o.id` or `o.slug`, the organisers row being `o`). A lookup
 * by slug on a database without the column finds nothing.
 */
export async function queryByOrganiserKey<T = Record<string, unknown>>(
  db: Db,
  key: OrganiserKey,
  sql: (column: "o.id" | "o.slug") => string,
): Promise<T[]> {
  if (key.by === "id") return db.query<T>(sql("o.id"), [key.value]);
  try {
    return await db.query<T>(sql("o.slug"), [key.value]);
  } catch (err) {
    if (await slugColumnMissing(db, err)) return [];
    throw err;
  }
}

/** Test hook: forget that the warning was logged. */
export function resetOrganiserSlugWarning(): void {
  warned = false;
}
