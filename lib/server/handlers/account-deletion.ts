import { DELETE_ACCOUNT_CONFIRM, RECENT_SIGN_IN_MINUTES } from "@/lib/account-deletion";
import { requireCaller, type Caller } from "../auth";
import { PG_FOREIGN_KEY_VIOLATION, pgErrorCode } from "../db";
import { HttpError, noContentPrivate, okPrivate, readJson, retryAfterHeader, tooManyRequests, windowSeconds, type RateWindow } from "../http";
import type { Handler } from "../route";
import { MAX_FUTURE_SKEW_SECONDS } from "../token-claims";
import type { AccountDeletionState } from "../types";

/**
 * A member deleting their own account (docs/architecture.md, "Account
 * deletion"): the preview (GET /api/me/account-deletion) and the deletion
 * itself (DELETE /api/me), which is one call of private.delete_account. Both
 * are about the token's account only: nothing in the request picks whose.
 * Never logs the email, the token or the body.
 */

/**
 * DELETE /api/me per account, taken after the body and recency checks and
 * before the deletion: far above a real attempt (a refusal or two, then the
 * deletion), and a bound on a script hammering the account's locks.
 */
export const ACCOUNT_DELETION_RATE_LIMIT = { bucket: "account_deletions", hits: 10, window: "1 hour" } as const satisfies {
  bucket: string;
  hits: number;
  window: RateWindow;
};

/**
 * Lock trouble that a retry fixes, raised by the deletion's statement and
 * rolled back whole: a deadlock (40P01), a serialization failure (40001) and
 * the function's own 5-second lock_timeout (55P03).
 */
const TRY_AGAIN_CODES = new Set(["40P01", "40001", "55P03"]);

/** The Retry-After of a 503 `try_again`: long enough for the lock holder to finish. */
export const TRY_AGAIN_SECONDS = 5;

const CONFIRM_REQUIRED = `Type ${DELETE_ACCOUNT_CONFIRM} to confirm.`;
const RECENT_SIGN_IN_REQUIRED = "To delete your account, sign in again on this device first.";
const HOST_ACCOUNT = "Accounts that host events are deleted by our support team. Ask us to delete it.";
const ADMIN_ACCOUNT = "Admin accounts can't be deleted here.";
const TRY_AGAIN = "We couldn't delete your account just now. Nothing was changed. Try again in a moment.";

/** Whether this session signed in within RECENT_SIGN_IN_MINUTES (and not implausibly far in the future). */
export function isRecentSignIn(caller: Pick<Caller, "authenticatedAt">, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  const at = caller.authenticatedAt;
  if (at === undefined || !Number.isFinite(at)) return false;
  return at <= nowSeconds + MAX_FUTURE_SKEW_SECONDS && nowSeconds - at <= RECENT_SIGN_IN_MINUTES * 60;
}

/** A 503 `try_again` for lock trouble a retry fixes (TRY_AGAIN_CODES); any other error as it is. */
function retryable(err: unknown): unknown {
  const code = pgErrorCode(err);
  if (code === undefined || !TRY_AGAIN_CODES.has(code)) return err;
  return new HttpError(503, TRY_AGAIN, undefined, { code: "try_again" }, retryAfterHeader(TRY_AGAIN_SECONDS));
}

/**
 * GET /api/me/account-deletion — signed in (no verified email needed: what
 * deleting your own account does is never gated on verification). 200
 * AccountDeletionState, `private, no-store`; 401 signed out.
 *
 * One statement. `mode`: `admin` for an admin (the token's app_metadata, the
 * rule private.delete_account applies), else `host` when the account's
 * organiser has a Stripe account or any event (drafts included: the
 * function's rule), else `delete`. `upcoming`: distinct events that haven't
 * ended (in progress included, whatever their status: the tickets still
 * work) the caller holds a ticket for, by private.member_held_tickets, split
 * into bought (by the verified email only; an unverified one counts none)
 * and received (accepted transfers). `withdrawsBuyerDetails`: the email is
 * verified (Supabase Auth's email_confirmed_at, the same column
 * private.delete_account reads), so the deletion withdraws it from orders.
 */
