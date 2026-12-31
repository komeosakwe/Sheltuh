import { DELETE_ACCOUNT_CONFIRM, RECENT_SIGN_IN_MINUTES, SUPPORT_CLOSES_ACCOUNT } from "@/lib/account-deletion";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { accountDeletionEnabled } from "../account-deletion-flag";
import { APPLE_AUTHORIZATION_CODE_PATTERN, isAppleConfigProblem, type AppleSignIn } from "../apple-sign-in";
import { AuthUnavailableError, requireCaller, type Caller } from "../auth";
import { PG_FOREIGN_KEY_VIOLATION, PG_RESTRICT_VIOLATION, pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import { sendAccountDeletedEmailSoon, sendReviewEmailsSoon } from "../email-outbox";
import { HttpError, noContentPrivate, okPrivate, readJson, retryAfterHeader, tooManyRequests, windowSeconds, type RateWindow } from "../http";
import type { Handler } from "../route";
import { tablesReady } from "../schema-ready";
import { MAX_FUTURE_SKEW_SECONDS } from "../token-claims";
import type { AccountDeletionRequestState, AccountDeletionState } from "../types";

/**
 * A member deleting their own account (docs/architecture.md, "Account
 * deletion"): the preview (GET /api/me/account-deletion), the deletion
 * itself (DELETE /api/me), which is one call of private.delete_account, and
 * a host's request for support to do it (POST /api/me/account-deletion, and
 * its cancel). All are about the token's account only: nothing in the
 * request picks whose. Never logs the email, the token or the body.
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
const INVALID_APPLE_CODE = "That Sign in with Apple confirmation isn't valid. Try again.";
const RECENT_SIGN_IN_REQUIRED = "To delete your account, sign in again on this device first.";
const HOST_ACCOUNT = "This account hosts events, so it can't be deleted here. Request deletion and our support team will reply.";
const ADMIN_ACCOUNT = "Admin accounts can't be deleted here.";
const TRY_AGAIN = "We couldn't delete your account just now. Nothing was changed. Try again in a moment.";
const DELETE_INSTEAD = "Your account doesn't host events, so you can delete it yourself.";
const REQUEST_TRY_AGAIN = "We couldn't send your request just now. Try again in a moment.";
const CANCEL_TRY_AGAIN = "We couldn't cancel your request just now. Try again in a moment.";

/**
 * New host deletion requests (POST /api/me/account-deletion) per account,
 * taken inside private.request_account_deletion only when it makes a new
 * request (asking again for an open one never uses it). Each new request
 * emails every admin, so this bounds a request-and-cancel loop; a real host
 * asks once, maybe twice. A day at most: private.purge_social_data deletes
 * rate-limit rows a day after their window started.
 */
export const ACCOUNT_DELETION_REQUEST_RATE_LIMIT = { bucket: "account_deletion_requests", hits: 5, window: "1 day" } as const satisfies {
  bucket: string;
  hits: number;
  window: RateWindow;
};

/**
 * Whether the three migrations are applied: 20270101000000_account_deletion.sql,
 * 20270101000100_account_deletion_email.sql and 20270101000300_account_deletion_requests.sql.
 */
const accountDeletionReady = tablesReady(
  "private.account_deletions",
  "private.email_outbox_account_deleted_idx",
  "private.account_deletion_requests",
);

/**
 * 503 `account_deletion_unavailable` while ACCOUNT_DELETION is off
 * (../account-deletion-flag.ts) and until both migrations are applied:
 * nothing is read or changed, and the person is sent to support, who delete
 * accounts by hand meanwhile. Checked after the sign-in on every route here.
 */
async function requireAccountDeletion(db: Db): Promise<void> {
  if (accountDeletionEnabled() && (await accountDeletionReady(db))) return;
  throw new HttpError(503, `You can't delete your account here yet. Email ${SUPPORT_EMAIL} to have it deleted.`, undefined, {
    code: "account_deletion_unavailable",
  });
}

/** Whether this session signed in within RECENT_SIGN_IN_MINUTES (and not implausibly far in the future). */
export function isRecentSignIn(caller: Pick<Caller, "authenticatedAt">, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  const at = caller.authenticatedAt;
  if (at === undefined || !Number.isFinite(at)) return false;
  return at <= nowSeconds + MAX_FUTURE_SKEW_SECONDS && nowSeconds - at <= RECENT_SIGN_IN_MINUTES * 60;
}

/** A 503 `try_again` (saying `message`) for lock trouble a retry fixes (TRY_AGAIN_CODES); any other error as it is. */
function retryable(err: unknown, message: string = TRY_AGAIN): unknown {
  const code = pgErrorCode(err);
  if (code === undefined || !TRY_AGAIN_CODES.has(code)) return err;
  return new HttpError(503, message, undefined, { code: "try_again" }, retryAfterHeader(TRY_AGAIN_SECONDS));
}

/**
 * The deletion found no account (`gone`), or the allowance's row could no
 * longer reference it: 204 only once Supabase Auth itself refuses the token,
 * so "deleted" is never answered on our word alone. A token Auth still
 * accepts, or one it couldn't check, is an error (500): the page says
 * nothing was confirmed, and the person tries again or writes to support.
 */
async function goneForSure(req: Request, deps: Pick<Deps, "checkAccessToken">): Promise<Response> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  let caller: Caller | null;
  try {
    caller = token ? await deps.checkAccessToken(token) : null;
  } catch (err) {
    if (!(err instanceof AuthUnavailableError)) throw err;
    throw new Error("Account deletion: the account's row is gone, and its token couldn't be checked.");
  }
  if (caller) throw new Error("Account deletion: the account's row is gone, but its token is still accepted.");
  return noContentPrivate();
}

