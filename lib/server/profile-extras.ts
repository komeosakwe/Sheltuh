import type { Db } from "./db";
import { HttpError } from "./http";

/**
 * Profile covers, interests and links, and reports about events
 * (docs/architecture.md, "Covers, links and interests", "Event reports";
 * supabase/migrations/20261231000500_profile_extras_event_reports.sql): the
 * SQL every profile read shares, and the deploy-order check.
 */

/**
 * SQL: the member `userIdSql`'s interests, links and cover version (never its
 * bytes), as one JSON object (toProfileExtras, records.ts). Like photosOf,
 * only for a reader who may see the profile.
 */
export const extrasOf = (userIdSql: string) =>
  `(select json_build_object(
             'interests', coalesce(x.interests, '{}'::text[]),
             'spotifyPath', x.spotify_path,
             'links', coalesce(x.links, '{}'::text[]),
             'coverVersion', (select floor(extract(epoch from pc.updated_at) * 1000)::bigint::text
                                from private.profile_covers pc where pc.user_id = ${userIdSql}))
      from (select 1) one left join private.profile_extras x on x.user_id = ${userIdSql})`;

/** Databases seen with the migration applied: never un-applied while an app runs, so asked only until then. */
const ready = new WeakSet<Db>();

/**
 * Whether the migration is applied. It goes first (docs/DEPLOYMENT.md), but
 * without it profiles and the report queue work as they did, leaving the new
 * fields out, and what needs it answers 503 (requireProfileExtras).
 */
export async function profileExtrasReady(db: Db): Promise<boolean> {
  if (ready.has(db)) return true;
  const [row] = await db.query<{ applied: boolean }>(
    `select to_regclass('private.profile_covers') is not null and to_regclass('private.profile_extras') is not null as applied`,
  );
  if (row?.applied !== true) return false;
  ready.add(db);
  return true;
}

/** 503 `profile_extras_unavailable` until the migration is applied. */
export async function requireProfileExtras(db: Db): Promise<void> {
  if (await profileExtrasReady(db)) return;
  throw new HttpError(503, "This isn't available yet. Try again later.", undefined, { code: "profile_extras_unavailable" });
}
