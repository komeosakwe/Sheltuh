/**
 * The errors signing out everywhere can end in, and its time limit: kept apart
 * from lib/auth/end-every-session.ts (which needs Supabase's SDK) so pages can
 * import them from lib/auth/AuthContext.tsx without loading the SDK.
 */

/** The words for SignOutEverywhereError, for a page to show where the person pressed Sign out. */
export const SIGN_OUT_EVERYWHERE_FAILED = "Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.";

/**
 * Signing out everywhere (`signOut()`, or the sign-out ending a password
 * reset) didn't reach Supabase Auth, it refused (a 5xx, a 429, an unexpected
 * answer), or it took longer than SIGN_OUT_EVERYWHERE_TIMEOUT_MS: the
 * account's other sessions (other browsers, the door phones) may still be
 * signed in, so this one is kept too, for the person to try again. `cause`
 * is Supabase's AuthError, or what was thrown.
 */
export class SignOutEverywhereError extends Error {
  constructor(cause: unknown) {
    super(SIGN_OUT_EVERYWHERE_FAILED, { cause });
    this.name = "SignOutEverywhereError";
  }
}

/** The words for SessionAlreadyEndedError. */
export const SESSION_ALREADY_ENDED =
  "You were already signed out on this device, so we couldn’t sign out your other devices. Sign in again, then sign out to end them.";

/**
 * Signing out everywhere couldn't be done from here because this browser's
 * own session had already ended on Supabase Auth (revoked, e.g. by another
 * device's sign-out of its other sessions, or its refresh token gone), or
 * isn't the account's any more (another account signed in here meanwhile, in
 * another tab): with no live session of the account there's nothing to ask
 * Supabase Auth with, so nothing else was signed out by this (whether the
 * other sessions are still signed in isn't known). This browser's dead session
 * has been ended too (so the person is signed out here), but never another
 * account's; signing in again and signing out is how they end the rest.
 */
export class SessionAlreadyEndedError extends Error {
  constructor(cause?: unknown) {
    super(SESSION_ALREADY_ENDED, { cause });
    this.name = "SessionAlreadyEndedError";
  }
}

/** How long signing out everywhere may take (reading the session, the request, one refresh and retry) before it fails. */
export const SIGN_OUT_EVERYWHERE_TIMEOUT_MS = 15_000;