/** A timestamp from the database as ISO 8601 (postgres.js gives a Date, PGlite a Date or a string). */
const isoOf = (value: Date | string): string => new Date(value).toISOString();

/**
 * GET /api/me/account-deletion — signed in (no verified email needed: what
 * deleting your own account does is never gated on verification). 200
 * AccountDeletionState, `private, no-store`; 401 signed out; 503
 * `account_deletion_unavailable` while switched off or before the migrations (as every route here).
 *
 * One statement. `mode`: `admin` for an admin (the token's app_metadata, the
 * rule private.delete_account applies; with or without two-step sign-in), else `host` when support has to
 * delete it (private.account_needs_support, the deletion's own rule: a
 * Stripe account, any event, drafts included, or a row that must be kept),
 * else `support` when our support team closes it for another reason
 * (private.account_closed_by_support; the answer never says which), else
 * `delete`. `upcoming`: distinct events that haven't
 * ended (in progress included, whatever their status: the tickets still
 * work) the caller holds a ticket for, by private.member_held_tickets, split
 * into bought (by the verified email only; an unverified one counts none)
 * and received (accepted transfers). `withdrawsBuyerDetails`: the email is
 * verified (Supabase Auth's email_confirmed_at, the same column
 * private.delete_account reads), so the deletion withdraws it from orders.
 * `host` (host mode only): the organiser's name and the account's open
 * deletion request's time, if any (account_deletion_requests_open_key).
 * `requestedAt`: that same time (or null) whatever the mode, so an account
 * whose host page support has already closed (now `delete`) still sees its
 * request and can cancel it.
 */
export const getAccountDeletion: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireAccountDeletion(db);
  const email = caller.emailVerified && caller.email ? caller.email : null;
  const [row] = await db.query<{
    bought: number;
    received: number;
    host_name: string | null;
    is_host: boolean;
    by_support: boolean;
    requested_at: Date | string | null;
  }>(
    `with held as (
       select h.event_id, h.transfer_id is not null as received
         from private.member_held_tickets($1, $2) h
         join public.events e on e.id = h.event_id
        where e.ends_at > now()
     )
     select (select count(distinct event_id)::int from held where not received) as bought,
            (select count(distinct event_id)::int from held where received) as received,
            o.display_name as host_name,
            private.account_needs_support($1) as is_host,
            private.account_closed_by_support($1) as by_support,
            (select r.requested_at from private.account_deletion_requests r
              where r.user_id = $1 and r.status = 'open') as requested_at
       from (select 1) one
       left join public.organisers o on o.owner_user_id = $1`,
    [caller.userId, email],
  );
  // `mfaRequired`: an admin on a session that hasn't passed two-step sign-in (ADMIN_REQUIRE_MFA) is still an admin to
  // private.delete_account, which reads the role itself, so the page says so too.
  const mode = caller.isAdmin || caller.mfaRequired ? "admin" : row.is_host ? "host" : row.by_support ? "support" : "delete";
  const requestedAt = row.requested_at === null ? null : isoOf(row.requested_at);
  const state: AccountDeletionState = {
    mode,
    recentSignIn: isRecentSignIn(caller),
    withdrawsBuyerDetails: email !== null,
    upcoming: { bought: row.bought, received: row.received },
    ...(mode === "host" && row.host_name !== null ? { host: { name: row.host_name, requestedAt } } : {}),
    requestedAt,
  };
  return okPrivate(state);
};

