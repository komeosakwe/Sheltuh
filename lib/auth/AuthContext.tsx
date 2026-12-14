"use client";

import {
  isAuthApiError,
  isAuthRefreshDiscardedError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
  type AuthError,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import type { AccountRef } from "./account";
import { isNewAccount } from "./new-account";
import { oauthCallbackUrl, oauthQueryParams, type OAuthProvider } from "./oauth";
import { AccountMismatchError, accessTokenFor, createSessionResolver, SessionExpiredError } from "./session-token";
import { announceUserSignOut, endsSession, lastUserSignOut, onUserSignOut } from "./sign-out-signal";
import { HumanCheckError, isCaptchaFailure } from "./turnstile";
import { forgetOfferToken } from "@/lib/ticket-transfer-return";

// Re-exported so components can `import { SessionExpiredError } from
// "@/lib/auth/AuthContext"` alongside `useAuth` without a second import.
export { AccountMismatchError, SessionExpiredError };

/**
 * setNewPassword saved the password, but signing out the account's other
 * sessions failed: the password is set, only the sign-out is still to do
 * (calling setNewPassword again does it). `cause` is Supabase's AuthError.
 */
export class OtherSessionsSignOutError extends Error {
  constructor(cause: unknown) {
    super("The password was saved, but the other sessions couldn't be signed out.", { cause });
    this.name = "OtherSessionsSignOutError";
  }
}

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

/** `newAccount`: this sign-in created the account (lib/auth/new-account.ts), for usage analytics. */
export interface OAuthSignInResult {
  newAccount: boolean;
}

type AuthStatus = "loading" | "signed-out" | "signed-in";

/** The Verify email link couldn't be checked just now (offline, rate limited, Supabase failing): it may still work. */
export class LinkTryAgainError extends Error {
  constructor() {
    super("Couldn’t reach Sheltüh. Check your connection and try again.");
    this.name = "LinkTryAgainError";
  }
}

/** What a sign-up found: `existing` when the address already has a verified account (no code was sent). */
export interface SignUpResult {
  existing: boolean;
}

export type SignOutScope = "global" | "local";

/**
 * How the last session ended: `"user"`, the person's own Sign out (in this
 * tab or another, lib/auth/sign-out-signal.ts); `"session"`, anything else
 * (it expired, its refresh token was revoked, a refused sign-in was signed
 * out locally, or there was never one here).
 */
export type SignedOutBy = "user" | "session";

interface AuthState {
  status: AuthStatus;
  /** Supabase's user id: the stable way to tell one account from another (an email can change). */
  userId?: string;
  email?: string;
  /**
   * When this session was signed in (Supabase's `user.last_sign_in_at`): it
   * changes with each new sign-in and isn't expected to change with a token
   * refresh (Supabase sets it when signing in), so it marks a sign-in
   * boundary (InlineReauth). Absent when signed out.
   */
  lastSignInAt?: string;
  accessToken?: string;
  /** UI hint only (e.g. showing the admin nav link) — the API re-checks it on every request. */
  isAdmin: boolean;
  /**
   * How this account can sign in ("email", "google", "apple"), from
   * Supabase's `app_metadata.providers`. Display only; absent when signed out.
   */
  providers?: string[];
  /**
   * While signed out: whether that was the person's own Sign out (`"user"`:
   * a page clears any form it was keeping on screen) or not (`"session"`: it
   * keeps it, to be finished after signing in again). Absent when signed in.
   */
  signedOutBy?: SignedOutBy;
}

export interface AuthContextValue extends AuthState {
  configured: boolean;
  /*
   * `captchaToken`, on the four calls Supabase Auth's CAPTCHA protection
   * guards: Cloudflare Turnstile's single-use token (lib/auth/useHumanCheck.ts),
   * or undefined when Turnstile is off (then the call is made exactly as
   * without it). When Supabase refuses the token these reject with
   * HumanCheckError (lib/auth/turnstile.ts).
   */
  signIn: (email: string, password: string, captchaToken?: string) => Promise<void>;
  /**
   * Resolves `{ existing: true }` when the address already has a verified account: Supabase then answers as if it
   * had signed up (a user with no identities) and sends no code, so the form says so instead of going to /verify.
   */
  signUp: (email: string, password: string, captchaToken?: string) => Promise<SignUpResult>;
  /** Confirms a new account with the code from its confirmation email, which also signs it in. */
  confirmSignUp: (email: string, code: string) => Promise<void>;
  /**
   * The sign-up email's Verify email button (/verify#token_hash=…): confirms the address from the code's hash
   * (verifyOtp, type `signup`), which also signs the new account in. Resolves the confirmed address (for the
   * same-browser check, lib/auth/pending-signup.ts). Rejects with LinkTryAgainError when Supabase couldn't be reached
   * or was busy (the link may still work), else with Supabase's message.
   */
  confirmSignUpLink: (tokenHash: string) => Promise<string>;
  resendConfirmationCode: (email: string, captchaToken?: string) => Promise<void>;
  forgotPassword: (email: string, captchaToken?: string) => Promise<void>;
  confirmForgotPassword: (email: string, code: string, newPassword: string) => Promise<void>;
  /**
   * Starts signing in with Google or Apple: the browser leaves for the
   * provider and comes back to /auth/callback, carrying a safe `next`
   * (lib/auth/oauth.ts). Resolves as the page starts to leave; rejects if
   * the sign-in can't be started.
   */
  signInWithProvider: (provider: OAuthProvider, next?: string) => Promise<void>;
  /**
   * Exchanges the code /auth/callback was sent back with for a session (once:
   * a code is single use). Rejects with Supabase's own AuthError, so its
   * `code` (e.g. "flow_state_expired") is kept for lib/auth/oauth.ts to explain.
   * `flowId`: the callback URL's `sb_flow_id`, if it has one (it picks this
   * flow's verifier when several sign-ins were started). auth-js adds it only
   * with its experimental `appendPkceFlowIdToRedirects` option, which we
   * don't turn on, so normally it's absent.
   */
  completeOAuthSignIn: (code: string, flowId?: string) => Promise<OAuthSignInResult>;
  /**
   * An account invite's "Create account" (components/invites): verifies the
   * sign-up token hash POST /api/invites/account-link returned
   * (`verifyOtp`, type `invite`), which confirms the address and signs the
   * new account in. Rejects with Supabase's own AuthError, so its `code`
   * (e.g. "otp_expired") is kept for the page to explain.
   */
  verifyInvite: (tokenHash: string) => Promise<void>;
  /**
   * Sets the signed-in account's password, then signs out every other
   * session it has (`scope: "others"`; this one stays), so nothing signed in
   * before the password was chosen keeps access. Safe to call again after a
   * failure: a password that's already `password` (Supabase's
   * "same_password") goes on to the sign-out. Rejects with Supabase's own
   * AuthError (e.g. "weak_password") when the password isn't saved, and with
   * OtherSessionsSignOutError when it was but the sign-out failed.
   */
  setNewPassword: (password: string) => Promise<void>;
  /**
   * The end of a password reset (confirmForgotPassword does it; call this to
   * try it again): ends every session of the account whose password was
   * reset on Supabase Auth, then this browser's (the reset code's). Nothing
   * else: unlike Sign out, it doesn't forget a sent ticket's accept link kept
   * in this tab, or tell other tabs it was the person's own sign-out. Rejects
   * with SignOutEverywhereError (this browser stays signed in) or
   * SessionAlreadyEndedError (signed out here; nothing else was), as
   * `signOut()`; also SessionAlreadyEndedError, sending nothing, when this
   * browser's session is another account's by now (signed in in another tab:
   * left alone), or no reset was confirmed here.
   */
  finishPasswordReset: () => Promise<void>;
  /**
   * After a failed reset sign-out, "Sign out of this device only": ends this
   * browser's session if it's still the reset account's (or there's none),
   * as `signOut("local")`; another account's, signed in since (another tab),
   * is left alone. Never rejects.
   */
  finishPasswordResetHere: () => Promise<void>;
  /**
   * Signs out. `"global"` (the default) is the person's own Sign out: it ends
   * every session this account has on Supabase Auth, then this browser's,
   * telling every tab here that it was deliberate (`signedOutBy: "user"`),
   * so none keeps a form on screen for it. One at a time: a call while one is
   * under way (another Sign out button) shares its outcome. It resolves once Supabase Auth
   * has ended every session; this browser's own is then removed without
   * waiting (signed out here at once). The website's sign-out is how
   * organisers sign a lost door phone out (mobile/README.md), so a failure
   * is never reported as done:
   * - SignOutEverywhereError: Supabase Auth couldn't be reached, refused, or
   *   took too long. Nothing here changes and this browser stays signed in,
   *   to try again (or `signOutThisDevice()`).
   * - SessionAlreadyEndedError: this browser's session had already ended on
   *   Supabase Auth, so nothing could be asked of it. It's ended here too (the
   *   person's own sign-out, as above): signed out here, not elsewhere.
   *
   * It's for the account this tab shows, and the session it reads first: if
   * this browser's session turns out to be another account's (signed in
   * meanwhile, in another tab), nothing (more) is sent with it, that session
   * is left alone and its sign-out isn't announced, and this rejects with
   * SessionAlreadyEndedError (unless every session of the first account had
   * already been ended: then it resolves). With no account shown here at all
   * (none seen in this tab), nothing is sent: SessionAlreadyEndedError.
   *
   * `"local"` ends only this browser's session (which every tab here
   * shares), for refusing a sign-in made by mistake without signing the
   * account out elsewhere; that isn't the person's own sign-out
   * (`"session"`), so a form kept for the expected account stays. It shows
   * signed out at once, never rejects, and resolves when auth-js is done.
   * auth-js removes the stored session even when its request fails, except
   * when the access token has expired and can't be refreshed (offline): then
   * the stored session stays, and a reload shows it signed in again.
   */
  signOut: (scope?: SignOutScope) => Promise<void>;
  /**
   * The person's own sign-out of this browser only, for when signing out
   * everywhere failed ("Sign out of this device only"): as `signOut("local")`
   * (the account stays signed in elsewhere, with the same offline caveat), but
   * recorded as the person's own (`signedOutBy: "user"`, every tab told, a kept
   * accept link forgotten), as `signOut()` is. Bound to `account`, the one
   * whose sign-out failed: if this browser's session is another account's by
   * now (signed in in another tab; any session, with `account` unknown), it's
   * left alone and nothing is announced, and this resolves (`account` is
   * already gone from here). Never rejects for that.
   */
  signOutThisDevice: (account: string | undefined) => Promise<void>;
  refresh: () => Promise<void>;
  /**
   * Resolves a currently-valid access token, refreshing it first if the
   * cached one has expired. Call this immediately before every
   * authenticated request rather than reading `accessToken` from state,
   * which can go stale for anyone who leaves a page open. Rejects with
   * `SessionExpiredError` if there's no session left to refresh.
   */
  getAccessToken: () => Promise<string>;
  /**
   * `getAccessToken`, for `account` only: the session is read when this is
   * called (not from React state, which lags a sign-in in another tab), and
   * if it's anyone else's this rejects with `AccountMismatchError` (a
   * `SessionExpiredError`) rather than hand over their token; with no session,
   * `SessionExpiredError`. lib/auth/useAccountOwner.ts binds it to a form's owner.
   */
  getAccessTokenFor: (account: AccountRef) => Promise<string>;
}

// Exported (in addition to useAuth) so tests can render a component tree
// under a fully-controlled fake auth value via `<AuthContext.Provider>`,
// without a real Supabase project.
export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const SIGNED_OUT: AuthState = { status: "signed-out", isAdmin: false, signedOutBy: "session" };

function providersOf(session: Session): string[] | undefined {
  const providers: unknown = session.user.app_metadata?.providers;
  if (!Array.isArray(providers)) return undefined;
  return providers.filter((p): p is string => typeof p === "string");
}

function sessionToState(session: Session | null, signedOutBy: SignedOutBy = "session"): AuthState {
  if (!session) return signedOutBy === "user" ? { ...SIGNED_OUT, signedOutBy } : SIGNED_OUT;
  return {
    status: "signed-in",
    userId: session.user.id,
    email: session.user.email,
    lastSignInAt: session.user.last_sign_in_at,
    accessToken: session.access_token,
    isAdmin: session.user.app_metadata?.role === "admin",
    providers: providersOf(session),
  };
}

function requireClient() {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Accounts aren't configured in this environment.");
  return client;
}

/**
 * Supabase reports failures as `{ error }` rather than throwing. A refused
 * CAPTCHA token is HumanCheckError, with copy a person can act on.
 */
function throwIfError(error: { message: string; code?: string } | null) {
  if (!error) return;
  if (isCaptchaFailure(error)) throw new HumanCheckError(error);
  throw new Error(error.message);
}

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
interface EverySessionOutcome {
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
function endEverySessionInTime(client: SupabaseClient, expected: string): Promise<EverySessionOutcome> {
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

/**
 * Whether this browser's session is now another account's than `owner` (any
 * session, when `owner` isn't known): one signed in meanwhile, in another tab,
 * which signing out must leave alone. Read from storage, not React state
 * (which lags another tab).
 *
 * Not airtight: auth-js has no "sign out only if it's still this session".
 * Its local sign-out reads the session again, sends its own /logout, and only
 * then removes whatever is stored. So a sign-in that lands in storage from
 * this read until that /logout answers (about one network round trip) is
 * removed here too: that account is signed out of this browser (not
 * elsewhere). The removal also clears auth-js's PKCE verifiers, so a Google or
 * Apple sign-in under way in another tab then fails its code exchange and has
 * to be started again. Accepted: both fail safe (signed out, never signed in
 * as someone else), in a window that needs two accounts in two tabs at once.
 */
async function anotherAccountHere(client: SupabaseClient, owner: string | undefined): Promise<boolean> {
  const { data } = await client.auth.getSession();
  return data.session !== null && data.session.user.id !== owner;
}

/** Supabase's `options` for a CAPTCHA token: none at all without one, so the call is as it was before Turnstile. */
function captchaOptions(captchaToken: string | undefined): { options?: { captchaToken: string } } {
  return captchaToken ? { options: { captchaToken } } : {};
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(
    isSupabaseConfigured ? { status: "loading", isAdmin: false } : SIGNED_OUT,
  );

  // The session this tab last saw, and when it first saw it (this device's
  // clock): a sign-out recorded since then by its own account is that
  // person signing themselves out (lib/auth/sign-out-signal.ts).
  const seen = useRef<{ key: string; userId: string; since: number } | null>(null);
  // This tab's own Sign out is under way (in case storage is unavailable).
  const signingOut = useRef(false);
  // The account a password reset (confirmForgotPassword) changed the password of: finishPasswordReset's sign-out is
  // for it alone, never for an account signed in here since.
  const resetAccount = useRef<string | null>(null);
  // The person's own Sign out (global) under way: another press, from any button, shares it.
  const globalSignOut = useRef<Promise<void> | null>(null);

  /** The state for `session`: for none, whether the one seen last ended by its owner's own Sign out. */
  const toState = useCallback((session: Session | null): AuthState => {
    if (session) {
      const key = `${session.user.id}\n${session.user.last_sign_in_at ?? ""}`;
      if (seen.current?.key !== key) seen.current = { key, userId: session.user.id, since: Date.now() };
      signingOut.current = false;
      return sessionToState(session);
    }
    const last = seen.current;
    const byUser = signingOut.current || (last !== null && endsSession(lastUserSignOut(), last.userId, last.since));
    return sessionToState(null, byUser ? "user" : "session");
  }, []);

  // Every sign-in, sign-out and token refresh — in this tab or another —
  // arrives through this one subscription, including the initial session.
  useEffect(() => {
    const client = getSupabaseBrowserClient();
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setState(toState(session));
    });
    return () => data.subscription.unsubscribe();
  }, [toState]);

  // Another tab's Sign out, heard after Supabase's sign-out had already reached this one.
  useEffect(
    () =>
      onUserSignOut((signal) => {
        const last = seen.current;
        if (!last || !endsSession(signal, last.userId, last.since)) return;
        setState((prev) => (prev.status === "signed-out" && prev.signedOutBy !== "user" ? { ...prev, signedOutBy: "user" } : prev));
      }),
    [],
  );

  const refresh = useCallback(async () => {
    const client = getSupabaseBrowserClient();
    if (!client) return;
    const { data } = await client.auth.getSession();
    setState(toState(data.session));
  }, [toState]);

  // Created once so its in-flight de-dup works across renders.
  const [resolveSession] = useState(() =>
    createSessionResolver(async () => {
      const client = getSupabaseBrowserClient();
      if (!client) return null;
      const { data } = await client.auth.getSession();
      return data.session;
    }),
  );
  const getAccessToken = useCallback(() => resolveSession().then((session) => session.access_token), [resolveSession]);
  const getAccessTokenFor = useCallback(
    (account: AccountRef) => resolveSession().then((session) => accessTokenFor(session, account)),
    [resolveSession],
  );

  const signIn = useCallback(async (email: string, password: string, captchaToken?: string) => {
    const { error } = await requireClient().auth.signInWithPassword({ email, password, ...captchaOptions(captchaToken) });
    throwIfError(error);
  }, []);

  const signUp = useCallback(async (email: string, password: string, captchaToken?: string) => {
    const { data, error } = await requireClient().auth.signUp({ email, password, ...captchaOptions(captchaToken) });
    throwIfError(error);
    // An address with a verified account comes back as a user with an empty identities list (and no code is sent).
    return { existing: Array.isArray(data.user?.identities) && data.user.identities.length === 0 };
  }, []);

  const confirmSignUp = useCallback(async (email: string, code: string) => {
    const { error } = await requireClient().auth.verifyOtp({ email, token: code.trim(), type: "signup" });
    throwIfError(error);
  }, []);

  const confirmSignUpLink = useCallback(async (tokenHash: string) => {
    const { data, error } = await requireClient().auth.verifyOtp({ token_hash: tokenHash, type: "signup" });
    if (error && (isAuthRetryableFetchError(error) || (isAuthApiError(error) && (error.status === 429 || error.status >= 500)))) {
      throw new LinkTryAgainError();
    }
    throwIfError(error);
    return data.user?.email ?? "";
  }, []);

  const resendConfirmationCode = useCallback(async (email: string, captchaToken?: string) => {
    const { error } = await requireClient().auth.resend({ type: "signup", email, ...captchaOptions(captchaToken) });
    throwIfError(error);
  }, []);

  // The reset is by emailed code (verifyOtp, below), so no redirectTo.
  const forgotPassword = useCallback(async (email: string, captchaToken?: string) => {
    const client = requireClient();
    const { error } = await (captchaToken
      ? client.auth.resetPasswordForEmail(email, { captchaToken })
      : client.auth.resetPasswordForEmail(email));
    throwIfError(error);
  }, []);

  // Every session of `account` is ended (anyone signed in before the reset
  // loses access), then this one, so they sign in fresh with the new password.
  const finishReset = useCallback(async (client: SupabaseClient, account: string) => {
    const { result, owner } = await endEverySessionInTime(client, account);
    // Ended either way now (or dead): this browser's goes without waiting on its answer, unless it's another
    // account's by now (left alone).
    if (result !== "switched" && !(await anotherAccountHere(client, owner))) {
      void client.auth.signOut({ scope: "local" });
      setState(sessionToState(null));
    }
    if (result !== "ended") throw new SessionAlreadyEndedError();
    resetAccount.current = null;
  }, []);

  // Only for the account whose password was reset: with none known, nothing is sent (the person signs in to finish).
  const finishPasswordReset = useCallback(async () => {
    const client = requireClient();
    const account = resetAccount.current;
    if (account === null) throw new SessionAlreadyEndedError();
    await finishReset(client, account);
  }, [finishReset]);

  // The recovery code signs the user in; the new password is then set on
  // that session, and the reset is finished (finishReset). If that sign-out
  // fails this rejects with SignOutEverywhereError and the recovery session
  // stays signed in, for finishPasswordReset to try again.
  const confirmForgotPassword = useCallback(
    async (email: string, code: string, newPassword: string) => {
      const client = requireClient();
      const verified = await client.auth.verifyOtp({ email, token: code.trim(), type: "recovery" });
      throwIfError(verified.error);
      const updated = await client.auth.updateUser({ password: newPassword });
      throwIfError(updated.error);
      const account = updated.data.user?.id ?? verified.data.user?.id;
      resetAccount.current = account ?? null;
      // Not known whose password it was: nothing is sent (the person signs in with the new password to finish).
      if (!account) throw new SessionAlreadyEndedError();
      await finishReset(client, account);
    },
    [finishReset],
  );

  const finishPasswordResetHere = useCallback(async () => {
    const client = requireClient();
    if (await anotherAccountHere(client, resetAccount.current ?? undefined)) return;
    resetAccount.current = null;
    const local = client.auth.signOut({ scope: "local" });
    setState(sessionToState(null));
    // auth-js's `error` isn't one to act on: see `signOut`'s doc.
    await local;
  }, []);

  const signInWithProvider = useCallback(async (provider: OAuthProvider, next?: string) => {
    const { error } = await requireClient().auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: oauthCallbackUrl(window.location.origin, next),
        queryParams: oauthQueryParams(provider),
      },
    });
    throwIfError(error);
  }, []);

  // Not throwIfError: that would drop the AuthError's `code`.
  const completeOAuthSignIn = useCallback(async (code: string, flowId?: string): Promise<OAuthSignInResult> => {
    const client = requireClient();
    const { data, error } = await (flowId ? client.auth.exchangeCodeForSession(code, { flowId }) : client.auth.exchangeCodeForSession(code));
    if (error) throw error;
    return { newAccount: isNewAccount(data.session?.user) };
  }, []);

  // Not throwIfError: that would drop the AuthError's `code`.
  const verifyInvite = useCallback(async (tokenHash: string) => {
    const { error } = await requireClient().auth.verifyOtp({ token_hash: tokenHash, type: "invite" });
    if (error) throw error;
  }, []);

  const setNewPassword = useCallback(async (password: string) => {
    const client = requireClient();
    const updated = await client.auth.updateUser({ password });
    if (updated.error && updated.error.code !== "same_password") throw updated.error;
    const others = await client.auth.signOut({ scope: "others" });
    if (others.error) throw new OtherSessionsSignOutError(others.error);
  }, []);

  /**
   * The person's own sign-out of this browser, as `userId`'s: recorded for every tab, then this browser's session
   * ended (not awaited).
   */
  const endHereByUser = useCallback((client: SupabaseClient | undefined, userId: string | undefined) => {
    // A sent ticket's accept link this tab kept for the sign-in round trip: not for whoever signs in next. (The
    // accept page's Switch account signs out "local", which keeps it: that's the round trip.)
    forgetOfferToken();
    // Before Supabase's sign-out reaches the other tabs, so they can tell it was deliberate.
    signingOut.current = true;
    if (userId) announceUserSignOut(userId);
    // auth-js removes the stored session even when its request fails (but see `signOut`'s offline caveat), so its
    // answer isn't waited for or acted on.
    void client?.auth.signOut({ scope: "local" });
    setState(sessionToState(null, "user"));
  }, []);

  /** `signOut("global")`: see its doc. */
  const signOutEverywhere = useCallback(async () => {
    const client = getSupabaseBrowserClient();
    // In the demo (no Supabase) there are no sessions to end.
    if (!client) return endHereByUser(undefined, seen.current?.userId);
    // For the account this tab shows (and the session read first must be), never one signed in since; with none
    // shown, nothing is sent.
    const account = seen.current?.userId;
    if (account === undefined) throw new SessionAlreadyEndedError();
    // Every session first, while this one is kept: on SignOutEverywhereError nothing below happens.
    const { result, owner } = await endEverySessionInTime(client, account);
    if (result === "switched" || (await anotherAccountHere(client, owner))) {
      // Another account's session is here now: left alone, and its sign-out not announced.
      if (result !== "ended") throw new SessionAlreadyEndedError();
      forgetOfferToken();
      return;
    }
    endHereByUser(client, owner);
    if (result === "dead") throw new SessionAlreadyEndedError();
  }, [endHereByUser]);

  const signOut = useCallback(
    async (scope: SignOutScope = "global") => {
      if (scope === "global") {
        // One at a time: a second button pressed meanwhile gets the first one's outcome, rather than its own
        // attempt reporting a dead session the first just ended.
        globalSignOut.current ??= signOutEverywhere().finally(() => {
          globalSignOut.current = null;
        });
        return globalSignOut.current;
      }
      const client = getSupabaseBrowserClient();
      const local = client?.auth.signOut({ scope: "local" });
      setState(sessionToState(null));
      // auth-js's `error` isn't one to act on: see `signOut`'s doc.
      await local;
    },
    [signOutEverywhere],
  );

  const signOutThisDevice = useCallback(
    async (account: string | undefined) => {
      const client = getSupabaseBrowserClient();
      if (client && (await anotherAccountHere(client, account))) {
        // `account` is gone from here already; the one here now is left alone, its sign-out not announced. The
        // accept link kept for `account`'s round trip isn't left for it.
        forgetOfferToken();
        return;
      }
      endHereByUser(client, account);
    },
    [endHereByUser],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      configured: isSupabaseConfigured,
      signIn,
      signUp,
      confirmSignUpLink,
      confirmSignUp,
      resendConfirmationCode,
      forgotPassword,
      confirmForgotPassword,
      signInWithProvider,
      completeOAuthSignIn,
      verifyInvite,
      setNewPassword,
      finishPasswordReset,
      finishPasswordResetHere,
      signOut,
      signOutThisDevice,
      refresh,
      getAccessToken,
      getAccessTokenFor,
    }),
    [
      state,
      signIn,
      signUp,
      confirmSignUpLink,
      confirmSignUp,
      resendConfirmationCode,
      forgotPassword,
      confirmForgotPassword,
      signInWithProvider,
      completeOAuthSignIn,
      verifyInvite,
      setNewPassword,
      finishPasswordReset,
      finishPasswordResetHere,
      signOut,
      signOutThisDevice,
      refresh,
      getAccessToken,
      getAccessTokenFor,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider.");
  return ctx;
}
