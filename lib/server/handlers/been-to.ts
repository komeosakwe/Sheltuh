import { requireCaller, requireVerifiedCaller } from "../auth";
import type { Db } from "../db";
import { HttpError, okPrivate, tooManyRequests, windowSeconds } from "../http";
import { hidesGoing, requireMemberSocial } from "../member-social";
import { decodeCursor, isUuid, parseLimit, toPage } from "../pagination";
import { EVENT_SELECT, toPublicEventFromRow } from "../records";
import type { Handler } from "../route";
import type { BeenToItem } from "../types";

/**
 * "Been to" (docs/architecture.md): the past events where one of a member's
 * tickets was scanned at the door (private.member_been_to). Always theirs to
 * see. Others who can open the profile see it only while the member has both
 * "Show me as going" and "Show Been to on my profile" on, and never an event
 * whose organiser or an admin switched Who's Going off, one known only by the
 * member's email address (`linked`: anyone can buy with someone else's), when
 * anyone was scanned, or anything about tickets or orders.
 */

/** Pages of other members' Been to per member per window. */
export const BEEN_TO_RATE_LIMIT = { hits: 60, window: "10 minutes" } as const;

const NOT_FOUND = "Profile not found.";

/** SQL: how many events are in the Been to of `userIdSql` as other members see it (beenToPage's `forOthers`). */
export const publicBeenToCount = (userIdSql: string) =>
  `(select count(*)::int from private.member_been_to(${userIdSql}) b
     join public.events be on be.id = b.event_id and be.whos_going_enabled
    where b.linked)`;

/** SQL: other members may see the Been to of `userIdSql` (who can open the profile is the caller's check). */
export const showsBeenTo = (userIdSql: string) =>
  `(exists (select 1 from private.member_privacy bp where bp.user_id = ${userIdSql} and bp.show_been_to)
    and not ${hidesGoing(userIdSql)})`;

/** One page of `userId`'s Been to, most recently ended first. */
async function beenToPage(db: Db, userId: string, forOthers: boolean, limit: number, offset: number): Promise<BeenToItem[]> {
  const visits = await db.query<{ event_id: string; checked_in_at: string | Date }>(
    `select b.event_id, b.checked_in_at
       from private.member_been_to($1) b
       join public.events e on e.id = b.event_id
      where (b.linked and e.whos_going_enabled) or not $2::boolean
      order by e.ends_at desc, e.id
      limit $3 offset $4`,
    [userId, forOthers, limit + 1, offset],
  );
  if (visits.length === 0) return [];
  const events = await db.query(`${EVENT_SELECT} where e.id = any($1::uuid[]) and e.status = 'published'`, [
    visits.map((v) => v.event_id),
  ]);
  const byId = new Map(events.map(toPublicEventFromRow).map((event) => [event.eventId, event]));
  return visits.flatMap((v) => {
    const event = byId.get(v.event_id);
    // Unpublished between the two reads: left out.
    return event ? [{ event, checkedInAt: new Date(v.checked_in_at).toISOString() }] : [];
  });
}

/** GET /api/me/been-to?cursor&limit — the caller's own, up to 50 a page. Signed in; empty with an unconfirmed email. */
export const listMyBeenTo: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  await requireMemberSocial(db);
  return okPrivate(toPage(await beenToPage(db, caller.userId, false, limit, offset), offset, limit));
};

/**
 * GET /api/profiles/[profileId]/been-to?cursor&limit — another member's:
 * public events only. 403 unverified; 429; and the profile's own 404 for a
 * profile the caller can't open (private.member_profile_visible) and for one
 * that doesn't show it, alike.
 */
export const listMemberBeenTo: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  if (!isUuid(profileId)) throw new HttpError(404, NOT_FOUND);
  const qs = new URL(req.url).searchParams;
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  await requireMemberSocial(db);
  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'member_been_to', $2, $3::interval) as allowed`,
    [caller.userId, BEEN_TO_RATE_LIMIT.hits, BEEN_TO_RATE_LIMIT.window],
  );
  if (!allowed) throw tooManyRequests("Too many requests. Try again in a few minutes.", windowSeconds(BEEN_TO_RATE_LIMIT.window));

  const [target] = await db.query<{ user_id: string }>(
    `select t.user_id from (select private.member_profile_visible($1, $2) as user_id) t
      where t.user_id is not null and ${showsBeenTo("t.user_id")}`,
    [caller.userId, profileId],
  );
  if (!target) throw new HttpError(404, NOT_FOUND);
  const items = await beenToPage(db, target.user_id, true, limit, offset);
  return okPrivate(toPage(items.map((item) => item.event), offset, limit));
};
