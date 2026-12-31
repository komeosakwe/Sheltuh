import type { Db } from "./db";
import { HttpError } from "./http";

/**
 * The event listing fields on a database without their migration
 * (supabase/migrations/20270105000000_event_listing_fields.sql;
 * docs/architecture.md, "Event listing fields"), which may be applied after
 * the app deploys.
 *
 * - Reads never fail: the columns are read as the row's JSON
 *   (records.ts LISTING_COLUMN), so they're simply absent until it's applied.
 * - The feed's `city` filter matches nothing (no event is in a city yet).
 * - A write that sends a summary, access details or postcode is refused
 *   (503 `listing_fields_unavailable`) rather than dropped: the database's
 *   functions before the migration ignore those keys (the live edit's
 *   refuses them). One that only clears them (null or "") saves without
 *   them: there is nothing to clear.
 *
 * Only that the columns exist is remembered (per database), never that they
 * don't: the first request after the migration finds them.
 */

/** The fields a write can send, as EventInput and the private functions' p_fields name them. */
export const LISTING_FIELD_KEYS = ["summary", "accessDetails", "postcode"] as const;
export type ListingFieldKey = (typeof LISTING_FIELD_KEYS)[number];

/** The 503's `code` when a write sends a listing field before the migration. */
export const LISTING_FIELDS_UNAVAILABLE_CODE = "listing_fields_unavailable";
export const LISTING_FIELDS_UNAVAILABLE = "The summary, access details and postcode can't be saved yet. Remove them, or try again later.";

let present = new WeakMap<Db, true>();

/** Logged once per process while the database lacks the migration. */
let warned = false;

/** Test hook: forget which databases were seen with the columns, and that the warning was logged. */
export function resetListingFieldsSeen(): void {
  present = new WeakMap();
  warned = false;
}

/**
 * Whether public.events has the listing columns (city, summary,
 * access_details, postcode: all added together, so `city` and `summary`
 * stand for them). One catalogue read until they're seen, none after.
 */
export async function listingFieldsReady(db: Db): Promise<boolean> {
  if (present.has(db)) return true;
  const [row] = await db.query<{ ready: boolean }>(
    `select count(*) = 2 as ready
       from pg_catalog.pg_attribute
      where attrelid = 'public.events'::regclass and attname in ('city', 'summary') and attnum > 0 and not attisdropped`,
  );
  if (row?.ready === true) {
    present.set(db, true);
    return true;
  }
  if (!warned) {
    warned = true;
    console.warn("Event listing fields: migration 20270105000000_event_listing_fields.sql isn't applied; no event has a city, summary, access details or postcode until it is.");
  }
  return false;
}

/**
 * `fields` ready for the database's write functions: as they are when the
 * columns exist (or none of the listing keys is sent); without the keys when
 * they don't and each one sent only clears; otherwise a 503
 * (LISTING_FIELDS_UNAVAILABLE_CODE), with fieldErrors on each one sent.
 */
export async function withListingFieldsSupported<T extends Partial<Record<ListingFieldKey, string | null>>>(
  db: Db,
  fields: T,
): Promise<T> {
  const sent = LISTING_FIELD_KEYS.filter((key) => fields[key] !== undefined);
  if (sent.length === 0 || (await listingFieldsReady(db))) return fields;
  const values = sent.filter((key) => fields[key] !== null);
  if (values.length > 0) {
    throw new HttpError(
      503,
      LISTING_FIELDS_UNAVAILABLE,
      Object.fromEntries(values.map((key) => [key, LISTING_FIELDS_UNAVAILABLE])),
      { code: LISTING_FIELDS_UNAVAILABLE_CODE },
    );
  }
  const without = { ...fields };
  for (const key of sent) delete without[key];
  return without;
}
