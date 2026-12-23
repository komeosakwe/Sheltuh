import { requireCaller, requireVerifiedCaller } from "../auth";
import type { Db } from "../db";
import { capReached, createdPrivate, HttpError, noContentPrivate, okPrivate, tooManyRequests, windowSeconds } from "../http";
import { followerCountOf, followListable, followsMe, myFollowOf, requireMemberSocial } from "../member-social";
import { decodeCursor, isUuid, parseLimit, toPage } from "../pagination";
import { avatarVersionOf, toFollowMember, toMemberFollow } from "../records";
import type { Handler } from "../route";
import type { MemberSocialCounts } from "../types";
import { profileState } from "./profiles";

/**
 * Members following members (docs/architecture.md, "Following members").
 * Separate from following organisers (follows.ts). Members are addressed by
 * `profileId` only. A member's lists are theirs alone; anyone who can open
 * their profile sees how many followers they have, never who.
 */
export const MEMBER_FOLLOW_LIMITS = {
  /** Follows and waiting requests one member can have. */
  maxFollows: 1000,
  /** Requests waiting for one member's answer, from anyone. */
  maxWaitingRequests: 200,
  /** New follows and requests per member per window (unfollowing doesn't count). */
  newFollows: { hits: 60, window: "1 hour" },
  /** Pages of followers, following and requests (together) per member per window. */
  lists: { hits: 120, window: "10 minutes" },
} as const;

const NOT_FOUND = "Profile not found.";
const SUSPENDED = "Your profile can't be used right now.";

/**
 * POST /api/profiles/[profileId]/follow — verified members with a visible
 * profile of their own. 201 a new follow or request, 200 one already there;
 * `status` says which it is ("following", or "requested" when the member
 * approves followers). Idempotent. 400 yourself; 403 unverified or suspended;
 * 404 a profile the caller can't open (hidden, blocked either way, suspended,
 * unknown); 409 `no_profile`, `profile_hidden` or `follow_limit`; 429 (the caller's own new
 * follows; or, with `code: "requests_full"` and no Retry-After, a member with too many requests waiting).
 * Atomic in private.follow_member.
 */
export const followMember: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  if (!isUuid(profileId)) throw new HttpError(404, NOT_FOUND);
  const { newFollows, maxFollows, maxWaitingRequests } = MEMBER_FOLLOW_LIMITS;
  const [{ result, created }] = await db.query<{ result: string; created: boolean }>(
    `select * from private.follow_member($1, $2, $3, $4, $5, $6::interval)`,
    [caller.userId, profileId, maxFollows, maxWaitingRequests, newFollows.hits, newFollows.window],
  );
  switch (result) {
    case "following":
    case "requested":
      break;
    case "suspended":
      throw new HttpError(403, SUSPENDED);
    case "no_profile":
      throw new HttpError(409, "Make a profile before you follow people.", undefined, { code: "no_profile" });
    case "profile_hidden":
      throw new HttpError(409, "Show your profile to other members before you follow people.", undefined, {
        code: "profile_hidden",
      });
    case "not_found":
      throw new HttpError(404, NOT_FOUND);
    case "self":
      throw new HttpError(400, "You can't follow yourself.");
    case "limit":
      throw new HttpError(409, `You're following ${maxFollows} people, the most there can be. Unfollow some first.`, undefined, {
        code: "follow_limit",
      });
    case "requests_full":
      // No wait lifts it: they have to answer some.
      throw capReached("They can't take any more follow requests right now.", undefined, { code: "requests_full" });
    case "rate_limited":
      throw tooManyRequests("You've followed a lot of people in the last hour. Try again later.", windowSeconds(newFollows.window));
    default:
      throw new Error(`Unexpected follow_member result: ${result}`);
  }
  const [row] = await db.query(
    `select ${followsMe("$1", "p.user_id")} as follows_you from public.profiles p where p.public_id = $2`,
    [caller.userId, profileId],
  );
  const body = toMemberFollow({ follow_status: result === "following" ? "accepted" : "requested", follows_you: row?.follows_you });
  return created ? createdPrivate(body) : okPrivate(body);
};

/**
 * DELETE /api/profiles/[profileId]/follow — unfollows, or takes a request
 * back. Signed in is enough, and it works whatever the member's profile is
 * now. 204 always, so it says nothing about the profile.
 */
export const unfollowMember: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  if (isUuid(profileId)) await db.query(`select private.unfollow_member($1, $2)`, [caller.userId, profileId]);
  return noContentPrivate();
};

/** Which side of private.member_follows (`f`) the caller ($1) is on, and which rows. */
const LISTS = {
  followers: { mine: "f.followed_id", other: "f.follower_id", status: "accepted" },
  following: { mine: "f.follower_id", other: "f.followed_id", status: "accepted" },
  requests: { mine: "f.followed_id", other: "f.follower_id", status: "requested" },
} as const;

