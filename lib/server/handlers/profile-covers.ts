import { requireCaller, requireVerifiedCaller } from "../auth";
import { HttpError, noContentPrivate, okPrivate, tooManyRequests, windowSeconds } from "../http";
import { encodeMemberCover } from "../member-cover";
import { readCoverUpload } from "../organiser-cover";
import { isUuid } from "../pagination";
import { profileExtrasReady, requireProfileExtras } from "../profile-extras";
import type { Handler } from "../route";
import { avatarResponse, AVATAR_VIEW_RATE_LIMIT, logAdminRead } from "./member-profiles";
import { CALLER_SUSPENDED, NO_PROFILE, ownProfile, profileState, refuseProfileWrite, SUSPENDED } from "./profiles";

/**
 * A member profile's cover photo (docs/architecture.md, "Covers, links and
 * interests"): the profile photo's rules throughout. Stored only as the
 * server re-encoded it (lib/server/member-cover.ts), and seen by exactly
 * whoever may see the profile, re-checked on every fetch.
 */

/** Cover uploads per member per window (each one is a decode). Bucket `profile_cover_uploads`. */
export const MEMBER_COVER_UPLOAD_RATE_LIMIT = { hits: 20, window: "24 hours" } as const;

const COVER_NOT_FOUND = "Cover not found.";

/** `?size=small`: the 780 px copy. */
const wantsSmall = (req: Request) => new URL(req.url).searchParams.get("size") === "small";

interface CoverRow {
  data: Uint8Array;
  version: string;
}

/** SQL: a CoverRow of private.profile_covers `c`, the smaller copy when `smallSql`. */
const coverColumns = (smallSql: string) =>
  `case when ${smallSql} then c.small else c.image end as data,
   floor(extract(epoch from c.updated_at) * 1000)::bigint::text as version`;

/**
 * PUT /api/profiles/me/cover — the raw image (JPEG, PNG or WebP, at most
 * 4 MB, cut off past it: 413), centre-cropped to fill 1560 x 768. Verified
 * email, a profile (404), not suspended (403), 20 a day (429). Replaces any
 * cover there is. Answers with the profile.
 */
export const putMyCover: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  await requireProfileExtras(db);
  const state = await profileState(db, caller.userId);
  if (state.suspended) throw new HttpError(403, SUSPENDED);
  if (!state.has_profile) throw new HttpError(404, NO_PROFILE);
  const { hits, window } = MEMBER_COVER_UPLOAD_RATE_LIMIT;
  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'profile_cover_uploads', $2, $3::interval) as allowed`,
    [caller.userId, hits, window],
  );
  if (!allowed) throw tooManyRequests("You've changed your cover a lot today. Try again tomorrow.", windowSeconds(window));

  const { image, small } = await encodeMemberCover(await readCoverUpload(req));

  // Profile and suspension checked again in the write itself: the upload may have taken a while.
  const written = await db.query(
    `insert into private.profile_covers (user_id, image, small)
     select p.user_id, $2::bytea, $3::bytea from public.profiles p
      where p.user_id = $1 and not ${CALLER_SUSPENDED}
     on conflict (user_id) do update set image = excluded.image, small = excluded.small, updated_at = now()
     returning user_id`,
    [caller.userId, image, small],
  );
  if (written.length === 0) return refuseProfileWrite(db, caller.userId);
  const profile = await ownProfile(db, caller.userId);
  if (!profile) throw new HttpError(404, NO_PROFILE);
  return okPrivate(profile);
};

/** DELETE /api/profiles/me/cover — removes it. Signed in is enough; idempotent (204). */
export const deleteMyCover: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireProfileExtras(db);
  await db.query(`delete from private.profile_covers where user_id = $1`, [caller.userId]);
  return noContentPrivate();
};

/** GET /api/profiles/me/cover[?size=small] — the caller's own, whatever their profile's visibility. */
export const getMyCover: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const small = wantsSmall(req);
  const [row] = (await profileExtrasReady(db))
    ? await db.query<CoverRow>(`select ${coverColumns("$2::boolean")} from private.profile_covers c where c.user_id = $1`, [
        caller.userId,
        small,
      ])
    : [];
  if (!row) throw new HttpError(404, COVER_NOT_FOUND);
  return avatarResponse(req, row.data, row.version, small);
};

/**
 * GET /api/profiles/[profileId]/cover[?size=small] — the profile photo's gate
 * and limit (it shares `avatar_views`): verified members who may see the
 * profile, and admins (moderation, logged). 404 otherwise.
 */
export const getMemberCover: Handler<{ profileId: string }> = async (req, { profileId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  if (!caller.isAdmin && (!caller.emailVerified || !caller.email)) {
    throw new HttpError(403, "Verify your email address first.");
  }
  if (!isUuid(profileId) || !(await profileExtrasReady(db))) throw new HttpError(404, COVER_NOT_FOUND);
  if (!caller.isAdmin) {
    const [{ allowed }] = await db.query<{ allowed: boolean }>(
      `select private.take_rate_limit($1, 'avatar_views', $2, $3::interval) as allowed`,
      [caller.userId, AVATAR_VIEW_RATE_LIMIT.hits, AVATAR_VIEW_RATE_LIMIT.window],
    );
    if (!allowed) throw tooManyRequests("Too many requests. Try again in a few minutes.", windowSeconds(AVATAR_VIEW_RATE_LIMIT.window));
  }
  const small = wantsSmall(req);
  const [row] = await db.query<CoverRow>(
    `select ${coverColumns("$3::boolean")}
       from public.profiles p
       join private.profile_covers c on c.user_id = p.user_id
      where p.public_id = $2
        and ($4 or p.user_id = private.member_profile_visible($1, $2))`,
    [caller.userId, profileId, small, caller.isAdmin],
  );
  if (!row) throw new HttpError(404, COVER_NOT_FOUND);
  if (caller.isAdmin) logAdminRead(caller.userId, `the cover of member profile ${profileId}`);
  return avatarResponse(req, row.data, row.version, small);
};
