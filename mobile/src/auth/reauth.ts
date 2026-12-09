import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import { SignedOutError } from "./session-token";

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
 * - `signed-out`: the app has no account signed in (or it changed while confirming);
 * - `offline`: the app's session couldn't be read (a stored session Supabase couldn't refresh).
 */
export type ReauthFailure = "different-account" | "signed-out" | "offline";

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
      return token;
    },
    end() {
      ended ??= endThrowaway(client);
      return ended;
    },
  };
}