/** SQL: how many are in one of the caller's ($1) lists, exactly as the list shows them. */
const listCount = ({ mine, other, status }: (typeof LISTS)[keyof typeof LISTS]) =>
  `(select count(*)::int from private.member_follows f
     where ${mine} = $1 and f.status = '${status}' and ${followListable(other, "$1")})`;

/**
 * One of the caller's own lists, newest first, up to 50 a page. Names and
 * photos of other members, so a verified email, and not while suspended
 * (403), like the Who's Going list; rate-limited (429).
 */
const memberList = (list: keyof typeof LISTS): Handler => async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  await requireMemberSocial(db);
  if ((await profileState(db, caller.userId)).suspended) throw new HttpError(403, SUSPENDED);

  const { hits, window } = MEMBER_FOLLOW_LIMITS.lists;
  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'member_follow_lists', $2, $3::interval) as allowed`,
    [caller.userId, hits, window],
  );
  if (!allowed) throw tooManyRequests("Too many requests. Try again in a few minutes.", windowSeconds(window));

  const { mine, other, status } = LISTS[list];
  const rows = await db.query(
    `select p.public_id, p.display_name,
            (select u.username from private.member_usernames u where u.user_id = p.user_id) as username,
            ${avatarVersionOf("p.user_id")} as avatar_version,
            ${myFollowOf("$1", "p.user_id")} as follow_status,
            ${followsMe("$1", "p.user_id")} as follows_you
       from private.member_follows f
       join public.profiles p on p.user_id = ${other}
      where ${mine} = $1 and f.status = '${status}' and ${followListable(other, "$1")}
      order by f.status_at desc, p.public_id
      limit $2 offset $3`,
    [caller.userId, limit + 1, offset],
  );
  return okPrivate(toPage(rows.map(toFollowMember), offset, limit));
};

/** GET /api/me/followers?cursor&limit */
export const listMyFollowers: Handler = memberList("followers");

/** GET /api/me/following/members?cursor&limit (GET /api/me/following is the organisers the caller follows). */
export const listMyFollowedMembers: Handler = memberList("following");

/** GET /api/me/follow-requests?cursor&limit — people waiting for the caller's approval. */
export const listMyFollowRequests: Handler = memberList("requests");

/** DELETE /api/me/followers/[profileId] — removes a follower. Silent; 204, idempotent. */
export const removeFollower: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  if (isUuid(profileId)) {
    await db.query(
      `delete from private.member_follows f using public.profiles p
        where p.public_id = $2 and f.follower_id = p.user_id and f.followed_id = $1 and f.status = 'accepted'`,
      [caller.userId, profileId],
    );
  }
  return noContentPrivate();
};

async function answerRequest(db: Db, userId: string, profileId: string, accept: boolean): Promise<boolean> {
  if (!isUuid(profileId)) return false;
  const [{ answered }] = await db.query<{ answered: boolean }>(`select private.answer_follow_request($1, $2, $3) as answered`, [
    userId,
    profileId,
    accept,
  ]);
  return answered;
}

/**
 * PUT /api/me/follow-requests/[profileId] — approves. 200 with the two
 * members' follow as the caller sees it (idempotent); 404 without such a
 * request (taken back, or from someone the caller can't see now).
 */
export const approveFollowRequest: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  if (!(await answerRequest(db, caller.userId, profileId, true))) throw new HttpError(404, "Request not found.");
  const [row] = await db.query(
    `select ${myFollowOf("$1", "p.user_id")} as follow_status, ${followsMe("$1", "p.user_id")} as follows_you
       from public.profiles p where p.public_id = $2`,
    [caller.userId, profileId],
  );
  return okPrivate(toMemberFollow(row ?? {}));
};

/** DELETE /api/me/follow-requests/[profileId] — declines, silently. Signed in is enough; 204, idempotent. */
export const declineFollowRequest: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  await answerRequest(db, caller.userId, profileId, false);
  return noContentPrivate();
};

/** DELETE /api/me/follow-requests — declines every request waiting, as declining each does. Signed in is enough; 204, idempotent. */
export const declineAllFollowRequests: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  await db.query(`select private.decline_follow_requests($1)`, [caller.userId]);
  return noContentPrivate();
};

/** GET /api/me/social — the caller's own numbers for Me: each is its list's length. */
export const getMySocialCounts: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  const [row] = await db.query<{ been_to: number; followers: number; following: number; requests: number }>(
    `select (select count(*)::int from private.member_been_to($1)) as been_to,
            ${followerCountOf("$1")} as followers,
            ${listCount(LISTS.following)} as following,
            ${listCount(LISTS.requests)} as requests`,
    [caller.userId],
  );
  return okPrivate({
    beenToCount: row.been_to,
    followerCount: row.followers,
    followingCount: row.following,
    followRequestCount: row.requests,
  } satisfies MemberSocialCounts);
};
