import { isAuthApiError, isAuthSessionMissingError, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import { SignedOutError } from "./session-token";
import { idTokenClaims, type OAuthProvider, type ProviderToken } from "./social-sign-in";

/**
 * Re-authenticating the signed-in account in a throwaway session (src/auth/supabase.ts createReauthClient), for the
 * delete screen's "Confirm it's you" (docs/design/account-deletion.md §5.6; native social sign-in plan D6, F2):
 * AuthProvider.reauthenticate and reauthenticateWithProvider. No React here.
 */

/**
 * Why re-authenticating the signed-in account didn't confirm it (a wrong password stays Supabase's AuthError, a
 * provider's own failure a SocialSignInError):
 * - `different-account`: the password, Google account or Apple ID is another account's (that account's session,
 *   if one was made, has been ended; the app's own session is untouched);
 * - `unverified-email`: the Google account's email isn't verified by Google (so it can't stand for this account's);
 * - `signed-out`: the app has no account signed in (or it changed while confirming);
 * - `offline`: the app's session couldn't be read (a stored session Supabase couldn't refresh).
 */
export type ReauthFailure = "different-account" | "unverified-email" | "signed-out" | "offline";

export class ReauthError extends Error {
  readonly reason: ReauthFailure;
  constructor(reason: ReauthFailure) {
    super(`Couldn’t confirm it’s you: ${reason}.`);
    this.name = "ReauthError";
    this.reason = reason;
  }
}

/**
 * The signed-in account, signed in again just now in a throwaway session (src/auth/supabase.ts createReauthClient):
 * proof that the person has the password, Google account or Apple ID, without touching the app's own session. Its
 * token passes the API's recent sign-in check (DELETE /api/me). Held in memory only; `end` it when it isn't used.
 */
export interface Reauthentication {
  /** The account it confirmed (always the app's signed-in account's). */
  readonly userId: string;
  /** Apple's single-use authorisation code (an Apple re-authentication on iOS), for DELETE /api/me. */
  readonly appleAuthorizationCode?: string;
  /** The throwaway session's access token: SignedOutError once it has ended, ApiError 0 when it can't be read. */
  getAccessToken(): Promise<string>;
  /** Signs the throwaway session out (Supabase revokes its refresh token). Never rejects; once is enough. */
  end(): Promise<void>;
  /**
   * After DELETE /api/me got no answer (or a 401): asks Supabase Auth about the account with this session's token,
   * which is fresh (AccountCheck). Never rejects.
   */
  checkAccount(): Promise<AccountCheck>;
}

/**
 * What Supabase Auth said about an account, asked with a session's token (`getUser`), after a deletion that got no
 * clear answer: `exists` (the session and account are good); `deleted` (403 `user_not_found`: the account is gone);
 * `signed-out` (the session was refused some other way: it's over, but that says nothing of a deletion); `unknown`
 * (no answer).
 */
export type AccountCheck = "exists" | "deleted" | "signed-out" | "unknown";

/** getUser's answer as an AccountCheck. */
export function accountCheckOf(result: { data: { user: User | null }; error: unknown }): AccountCheck {
  if (result.data.user) return "exists";
  const { error } = result;
  if (isAuthApiError(error) && error.code === "user_not_found") return "deleted";
  if (isAuthSessionMissingError(error) || (isAuthApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429)) {
    return "signed-out";
  }
  // No connection (AuthRetryableFetchError), a 5xx or a 429: nothing known.
  return "unknown";
}

/** Asks Supabase Auth about the account behind `token` (getUser with that token: no refresh, nothing stored). */
export async function checkAccountWith(client: SupabaseClient, token: string): Promise<AccountCheck> {
  try {
    return accountCheckOf(await client.auth.getUser(token));
  } catch {
    return "unknown";
  }
}

/**
 * Whether a provider's ID token can stand for the signed-in account, before Supabase is asked (which would sign up,
 * or sign in, whoever it is): when the account has that provider's identity, the token's `sub` must be one of them;
 * when it hasn't yet (a first Google sign-in links by email), its email must be the account's. Google's email must
 * be verified by Google either way. Throws a ReauthError when it can't.
 */
export function checkProviderToken(token: Pick<ProviderToken, "idToken" | "email">, provider: OAuthProvider, account: Pick<User, "email" | "identities">): void {
  const claims = idTokenClaims(token.idToken);
  if (provider === "google") {
    const verified = claims?.email_verified;
    if (verified !== true && verified !== "true") throw new ReauthError("unverified-email");
  }
  const subjects = (account.identities ?? [])
    .filter((identity) => identity.provider === provider)
    .map((identity) => {
      const sub: unknown = identity.identity_data?.sub;
      return typeof sub === "string" && sub !== "" ? sub : identity.id;
    });
  if (subjects.length > 0) {
    const sub = claims?.sub;
    if (typeof sub !== "string" || !subjects.includes(sub)) throw new ReauthError("different-account");
    return;
  }
  // An ID token without an email can't be this account (every signed-in account has one).
  if (!sameEmail(token.email, account.email)) throw new ReauthError("different-account");
}

/** Whether two emails are the same address (Supabase keeps them lower-cased; a provider's claim may not be). */
export function sameEmail(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Signs a throwaway client's session out (revoking its refresh token), never rejecting. */
export async function endThrowaway(client: SupabaseClient): Promise<void> {
  try {
    await client.auth.signOut({ scope: "local" });
  } catch {
    // Nothing more to do: it's in this client's memory only, and goes with it.
  }
}

/**
 * The throwaway session a re-authentication landed, checked against the account it was for: another account's (or
 * none) is ended and refused, so it's never used in the app's account's name.
 */
export async function confirmedAs(
  client: SupabaseClient,
  landed: Session | null | undefined,
  expected: Session,
  appleAuthorizationCode?: string,
): Promise<Reauthentication> {
  if (!landed || landed.user.id !== expected.user.id) {
    await endThrowaway(client);
    throw new ReauthError("different-account");
  }
  let ended: Promise<void> | null = null;
  // The token last handed out (the one a deletion went with), from the one it landed with.
  let currentToken = landed.access_token;
  return {
    userId: landed.user.id,
    ...(appleAuthorizationCode ? { appleAuthorizationCode } : {}),
    async getAccessToken() {
      if (ended) throw new SignedOutError();
      let token: string | undefined;
      try {
        // Refreshed first if it has expired (it's never refreshed in the background).
        const { data } = await client.auth.getSession();
        token = data.session?.access_token;
      } catch {
        throw new ApiError(0, OFFLINE_MESSAGE);
      }
      if (!token) throw new SignedOutError();
      currentToken = token;
      return token;
    },
    end() {
      ended ??= endThrowaway(client);
      return ended;
    },
    async checkAccount() {
      // The token in memory, the one the deletion went with (minutes old), never read through getSession: a refresh
      // for a deleted account fails, and would say "signed out" where Supabase Auth would say "no such user".
      return checkAccountWith(client, currentToken);
    },
  };
}