/**
 * The body's optional `appleAuthorizationCode`: undefined when absent, the
 * code when it's a string of APPLE_AUTHORIZATION_CODE_PATTERN, else a 400
 * `invalid_apple_authorization_code` (null too: only a missing field means none).
 */
function appleAuthorizationCodeOf(body: Record<string, unknown>): string | undefined {
  const code = body.appleAuthorizationCode;
  if (code === undefined) return undefined;
  if (typeof code === "string" && APPLE_AUTHORIZATION_CODE_PATTERN.test(code)) return code;
  throw new HttpError(400, INVALID_APPLE_CODE, { appleAuthorizationCode: INVALID_APPLE_CODE }, { code: "invalid_apple_authorization_code" });
}

/**
 * The account's Apple subjects (Supabase Auth's identities with provider
 * 'apple': provider_id is Apple's `sub`), read before the deletion, whose
 * cascade removes them. Indexed by Supabase's identities_user_id_idx.
 * Undefined when the read fails (logged, its error code only): it never
 * stands in the way of the deletion, which then just isn't followed by a
 * revocation.
 */
async function appleSubjectsOf(db: Db, userId: string): Promise<string[] | undefined> {
  try {
    const rows = await db.query<{ provider_id: string }>(
      `select provider_id from auth.identities where user_id = $1 and provider = 'apple' and provider_id is not null`,
      [userId],
    );
    return rows.map((r) => r.provider_id);
  } catch (err) {
    console.error(`Account deletion: couldn't read the account's Apple sign-in (${pgErrorCode(err) ?? "unknown error"}); it won't be revoked.`);
    return undefined;
  }
}

/**
 * After a deletion, best effort and after the response (Deps.defer): revoke
 * Sheltüh's Sign in with Apple authorisation with the code the app sent
 * (lib/server/apple-sign-in.ts). Logs one short outcome, never the code, a
 * token or who it was.
 */
function revokeAppleAfterDeletion(
  defer: Deps["defer"],
  apple: AppleSignIn | undefined,
  code: string,
  appleSubjects: readonly string[] | undefined,
): void {
  if (!apple) {
    console.warn("Account deletion: an Apple sign-in code was sent, but Sign in with Apple revocation isn't configured (APPLE_SIGN_IN_APP_*); not revoked.");
    return;
  }
  if (appleSubjects === undefined) return; // Couldn't be read: logged by appleSubjectsOf.
  if (appleSubjects.length === 0) {
    // The account has no Apple sign-in (e.g. an email account): nothing of ours to revoke, and Apple isn't asked.
    console.info("Account deletion: an Apple sign-in code was sent for an account without Apple sign-in; ignored.");
    return;
  }
  defer(async () => {
    const outcome = await apple.revokeAuthorization(code, appleSubjects);
    if (outcome === "revoked") console.info("Account deletion: Sign in with Apple revoked.");
    else if (isAppleConfigProblem(outcome)) {
      console.error(`Account deletion: Sign in with Apple not revoked (${outcome}): check APPLE_SIGN_IN_APP_CLIENT_ID / _SECRET.`);
    } else console.warn(`Account deletion: Sign in with Apple not revoked (${outcome}).`);
  });
}

