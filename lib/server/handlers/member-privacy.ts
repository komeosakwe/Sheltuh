import { requireCaller } from "../auth";
import { PG_FOREIGN_KEY_VIOLATION, pgErrorCode } from "../db";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { requireMemberSocial } from "../member-social";
import type { Handler } from "../route";
import type { MemberPrivacy } from "../types";
import { fail } from "../validation";

/**
 * The account-wide switches of the app's Privacy screen (docs/architecture.md,
 * "Member privacy"). Signed in is enough, with or without a profile, and
 * suspended or not: hiding yourself is never gated.
 */

/** Requests that turn something on, per member per window. One that only turns things off is never refused. */
export const PRIVACY_RATE_LIMIT = { hits: 60, window: "1 hour" } as const;

const FIELDS = ["showAsGoing", "showBeenTo", "openFollows"] as const;

interface PrivacyRow {
  show_as_going: boolean;
  show_been_to: boolean;
  open_follows: boolean;
}

/** No row: nothing changed yet, so the table's defaults (20261223000000_member_social.sql). */
const DEFAULTS: PrivacyRow = { show_as_going: true, show_been_to: false, open_follows: true };

const toPrivacy = (row: PrivacyRow): MemberPrivacy => ({
  showAsGoing: row.show_as_going,
  showBeenTo: row.show_been_to,
  openFollows: row.open_follows,
});

/** GET /api/me/privacy */
export const getMyPrivacy: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireMemberSocial(db);
  const [row] = await db.query<PrivacyRow>(
    `select show_as_going, show_been_to, open_follows from private.member_privacy where user_id = $1`,
    [caller.userId],
  );
  return okPrivate(toPrivacy(row ?? DEFAULTS));
};

/**
 * PUT /api/me/privacy {showAsGoing?, showBeenTo?, openFollows?} — changes the
 * switches sent (at least one; true or false only, 400 otherwise) and leaves
 * the others, so two devices don't undo each other. Answers with all three.
 */
export const putMyPrivacy: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  for (const field of FIELDS) {
    if (body[field] !== undefined && typeof body[field] !== "boolean") errors[field] = "Must be true or false.";
  }
  if (FIELDS.every((field) => body[field] === undefined)) errors.showAsGoing = "Choose a setting to change.";
  if (Object.keys(errors).length > 0) fail(errors);
  await requireMemberSocial(db);

  if (FIELDS.some((field) => body[field] === true)) {
    const [{ allowed }] = await db.query<{ allowed: boolean }>(
      `select private.take_rate_limit($1, 'member_privacy', $2, $3::interval) as allowed`,
      [caller.userId, PRIVACY_RATE_LIMIT.hits, PRIVACY_RATE_LIMIT.window],
    );
    if (!allowed) throw tooManyRequests("You've changed this a lot. Try again later.", windowSeconds(PRIVACY_RATE_LIMIT.window));
  }

  let row: PrivacyRow;
  try {
    [row] = await db.query<PrivacyRow>(
      `select * from private.set_member_privacy($1, $2::boolean, $3::boolean, $4::boolean)`,
      [caller.userId, ...FIELDS.map((field) => body[field] ?? null)],
    );
  } catch (err) {
    // The account was deleted mid-call.
    if (pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION) throw new HttpError(401, "Sign in again.");
    throw err;
  }
  return okPrivate(toPrivacy(row));
};
