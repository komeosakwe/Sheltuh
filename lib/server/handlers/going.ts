import { requireCaller, requireVerifiedCaller, type Caller } from "../auth";
import type { Db } from "../db";
import { HttpError, okPrivate, okPublic, tooManyRequests, windowSeconds } from "../http";
import { hidesGoing, memberSocialReady } from "../member-social";
import { decodeCursor, isUuid, parseLimit, toPage } from "../pagination";
import { tablesReady } from "../schema-ready";
import { avatarVersionOf, toGoingAttendee } from "../records";
import type { Handler } from "../route";
import type { GoingSummary, MyGoingStatus } from "../types";

/**
 * "Who's Going" (docs/architecture.md). Only published events have a Who's
 * Going; anything else is a 404. It's "open" while the event hasn't ended and
 * the per-event switch (events.whos_going_enabled) is on; once closed, nothing
 * is shown. Suspended members (private.social_suspensions) are left out of
 * every list and count.
 */

const NOT_FOUND = "Event not found.";

/**
 * SQL for "Who's Going is open" on an events row aliased `e`. Never for an
 * external event (tickets sold elsewhere: nobody can show they hold one), so
 * it reads as closed (private.set_going refuses it the same way).
 */
export const OPEN = `(e.whos_going_enabled and e.ends_at > now() and e.ticketing_mode = 'sheltuh')`;

/** SQL: the event_attendees row aliased `a` belongs to a suspended member. */
export const SUSPENDED_ATTENDEE = `exists (select 1 from private.social_suspensions s where s.user_id = a.user_id)`;

/**
 * SQL: the event_attendees row aliased `a` and the viewer ($2) block one
 * another (either way round). Blocked members are left out of each other's
 * attendee lists; the public count still includes them.
 */
const BLOCKED_WITH_VIEWER = `exists (select 1 from public.user_blocks b
  where (b.blocker_id = $2 and b.blocked_id = a.user_id) or (b.blocker_id = a.user_id and b.blocked_id = $2))`;

/** Below this many members going, the public count is withheld: small numbers can identify people. */
export const GOING_COUNT_THRESHOLD = 3;

/**
 * SQL for "a ticketless "I'm going" (private.event_interest) is open" on an
 * events row aliased `e`: Sheltüh-ticketed and not ended (published is the
 * caller's filter). Independent of the organiser's Who's Going switch: it's a
 * count with no names. private.set_event_interest and event_interest_state
 * decide the same.
 */
export const INTEREST_OPEN = `(e.ticketing_mode = 'sheltuh' and e.ends_at > now())`;

/**
 * SQL (over `e`): how many tapped "I'm going" without a ticket
 * (private.event_interest), or null when interest isn't open. Every live tap,
 * with no exclusion: a ticket holder on Who's Going who also tapped is in
 * both numbers. Leaving them out here would make the two numbers move
 * together (one down, one up) when that member leaves Who's Going, which
 * names them to anyone watching the list. The primary key serves it.
 *
 * Shown on the event page only. It must never feed trending, the feed's
 * `goingCount`, ranking or any other ordering: a tap needs no ticket, so two
 * accounts' worth of taps would move an event up (docs/architecture.md,
 * "Interested (going without a ticket)", "Accepted risks").
 */
export const INTERESTED_COUNT = `case when ${INTEREST_OPEN} then (
             select count(*)::int from private.event_interest i where i.event_id = e.id)
           end`;

/** Whether 20261231000000_event_interest.sql is applied. Until it is, interest reads as closed and has no count. */
export const eventInterestReady = tablesReady("private.event_interest");

/**
 * GET /going's shared cache: the event page's window (public-events.ts
 * PUBLIC_EVENT_CACHE_CONTROL, and external-going's), at most about a minute
 * stale. Spelled out, not imported: public-events.ts imports this module at
 * load time. going.test.ts pins that the two match.
 */
export const GOING_SUMMARY_CACHE_CONTROL = "public, max-age=0, s-maxage=15, stale-while-revalidate=45";

/** A count withheld below GOING_COUNT_THRESHOLD, as null (absent counts never say how few). */
export const shownCount = (count: number | null | undefined): number | null =>
  typeof count === "number" && count >= GOING_COUNT_THRESHOLD ? count : null;

/**
 * Attendee-list requests allowed per member per window. Loading an event page
 * is one request, "Show more" one more per 50 names; this is well above any
 * browsing pace and well below a scrape.
 */