/**
 * DELETE /api/me {"confirm": "DELETE", "appleAuthorizationCode"?: "…"} — signed in (not verified-only:
 * deleting your own account is never gated on verification). Deletes the
 * caller's account at once (private.delete_account, one statement and so one
 * transaction). 204, `private, no-store`: deleted, or already gone (a
 * concurrent deletion; only once Supabase Auth refuses the token too,
 * goneForSure). A deletion queues a short note to the confirmed address
 * (the outbox's `account_deleted` job, sent straight after the response).
 * 400 `confirm_required` (fieldErrors.confirm); 401;
 * 403 `recent_sign_in_required` (no sign-in on this session within
 * RECENT_SIGN_IN_MINUTES); 409 `host_account` / `admin_account` /
 * `needs_support` (nothing changed; `needs_support` never says why); 429 past
 * ACCOUNT_DELETION_RATE_LIMIT; 503 `try_again` with
 * Retry-After on a deadlock, serialization failure or lock timeout (nothing
 * changed). In that order: the body, then recency, then the allowance.
 *
 * `appleAuthorizationCode` (optional; the app's iOS delete screen sends a
 * fresh one from Apple's sheet): 400 `invalid_apple_authorization_code`
 * (fieldErrors.appleAuthorizationCode) when it's there but not a string of
 * APPLE_AUTHORIZATION_CODE_PATTERN, checked with the body. Otherwise it never
 * changes the answer: when this call deletes the account (`deleted`, not
 * `gone`, a refusal or an error), and the account had an Apple sign-in and
 * Deps.appleSignIn is configured, Sheltüh's Apple authorisation is revoked
 * after the response, best effort.
 *
 * Why delete first and revoke after, not the other way round:
 *   - a refused or failed deletion (403, 409, 429, 503) must leave the
 *     account as it was, Apple sign-in included: revoking first would cut
 *     off an account that still exists;
 *   - the deletion never waits on, or fails because of, Apple (an outage, a
 *     timeout, an expired client secret): 204 either way;
 *   - Apple is called at most once per deleted account, however often the
 *     endpoint is called;
 *   - the code is good for 5 minutes and the deletion takes seconds at most
 *     (its 5-second lock timeout), so it's still fresh.
 * The cost: a revocation that fails can't be retried (the code is single
 * use, and the account is gone); it's logged, and the person can remove
 * Sheltüh under Apple ID, Sign in with Apple. The Apple subjects are read
 * before the deletion, whose cascade removes them.
 */
export const deleteMe: Handler = async (req, _params, deps) => {
  const { db, verifyAccessToken, appleSignIn, defer } = deps;
  const caller = await requireCaller(req, verifyAccessToken);
  await requireAccountDeletion(db);
  const body = await readJson(req);
  if (body.confirm !== DELETE_ACCOUNT_CONFIRM) {
    throw new HttpError(400, CONFIRM_REQUIRED, { confirm: CONFIRM_REQUIRED }, { code: "confirm_required" });
  }
  const appleCode = appleAuthorizationCodeOf(body);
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
    // The allowance's row references the account: a deletion that committed meanwhile makes it fail (only here: the
    // same code from the deletion itself means it was rolled back).
    if (pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION) return goneForSure(req, deps);
    throw retryable(err);
  }
  if (!allowed) throw tooManyRequests("Too many attempts to delete this account. Try again later.", windowSeconds(limit.window));

  const apple = appleCode === undefined ? undefined : appleSignIn();
  const appleSubjects = apple ? await appleSubjectsOf(db, caller.userId) : undefined;

  let result: string;
  try {
    [{ result }] = await db.query<{ result: string }>(`select result from private.delete_account($1)`, [caller.userId]);
  } catch (err) {
    // A row that must be kept, found only as the statement committed (a deferred foreign key): rolled back whole, as the
    // function's own `host`.
    const code = pgErrorCode(err);
    if (code === PG_FOREIGN_KEY_VIOLATION || code === PG_RESTRICT_VIOLATION) {
      throw new HttpError(409, HOST_ACCOUNT, undefined, { code: "host_account" });
    }
    throw retryable(err);
  }

  switch (result) {
    case "deleted":
      // The note that confirms it was queued with the deletion; whatever this doesn't send, the cron route does.
      sendAccountDeletedEmailSoon(deps);
      if (appleCode !== undefined) revokeAppleAfterDeletion(defer, apple, appleCode, appleSubjects);
      return noContentPrivate();
    case "gone":
      // Deleted by another call meanwhile: that call owns any revocation.
      return goneForSure(req, deps);
    case "support":
      throw new HttpError(409, SUPPORT_CLOSES_ACCOUNT, undefined, { code: "needs_support" });
    case "host":
      throw new HttpError(409, HOST_ACCOUNT, undefined, { code: "host_account" });
    case "admin":
      throw new HttpError(409, ADMIN_ACCOUNT, undefined, { code: "admin_account" });
    default:
      throw new Error(`Unexpected delete_account result: ${result}`);
  }
};

