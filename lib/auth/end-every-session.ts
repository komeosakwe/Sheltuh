import {
  isAuthApiError,
  isAuthRefreshDiscardedError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
  type AuthError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { SIGN_OUT_EVERYWHERE_TIMEOUT_MS, SignOutEverywhereError } from "./sign-out-errors";

/*
 * Signing out every session of an account (lib/auth/AuthContext.tsx's Sign out
 * and the end of a password reset). It needs Supabase's error checks, so it's
 * loaded with the SDK, only when it's used.
 */

/**
 * Reading or refreshing this browser's session failed: for a while (offline,
 * or another tab refreshing it at the same moment), so try again later; or
 * for good (Supabase Auth answered that the refresh token is gone), so this
 * browser's session is dead.
 */
function sessionReadFailure(error: AuthError): "retry" | "dead" {
  return isAuthRetryableFetchError(error) || isAuthRefreshDiscardedError(error) ? "retry" : "dead";
}

/**
 * sessionReadFailure, for the forced refresh after a `bad_jwt`: a 429 (rate
 * limited) is for a while too. auth-js keeps the stored session after a
 * refused refresh while its access token hasn't expired (the `bad_jwt` case:
 * this device's clock is behind), so there's still a session to try again
 * from. (getSession's own refresh only fails once the access token has
 * expired, and then auth-js has removed the session: "dead" is right there.)
 */
function refreshFailure(error: AuthError): "retry" | "dead" {
  return isAuthApiError(error) && error.status === 429 ? "retry" : sessionReadFailure(error);
}

/**
 * What signing out everywhere came to, and for whom (`owner`: the account
 * expected, which the session it started from must be):
 * - `"ended"`: Supabase Auth ended every session of `owner`;
 * - `"dead"`: this browser's session of `owner` had already ended (or there
 *   was none), so nothing was asked of Supabase Auth that took effect;
 * - `"switched"`: this browser's session is another account's than the one
 *   expected (signed in meanwhile, in another tab), so nothing was sent with
 *   it (or nothing more, after a `bad_jwt`).
 */
export interface EverySessionOutcome {
  result: "ended" | "dead" | "switched";
  owner: string;
}

/**
 * Ends every session of the account signed in here, on Supabase Auth, while
 * keeping this browser's: Supabase's `signOut({ scope: "global" })` removes
 * this browser's session even when the request fails (auth-js 2.117), which
 * would leave the person signed out here but still signed in everywhere else,
 * with no session left to try again from. So the request is made directly
 * (`auth.admin.signOut`, the call auth-js's own sign-out makes with the
 * session's access token: no service key) and this browser's session is only
 * ended afterwards, by the caller.
 *
 * Only Supabase Auth's "done" counts: no error, or `user_not_found` (the
 * account itself is gone). Keyed on the error's code, not its status
 * (auth-js's own sign-out treats any 401/403/404 as done, which would report
 * success with nothing revoked):
 * - `bad_jwt` (e.g. this device's clock is behind, so it sent a token the
 *   server thinks has expired): refreshed and tried once more;
 * - `session_not_found` (which auth-js hands over as AuthSessionMissingError),
 *   a refresh token that's gone, or no session here at all: "dead", this
 *   browser's session can't ask for anything;
 * - anything else, a thrown request, or a session read that failed for a
 *   while: SignOutEverywhereError.
 *
 * Bound to one account, `expected` (callers with none send nothing): the
 * session read first must be its, its token is the one sent, and the
 * refreshed session after a `bad_jwt` must be the same account's; otherwise
 * "switched", and nothing (more) is sent, so another account signed in here
 * meanwhile is never signed out. Once `attempt.expired` (the time limit
 * passed, the caller told it failed), nothing more is sent or refreshed; a
 * request already sent may still have been done.
 */
async function endEverySession(
  client: SupabaseClient,
  expected: string,
  attempt: { expired: boolean },
): Promise<EverySessionOutcome> {
  // A token that's valid now: getSession refreshes an expired one.
  const { data, error } = await client.auth.getSession();
  if (error) {
    if (sessionReadFailure(error) === "retry") throw new SignOutEverywhereError(error);
    return { result: "dead", owner: expected };
  }
  if (!data.session) return { result: "dead", owner: expected };
  const owner = expected;
  if (data.session.user.id !== owner) return { result: "switched", owner };
  let token = data.session.access_token;
  for (let refreshed = false; ; refreshed = true) {
    if (attempt.expired) throw new SignOutEverywhereError(new Error("Out of time: not sent."));
    let result: { error: AuthError | null };
    try {
      result = await client.auth.admin.signOut(token, "global");
    } catch (err) {
      throw new SignOutEverywhereError(err);
    }
    const code = result.error?.code;
    if (!result.error || code === "user_not_found") return { result: "ended", owner };
    // auth-js turns Supabase Auth's `session_not_found` into AuthSessionMissingError (lib/fetch.js `handleError`).
    if (code === "session_not_found" || isAuthSessionMissingError(result.error)) return { result: "dead", owner };
    if (code !== "bad_jwt" || refreshed) throw new SignOutEverywhereError(result.error);
    if (attempt.expired) throw new SignOutEverywhereError(new Error("Out of time: not refreshed."));
    // Refreshes whatever session is stored now, which may be another account's: checked below before it's used.
    const next = await client.auth.refreshSession();
    if (next.error) {
      if (refreshFailure(next.error) === "retry") throw new SignOutEverywhereError(next.error);
      return { result: "dead", owner };
    }
    if (!next.data.session) return { result: "dead", owner };
    if (next.data.session.user.id !== owner) return { result: "switched", owner };
    token = next.data.session.access_token;
  }
}

/**
 * endEverySession, failing with SignOutEverywhereError if it takes longer than
 * SIGN_OUT_EVERYWHERE_TIMEOUT_MS; from then on it sends nothing more.
 */
export function endEverySessionInTime(client: SupabaseClient, expected: string): Promise<EverySessionOutcome> {
  const attempt = { expired: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      attempt.expired = true;
      reject(new SignOutEverywhereError(new Error(`No answer in ${SIGN_OUT_EVERYWHERE_TIMEOUT_MS / 1000} seconds.`)));
    }, SIGN_OUT_EVERYWHERE_TIMEOUT_MS);
  });
  return Promise.race([endEverySession(client, expected, attempt), timeout]).finally(() => clearTimeout(timer));
}