export const ATTENDEE_LIST_RATE_LIMIT = { hits: 30, window: "10 minutes" } as const;

/**
 * GET /api/events/[eventId]/going — public; only counts, never who, and not
 * even those below the threshold. `interestedCount`: every ticketless "I'm
 * going" tap (handlers/interest.ts, INTERESTED_COUNT), separate from `count`
 * (a person can be in both), null below the threshold, when interest isn't
 * open (external or ended), or before its migration is applied. Nothing in it
 * depends on the caller (no token is read), so a CDN shares it briefly
 * (GOING_SUMMARY_CACHE_CONTROL), as external-going's. That coarsens casual
 * polling and spares the database; it isn't a privacy control (an edge miss
 * or a changed query string reads fresh).
 */
export const getGoingSummary: Handler<{ eventId: string }> = async (_req, { eventId }, { db }) => {
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  const interestedCount = (await eventInterestReady(db)) ? INTERESTED_COUNT : "null::int";
  const [row] = await db.query<{ open: boolean; count: number; interested_count: number | null }>(
    `select ${OPEN} as open,
            (select count(*)::int from public.event_attendees a
              where a.event_id = e.id and not ${SUSPENDED_ATTENDEE}) as count,
            ${interestedCount} as interested_count
       from public.events e
      where e.id = $1 and e.status = 'published'`,
    [eventId],
  );
  if (!row) throw new HttpError(404, NOT_FOUND);
  const countHidden = row.open && row.count < GOING_COUNT_THRESHOLD;
  const summary: GoingSummary = {
    count: row.open && !countHidden ? row.count : 0,
    closed: !row.open,
    countHidden,
    interestedCount: shownCount(row.interested_count),
  };
  return okPublic(summary, GOING_SUMMARY_CACHE_CONTROL);
};

/**
 * GET /api/events/[eventId]/going/attendees?cursor — verified members with a
 * profile that isn't suspended (403 otherwise), rate-limited per member (429).
 * Display names and opaque per-event ids, oldest opt-in first, up to 50 a
 * page, with the member's profile id, username (if set) and photo when
 * their profile is visible. An empty page once the event is closed. Members
 * who block the viewer, or whom the viewer blocks, are left out, and so is
 * anyone whose "Show me as going" is off (docs/architecture.md, "Member
 * privacy"), the viewer included: the list is what others see. The public
 * count still has them.
 */