/**
 * POST /api/me/account-deletion — a host asks for their account to be
 * deleted (docs/architecture.md, "Account deletion", "Host requests"):
 * support replies within lib/account-deletion.ts HOST_REPLY_DAYS about
 * closing the host page and the account. Signed in; no body, and no
 * recent sign-in needed (nothing is deleted here, it can be cancelled, and
 * support checks before closing). One call of private.request_account_deletion,
 * so one transaction. 200 AccountDeletionRequestState, `private, no-store`:
 * the open request's time, a new one or the one already open (idempotent;
 * only a new one emails the admins, after the response, through the outbox).
 * 401 signed out, or the account was deleted mid-call; 409 `delete_instead`
 * for an account that isn't a host (DELETE /api/me deletes it straight away)
 * and `admin_account` for an admin; 429 past
 * ACCOUNT_DELETION_REQUEST_RATE_LIMIT new requests; 503 `try_again` with
 * Retry-After on lock trouble (nothing changed).
 */
export const requestAccountDeletion: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  await requireAccountDeletion(deps.db);
  const limit = ACCOUNT_DELETION_REQUEST_RATE_LIMIT;
  let row: { result: string; requested_at: Date | string | null };
  try {
    [row] = await deps.db.query<{ result: string; requested_at: Date | string | null }>(
      `select result, requested_at from private.request_account_deletion($1, $2, $3::interval)`,
      [caller.userId, limit.hits, limit.window],
    );
  } catch (err) {
    throw retryable(err, REQUEST_TRY_AGAIN);
  }
  switch (row.result) {
    case "requested":
      sendReviewEmailsSoon(deps, "account_deletion_request");
      return okPrivate({ requestedAt: isoOf(row.requested_at as Date | string) } satisfies AccountDeletionRequestState);
    case "exists":
      return okPrivate({ requestedAt: isoOf(row.requested_at as Date | string) } satisfies AccountDeletionRequestState);
    case "not_host":
      throw new HttpError(409, DELETE_INSTEAD, undefined, { code: "delete_instead" });
    case "admin":
      throw new HttpError(409, ADMIN_ACCOUNT, undefined, { code: "admin_account" });
    case "rate_limited":
      throw tooManyRequests("Too many deletion requests from this account. Try again later.", windowSeconds(limit.window));
    case "user_unavailable":
      throw new HttpError(401, "Sign in required.");
    default:
      throw new Error(`Unexpected request_account_deletion result: ${row.result}`);
  }
};

/**
 * POST /api/me/account-deletion/cancel — the caller cancels their open
 * deletion request (private.withdraw_account_deletion), before support has
 * carried it out. Signed in; no body. Idempotent: with none open the answer
 * is the same. 200 `{requestedAt: null}`, `private, no-store`; 401 signed
 * out; 503 `try_again` with Retry-After on lock trouble (the function's
 * 5-second lock_timeout: support's complete_account_deletion holding the
 * request; nothing changed).
 */
export const cancelAccountDeletion: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  await requireAccountDeletion(db);
  try {
    await db.query(`select private.withdraw_account_deletion($1)`, [caller.userId]);
  } catch (err) {
    throw retryable(err, CANCEL_TRY_AGAIN);
  }
  return okPrivate({ requestedAt: null } satisfies AccountDeletionRequestState);
};
