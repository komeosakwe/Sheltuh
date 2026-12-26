import { requireAdmin } from "../auth";
import { redactForLog } from "../email-address";
import { HttpError, okPrivate, tooManyRequests, windowSeconds } from "../http";
import { buildPictureNeededEmail } from "../onboarding-email";
import { encodeLogo, readLogoUpload } from "../organiser-logo";
import { isUuid } from "../pagination";
import { ADMIN_ORGANISER_SELECT, toAdminOrganiser } from "../records";
import type { Handler } from "../route";
import { MANUAL_EMAIL_LIMIT, MANUAL_EMAIL_UNAVAILABLE } from "./admin-email-templates";

/** An admin's logo uploads per window, for every host together (each one is a decode). Bucket `admin_logo_uploads`. */
export const ADMIN_LOGO_UPLOAD_RATE_LIMIT = { hits: 200, window: "24 hours" } as const;

const NOT_FOUND = "Organiser not found.";

/**
 * POST /api/admin/organisers/[organiserId]/logo — the raw image, as the
 * organiser's own PUT takes it (putMyOrganiserLogo). An approved organiser's
 * first logo, added by an admin and logged as the Sheltüh team's edit: a
 * platform-managed organiser has no owner to add one. Never replaces a logo
 * (409 `code: "has_logo"`: remove it first), so a host's own upload is kept.
 * 200 with the admin record; 403; 404 unknown; 409 not approved; 400
 * `fieldErrors.logo`, 413 and 503 as the organiser's own; 429.
 */
export const adminAddOrganiserLogo: Handler<{ organiserId: string }> = async (
  req,
  { organiserId },
  { db, verifyAccessToken },
) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  if (!isUuid(organiserId)) throw new HttpError(404, NOT_FOUND);

  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'admin_logo_uploads', $2, $3::interval) as allowed`,
    [admin.userId, ADMIN_LOGO_UPLOAD_RATE_LIMIT.hits, ADMIN_LOGO_UPLOAD_RATE_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests(
      "You've added a lot of pictures today. Try again tomorrow.",
      windowSeconds(ADMIN_LOGO_UPLOAD_RATE_LIMIT.window),
    );
  }

  const { image, thumb } = await encodeLogo(await readLogoUpload(req));

  const [{ result }] = await db.query<{ result: "added" | "has_logo" | "not_approved" | "not_found" }>(
    `select private.admin_add_organiser_logo($1, $2, $3::bytea, $4::bytea) as result`,
    [organiserId, admin.userId, image, thumb],
  );
  if (result === "not_found") throw new HttpError(404, NOT_FOUND);
  if (result === "not_approved") throw new HttpError(409, "Only an approved organiser can have a picture.");
  if (result === "has_logo") {
    throw new HttpError(409, "They already have a picture. Remove it first to change it.", undefined, {
      code: "has_logo",
    });
  }
  const [row] = await db.query(`${ADMIN_ORGANISER_SELECT} where o.id = $1`, [organiserId]);
  if (!row) throw new HttpError(404, NOT_FOUND);
  return okPrivate(toAdminOrganiser(row));
};

/**
 * POST /api/admin/organisers/[organiserId]/picture-email — emails an approved
 * organiser without a logo, at its contact address, to add one. Sent at once,
 * as the hand-sent admin emails are and within their allowance. 200 {sent:
 * true}; 403; 404 unknown; 409 when there's nobody to ask (platform-managed:
 * an admin adds it) or nothing to ask for; 429; 503 not sent.
 */
export const adminEmailForPicture: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const [row] = isUuid(organiserId)
    ? await deps.db.query(`${ADMIN_ORGANISER_SELECT} where o.id = $1`, [organiserId])
    : [];
  if (!row) throw new HttpError(404, NOT_FOUND);
  const organiser = toAdminOrganiser(row);
  if (organiser.status !== "approved") throw new HttpError(409, "Only an approved organiser can add a picture.");
  if (organiser.logoUrl) throw new HttpError(409, "They already have a picture.");
  if (!organiser.ownerUserId) throw new HttpError(409, "They have no account to add one from. Add it for them here.");

  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [admin.userId, MANUAL_EMAIL_LIMIT.bucket, MANUAL_EMAIL_LIMIT.hits, MANUAL_EMAIL_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests(
      `You’ve sent a lot of emails. You can send ${MANUAL_EMAIL_LIMIT.hits} an hour. Try again later.`,
      windowSeconds(MANUAL_EMAIL_LIMIT.window),
    );
  }

  try {
    await deps.sendEmail(
      buildPictureNeededEmail({
        to: organiser.contactEmail,
        organiserName: organiser.displayName,
        siteUrl: deps.siteUrl(),
      }),
    );
  } catch (err) {
    console.error("Picture email failed:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    throw new HttpError(503, MANUAL_EMAIL_UNAVAILABLE);
  }
  console.info(`Picture email sent to organiser ${organiserId} by admin ${admin.userId}.`);
  return okPrivate({ sent: true });
};