export const listGoingAttendees: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  const qs = new URL(req.url).searchParams;
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));

  const [viewer] = await db.query<{ open: boolean | null; has_profile: boolean; suspended: boolean }>(
    `select (select ${OPEN} from public.events e where e.id = $1 and e.status = 'published') as open,
            exists (select 1 from public.profiles p where p.user_id = $2) as has_profile,
            exists (select 1 from private.social_suspensions s where s.user_id = $2) as suspended`,
    [eventId, caller.userId],
  );
  if (viewer.open === null) throw new HttpError(404, NOT_FOUND);
  if (viewer.suspended) throw new HttpError(403, "Your profile can't be shown on events right now.");
  if (!viewer.has_profile) throw new HttpError(403, "Create a profile to see who's going.");

  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'going_attendees', $2, $3::interval) as allowed`,
    [caller.userId, ATTENDEE_LIST_RATE_LIMIT.hits, ATTENDEE_LIST_RATE_LIMIT.window],
  );
  if (!allowed) throw tooManyRequests("Too many requests. Try again in a few minutes.", windowSeconds(ATTENDEE_LIST_RATE_LIMIT.window));

  if (!viewer.open) return okPrivate({ items: [] });

  // The profile id, username and photo only for a visible profile (the
  // member opted in); blocked members and suspended ones aren't listed at all.
  const hidden = (await memberSocialReady(db)) ? `and not ${hidesGoing("a.user_id")}` : "";
  const rows = await db.query(
    `select a.id, p.display_name, a.user_id = $2 as is_you,
            case when p.profile_visible then p.public_id end as profile_id,
            case when p.profile_visible
                 then (select u.username from private.member_usernames u where u.user_id = a.user_id) end as username,
            case when p.profile_visible then ${avatarVersionOf("a.user_id")} end as avatar_version
       from public.event_attendees a
       join public.profiles p on p.user_id = a.user_id
      where a.event_id = $1 and not ${SUSPENDED_ATTENDEE} and not ${BLOCKED_WITH_VIEWER} ${hidden}
      order by a.created_at, a.id
      limit $3 offset $4`,
    [eventId, caller.userId, limit + 1, offset],
  );
  return okPrivate(toPage(rows.map(toGoingAttendee), offset, limit));
};

/**
 * The caller's status on an event, or undefined if the event isn't published.
 * `eligible` means a PUT would succeed given a profile; it's only ever true
 * for a verified email.
 */
async function myGoingStatus(db: Db, caller: Caller, eventId: string): Promise<MyGoingStatus | undefined> {
  const verifiedEmail = caller.emailVerified && caller.email ? caller.email : null;
  const hidden = (await memberSocialReady(db)) ? hidesGoing("$2") : "false";
  const [row] = await db.query<{
    published: boolean;
    open: boolean;
    going: boolean;
    has_profile: boolean;
    suspended: boolean;
    has_ticket: boolean;
    going_hidden: boolean;
    ticket_name: string | null;
  }>(
    `select e.id is not null as published,
            coalesce(${OPEN}, false) as open,
            exists (select 1 from public.event_attendees a where a.event_id = $1 and a.user_id = $2) as going,
            exists (select 1 from public.profiles p where p.user_id = $2) as has_profile,
            exists (select 1 from private.social_suspensions s where s.user_id = $2) as suspended,
            -- Holds a ticket: as private.set_going decides (member_held_tickets).
            ($3::text is not null and exists (
              select 1 from private.member_held_tickets($2, $3::text) h where h.event_id = $1
            )) as has_ticket,
            ${hidden} as going_hidden,
            -- Their own order's name, by their verified email: never the buyer's of a ticket passed on to them.
            (select o.buyer_name from public.orders o
              where $3::text is not null and o.status = 'paid' and lower(o.buyer_email) = lower($3::text)
                and o.event_id = $1 and o.buyer_name is not null
              order by o.created_at desc, o.id limit 1) as ticket_name
       from (select 1) as one
       left join public.events e on e.id = $1 and e.status = 'published'`,
    [eventId, caller.userId, verifiedEmail],
  );
  if (!row.published) return undefined;
  const eligible = row.open && row.has_ticket && !row.suspended;
  return {
    going: row.going,
    eligible,
    hasProfile: row.has_profile,
    ...(row.going_hidden ? { goingHidden: true as const } : {}),
    ...(eligible && !row.has_profile && row.ticket_name ? { ticketName: row.ticket_name } : {}),
  };
}

/** GET /api/events/[eventId]/going/me */
export const getMyGoing: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  const status = await myGoingStatus(db, caller, eventId);
  if (!status) throw new HttpError(404, NOT_FOUND);
  return okPrivate(status);
};

/**
 * PUT /api/events/[eventId]/going/me — opt in. Eligibility is decided in
 * one atomic step by private.set_going, against the caller's verified email.
 * Idempotent. With "Show me as going" off (`goingHidden`) it still works:
 * they're counted, and shown to nobody until they turn it on.
 */
export const putMyGoing: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);

  const [{ result }] = await db.query<{ result: string }>(`select private.set_going($1, $2, $3) as result`, [
    eventId,
    caller.userId,
    caller.email,
  ]);
  switch (result) {
    case "going":
      break;
    case "event_unavailable":
      throw new HttpError(404, "Who's Going isn't open for this event.");
    case "no_profile":
      throw new HttpError(409, "Create a profile before you show that you're going.");
    case "suspended":
      throw new HttpError(403, "Your profile can't be shown on events right now.");
    case "not_eligible":
      throw new HttpError(
        403,
        "Only ticket holders can show they're going. Use the email address your ticket was sent to.",
      );
    default:
      throw new Error(`Unexpected set_going result: ${result}`);
  }

  const status = await myGoingStatus(db, caller, eventId);
  if (!status) throw new HttpError(404, NOT_FOUND);
  return okPrivate(status);
};

/**
 * DELETE /api/events/[eventId]/going/me — opt out. Idempotent, and works
 * whatever state the event is in: withdrawing is never blocked.
 */
export const deleteMyGoing: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  await db.query(`delete from public.event_attendees where event_id = $1 and user_id = $2`, [eventId, caller.userId]);
  const status = await myGoingStatus(db, caller, eventId);
  return okPrivate(status ?? { going: false, eligible: false, hasProfile: await hasProfile(db, caller.userId) });
};

async function hasProfile(db: Db, userId: string): Promise<boolean> {
  const rows = await db.query(`select 1 from public.profiles where user_id = $1`, [userId]);
  return rows.length > 0;
}