export const getAccountDeletion: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const email = caller.emailVerified && caller.email ? caller.email : null;
  const [row] = await db.query<{ bought: number; received: number; host_name: string | null; is_host: boolean }>(
    `with held as (
       select h.event_id, h.transfer_id is not null as received
         from private.member_held_tickets($1, $2) h
         join public.events e on e.id = h.event_id
        where e.ends_at > now()
     )
     select (select count(distinct event_id)::int from held where not received) as bought,
            (select count(distinct event_id)::int from held where received) as received,
            o.display_name as host_name,
            coalesce(o.stripe_account_id is not null
                     or exists (select 1 from public.events e where e.organiser_id = o.id), false) as is_host
       from (select 1) one
       left join public.organisers o on o.owner_user_id = $1`,
    [caller.userId, email],
  );
  const mode = caller.isAdmin ? "admin" : row.is_host ? "host" : "delete";
  const state: AccountDeletionState = {
    mode,
    recentSignIn: isRecentSignIn(caller),
    withdrawsBuyerDetails: email !== null,
    upcoming: { bought: row.bought, received: row.received },
    // No deletion requests yet: support takes them by email (the request queue is a later step).
    ...(mode === "host" && row.host_name !== null ? { host: { name: row.host_name, requestedAt: null } } : {}),
  };
  return okPrivate(state);
};

/**
 * DELETE /api/me {"confirm": "DELETE"} — signed in (not verified-only:
 * deleting your own account is never gated on verification). Deletes the
 * caller's account at once (private.delete_account, one statement and so one
 * transaction). 204, `private, no-store`: deleted, or already gone (a
 * concurrent deletion). 400 `confirm_required` (fieldErrors.confirm); 401;
 * 403 `recent_sign_in_required` (no sign-in on this session within
 * RECENT_SIGN_IN_MINUTES); 409 `host_account` / `admin_account` (nothing
 * changed); 429 past ACCOUNT_DELETION_RATE_LIMIT; 503 `try_again` with
 * Retry-After on a deadlock, serialization failure or lock timeout (nothing
 * changed). In that order: the body, then recency, then the allowance.
 */
export const deleteMe: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const body = await readJson(req);
  if (body.confirm !== DELETE_ACCOUNT_CONFIRM) {
    throw new HttpError(400, CONFIRM_REQUIRED, { confirm: CONFIRM_REQUIRED }, { code: "confirm_required" });
  }
  if (!isRecentSignIn(caller)) {
    throw new HttpError(403, RECENT_SIGN_IN_REQUIRED, undefined, { code: "recent_sign_in_required" });
  }

  const limit = ACCOUNT_DELETION_RATE_LIMIT;
  let allowed: boolean;
  try {
    [{ allowed }] = await db.query<{ allowed: boolean }>(`select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`, [
      caller.userId,
      limit.bucket,
      limit.hits,
      limit.window,
    ]);
  } catch (err) {
    // The allowance's row references the account: a deletion that committed meanwhile makes it fail, and the
    // account is gone (only here: the same code from the deletion itself means it was rolled back).
    if (pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION) return noContentPrivate();
    throw retryable(err);
  }
  if (!allowed) throw tooManyRequests("Too many attempts to delete this account. Try again later.", windowSeconds(limit.window));

  let result: string;
  try {
    [{ result }] = await db.query<{ result: string }>(`select result from private.delete_account($1)`, [caller.userId]);
  } catch (err) {
    throw retryable(err);
  }

  switch (result) {
    case "deleted":
    case "gone":
      return noContentPrivate();
    case "host":
      throw new HttpError(409, HOST_ACCOUNT, undefined, { code: "host_account" });
    case "admin":
      throw new HttpError(409, ADMIN_ACCOUNT, undefined, { code: "admin_account" });
    default:
      throw new Error(`Unexpected delete_account result: ${result}`);
  }
};
