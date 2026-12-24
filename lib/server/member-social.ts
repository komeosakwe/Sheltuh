import type { Db } from "./db";
import { HttpError } from "./http";

/**
 * Member privacy, member follows and "Been to" (docs/architecture.md, "Member
 * privacy"; supabase/migrations/20261231000400_member_social.sql): the SQL
 * every read shares, and the deploy-order check.
 */

/**
 * SQL: the member `userIdSql` turned "Show me as going" off. Every read that
 * names someone as going must leave them out with this (or the database's
 * private.member_hides_going, which reads the same row): the Who's Going
 * list, a profile's plans and "Been to", and starting a conversation. Counts
 * don't use it: they're counted, but not shown.
 */
export const hidesGoing = (userIdSql: string) =>
  `exists (select 1 from private.member_privacy mp where mp.user_id = ${userIdSql} and not mp.show_as_going)`;

/**
 * SQL: `ownerSql` may be shown the member `otherSql` in a list of follows, or
 * have them counted: their profile is visible, they aren't suspended and
 * neither blocks the other (private.member_profile_visible's rules for the
 * other member, so everyone listed can be opened).
 */
export const followListable = (otherSql: string, ownerSql: string) =>
  `exists (select 1 from public.profiles lp where lp.user_id = ${otherSql} and lp.profile_visible)
   and not exists (select 1 from private.social_suspensions ls where ls.user_id = ${otherSql})
   and not exists (select 1 from public.user_blocks lb
                    where (lb.blocker_id = ${ownerSql} and lb.blocked_id = ${otherSql})
                       or (lb.blocker_id = ${otherSql} and lb.blocked_id = ${ownerSql}))`;

/** SQL: how many follow the member `ownerSql` (approved, and listable). */
export const followerCountOf = (ownerSql: string) =>
  `(select count(*)::int from private.member_follows fc
     where fc.followed_id = ${ownerSql} and fc.status = 'accepted' and ${followListable("fc.follower_id", ownerSql)})`;

/** SQL: `meSql`'s follow of `otherSql` as they see it: its status, or null (none, or taken back). */
export const myFollowOf = (meSql: string, otherSql: string) =>
  `(select mf.status from private.member_follows mf
     where mf.follower_id = ${meSql} and mf.followed_id = ${otherSql} and not mf.withdrawn)`;

/** SQL: `otherSql` follows `meSql` (approved). */
export const followsMe = (meSql: string, otherSql: string) =>
  `exists (select 1 from private.member_follows tf
     where tf.follower_id = ${otherSql} and tf.followed_id = ${meSql} and tf.status = 'accepted')`;

/** Databases seen with the migration applied: never un-applied while an app runs, so asked only until then. */
const ready = new WeakSet<Db>();

/**
 * Whether the migration is applied. It goes first (docs/DEPLOYMENT.md), but an
 * app that starts before it must not break the event page: the reads that
 * existed before leave this feature out (nobody can have turned anything off
 * yet), and the new routes answer 503 (requireMemberSocial).
 */
export async function memberSocialReady(db: Db): Promise<boolean> {
  if (ready.has(db)) return true;
  const [row] = await db.query<{ applied: boolean }>(
    `select to_regclass('private.member_privacy') is not null and to_regclass('private.member_follows') is not null as applied`,
  );
  if (row?.applied !== true) return false;
  ready.add(db);
  return true;
}

/** 503 `member_social_unavailable` until the migration is applied. */
export async function requireMemberSocial(db: Db): Promise<void> {
  if (await memberSocialReady(db)) return;
  throw new HttpError(503, "This isn't available yet. Try again later.", undefined, { code: "member_social_unavailable" });
}
