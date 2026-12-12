import { requireCaller } from "../auth";
import type { Db } from "../db";
import { HttpError, okPrivate } from "../http";
import type { Handler } from "../route";
import type { AccountDeletionRequest } from "../types";

/**
 * Account deletion requests (docs/architecture.md, "Account deletion
 * requests"; /account/delete). A signed-in person records that they want
 * their whole account deleted; support carries it out by hand
 * (docs/supabase-setup.md, "Account deletion requests"). Nothing is deleted
 * here. Any signed-in account may ask, verified email or not: it's their
 * own account, and the request only ever names the token's user id. There's
 * no way to read or make anyone else's request.
 */

const toBody = (requestedAt: Date | string | null): AccountDeletionRequest =>
  requestedAt ? { requested: true, requestedAt: new Date(requestedAt).toISOString() } : { requested: false };

async function openRequest(db: Db, userId: string): Promise<Date | string | null> {
  const [row] = await db.query<{ requested_at: Date | string }>(
    `select requested_at from private.account_deletion_requests where user_id = $1 and status = 'open'`,
    [userId],
  );
  return row?.requested_at ?? null;
}

/**
 * GET /api/me/account-deletion — the caller's open request, if any
 * (`{requested: false}` when there's none, or support has closed it),
 * `private, no-store`. 401 signed out.
 */
export const getMyAccountDeletion: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  return okPrivate(toBody(await openRequest(db, caller.userId)));
};

/**
 * POST /api/me/account-deletion — asks for the caller's account to be
 * deleted, through private.request_account_deletion: one open request per
 * account, so asking again answers the same request (200 either way, with
 * when it was first made). No body. 401 signed out, or the account was
 * deleted mid-call.
 */
export const requestMyAccountDeletion: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const [row] = await db.query<{ result: string; requested_at: Date | string | null }>(
    `select result, requested_at from private.request_account_deletion($1)`,
    [caller.userId],
  );
  return okPrivate(requestOutcome(row));
};

/**
 * private.request_account_deletion's answer as the response. Only an 'exists' whose request was closed (cancelled
 * or carried out) between its insert attempt and its read comes back without a time: then no request is open, and
 * the answer says so (`requested: false`) rather than make one up. 401 when the account was deleted mid-call.
 */
export function requestOutcome(row: { result: string; requested_at: Date | string | null }): AccountDeletionRequest {
  if (row.result === "user_unavailable") throw new HttpError(401, "Sign in required.");
  return toBody(row.requested_at);
}

/**
 * POST /api/me/account-deletion/cancel — "Cancel my request": the caller's
 * open request becomes withdrawn (private.withdraw_account_deletion), before
 * support has acted on it. Idempotent: with none open it's the same answer,
 * `{requested: false}`. No body; only the token's user id is used. 401 signed
 * out.
 */
export const cancelMyAccountDeletion: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await db.query(`select private.withdraw_account_deletion($1)`, [caller.userId]);
  return okPrivate(toBody(null));
};
