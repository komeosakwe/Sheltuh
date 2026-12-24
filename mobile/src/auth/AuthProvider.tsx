import { isAuthApiError, isAuthRetryableFetchError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { appEnv, envProblems } from "~/config/env";
import { deviceSessionStorage } from "./device-storage";
import type { EncryptedStorage } from "./encrypted-storage";
import { checkAccountWith, checkProviderToken, confirmedAs, ReauthError, type AccountCheck, type Reauthentication } from "./reauth";
import { createAccessTokenReader } from "./session-token";
import { endProviderSession, getProviderToken, SocialSignInError, type OAuthProvider } from "./social-sign-in";
import { deviceAccountData } from "./account-data";
import { authStorageKey, createAuthClient, createReauthClient } from "./supabase";

export { ReauthError, type AccountCheck, type ReauthFailure, type Reauthentication } from "./reauth";

export type AuthState =
  /** The build is missing its public env: nothing can sign in. */
  | { status: "unconfigured"; problems: string[] }
  | { status: "loading" }
  /**
   * A session is stored on this phone, but Supabase couldn't be reached to refresh it (say, an expired session at
   * a launch without a connection), or hasn't answered yet (LAUNCH_WAIT_MS): not signed out, and nothing is wiped. A refresh that works signs back in.
   */
  | {
      status: "offline";
      /**
       * The stored session's account (its `user.id`, from supabase-js's own stored copy); unset when it couldn't be
       * read. Only for reading what this phone keeps for that account (the Tickets cache).
       */
      userId?: string;
    }
  /**
   * `cleanupFailed`: signed out, but wiping this phone's session storage failed. `resetSessionKept`: this phone is
   * clear, but Supabase didn't end a reset code's session (it's still good elsewhere). The sign-in screen says each.
   */
  | { status: "signed-out"; cleanupFailed?: boolean; resetSessionKept?: boolean }
  /**
   * `emailConfirmed`: the account's email is confirmed (Supabase's `email_confirmed_at`). The API refuses Tickets
   * (403), and a free order or a waitlist join sends a link instead, until it is (docs/design/app-fan-b4.md §5.6).
   */
  | {
      status: "signed-in";
      userId: string;
      email: string | undefined;
      isAdmin: boolean;
      emailConfirmed: boolean;
      /** How the account can sign in (Supabase's `app_metadata.providers`: email, google, apple), for display only. */
      providers?: string[];
    };

/**
 * The account whose data on this phone may be shown: the signed-in one, or a stored session's that couldn't be
 * refreshed (offline); null otherwise.
 */
export function accountOf(state: AuthState): string | null {
  if (state.status === "signed-in") return state.userId;
  if (state.status === "offline") return state.userId ?? null;
  return null;
}

/**
 * The account of a session as supabase-js stores it (JSON with `user.id`), or null when it isn't one. An emailless
 * session is never an account here (it never shows as signed in either: stateOf), so it's never the remembered one.
 */
export function storedSessionAccount(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const user: unknown = Reflect.get(parsed, "user");
    if (typeof user !== "object" || user === null) return null;
    const id: unknown = Reflect.get(user, "id");
    const email: unknown = Reflect.get(user, "email");
    if (typeof email !== "string" || email.length === 0) return null;
    return typeof id === "string" && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

/**
 * How long a launch waits for Supabase to report the session: an expired one is refreshed first, which without a
 * connection is retried for about 25 seconds. Past this, a stored session shows as `offline` (its account's saved tickets
 * are there) and the refresh finishes behind it.
 */
export const LAUNCH_WAIT_MS = 2_000;

/** What a provider sign-in came to (a failure rejects instead). */
export type ProviderSignInResult = "signed-in" | "cancelled" | "already-signed-in";

export interface ProviderSignInOptions {
  /** The provider's sheet handed back a token, and the exchange with Sheltüh starts (the "Signing in…" line). */
  onToken?: () => void;
}

/** Sign out didn't happen: the session is still on this phone (the screen still shows it). */
export class SignOutFailedError extends Error {
  constructor() {
    super("Couldn’t sign out. Check your connection, then try again.");
    this.name = "SignOutFailedError";
  }
}

/** What the person is told when this phone's saved sign-in data couldn't be wiped. */
export const CLEANUP_FAILED_MESSAGE = "Signed out, but this phone couldn’t clear its saved data. Restart the app.";

/** What the person is told when a reset code's session couldn't be ended (the web's sign-out ends every session). */
export const RESET_SESSION_KEPT_MESSAGE =
  "Signed out on this phone, but Sheltüh couldn’t end the reset session. Sign in on sheltuh.com.au, then sign out there to end it.";

/** Signed out, but wiping this phone's session storage failed: the key or files may still be on it. */
export class CleanupFailedError extends Error {
  constructor() {
    super(CLEANUP_FAILED_MESSAGE);
    this.name = "CleanupFailedError";
  }
}

export interface SignOutOptions {
  alsoWipe?: () => Promise<void>;
  /**
   * The account has just been deleted (DELETE /api/me's 204): whatever Supabase's sign-out does, this phone's
   * storage and `alsoWipe` are wiped and it shows signed out, never the deleted account (its session is useless
   * everywhere). Rejects only with CleanupFailedError.
   */
  accountDeleted?: boolean;
}

/** The reset screen closed while the reset was still out: its session has been ended, the password not set. */
export class ResetEndedError extends Error {
  constructor() {
    super("The password reset was closed before it finished.");
    this.name = "ResetEndedError";
  }
}

/** What re-checking the session after the API's 401 found. */
export type SessionCheck = "signed-in" | "signed-out" | "offline";

export interface AuthContextValue {
  state: AuthState;
  signIn(email: string, password: string): Promise<void>;
  /**
   * Makes an account, as the web's sign-up does (Supabase's signUp): Supabase emails a code that confirms the address
   * (confirmSignUp). It signs in only once confirmed (unless the project doesn't ask for confirmation).
   */
  signUp(email: string, password: string): Promise<void>;
  /** Confirms a new account's email with the emailed code, which also signs it in (the web's /verify). */
  confirmSignUp(email: string, code: string): Promise<void>;
  /** Emails a new confirmation code (the web's "Resend code"). */
  resendSignUpCode(email: string): Promise<void>;
  /**
   * "Continue with Apple" or "Continue with Google" (src/auth/social-sign-in.ts): the provider's own sheet, then its
   * ID token is exchanged with Supabase, which signs in, makes the account, or links it to one with the same
   * verified email. Only while signed out: otherwise "already-signed-in", with no sheet. "cancelled" when the
   * person closed the sheet (or one is already open). Rejects with a SocialSignInError (the provider's side;
   * `no-email`: the account shared no email, so it isn't used, nor ever shown as signed in; `offline`: the stored
   * session couldn't be read) or Supabase's AuthError (socialSignInErrorCopy).
   */
  signInWithProvider(provider: OAuthProvider, options?: ProviderSignInOptions): Promise<ProviderSignInResult>;
  /** Emails a reset code (no link: the code is typed into the app, as on the web). */
  requestPasswordReset(email: string): Promise<void>;
  /**
   * Checks the code (once per email), then sets the new password and ends the code's session (on every device,
   * as on the web), so they sign in with the new password. A password Supabase refuses (or no connection) keeps
   * the checked code's session, so a retry sends only the new password.
   */
  confirmPasswordReset(email: string, code: string, newPassword: string): Promise<void>;
  /** Ends a checked reset code's session, if there is one ("Send a new code", or leaving the screen). */
  endPasswordReset(): Promise<void>;
  /**
   * Ends this phone's session only (other door phones on the same login stay signed in) and wipes its storage.
   * Rejects with SignOutFailedError when the session is still there, and with CleanupFailedError when it's
   * signed out but the wipe failed. `alsoWipe` is more of this phone's data to wipe with it (the door's Offline
   * door store, on a sign-out on purpose only): part of the same cleanup, so it never runs while the session is
   * still there, the next sign-in waits for it, and its failure is a CleanupFailedError too.
   */
  signOut(options?: SignOutOptions): Promise<void>;
  /**
   * After the API answered 401: refreshes the session. "signed-out" only when Supabase refused it (then this
   * phone's copy is ended); "offline" when Supabase couldn't be reached; never a sign-out on a session that may
   * still be good.
   */
  recheckSession(): Promise<SessionCheck>;
  /** While "offline": reads the stored session again (it's signed in, still offline, or signed out). */
  retrySession(): Promise<void>;
  /** A currently valid access token, read fresh per request (src/auth/session-token.ts). */
  getAccessToken(): Promise<string>;
  /**
   * After DELETE /api/me got no clear answer (none, or a 401) with the app's own session: asks Supabase Auth about
   * the account with the session's token (AccountCheck), in turn. A session Supabase refuses (`signed-out`) is ended
   * on this phone, as recheckSession ends one; `deleted` is left to the caller's signOut({ accountDeleted }).
   */
  checkAccount(): Promise<AccountCheck>;
  /**
   * "Confirm it's you" with the password (the delete screen): signs the signed-in account's email in again in a
   * throwaway session, in turn, never replacing the app's session. The password goes only to Supabase Auth. Rejects
   * with Supabase's AuthError (a wrong password, too many tries, no connection) or a ReauthError (another account,
   * none signed in, the session unreadable).
   */
  reauthenticate(password: string): Promise<Reauthentication>;
  /**
   * "Confirm it's you" with Google or Apple (the delete screen): the provider's sheet (outside the queue, as a
   * provider sign-in's), then its ID token is exchanged in a throwaway session, in turn, never replacing the app's
   * session. A token for another email is refused before Supabase is asked (so no account is made for it); a
   * session for another account is ended. "cancelled" when the sheet was closed (or one is already open). Rejects
   * with a SocialSignInError, Supabase's AuthError or a ReauthError. Apple's reauthentication carries its
   * authorisation code.
   */
  reauthenticateWithProvider(provider: OAuthProvider, options?: ProviderSignInOptions): Promise<Reauthentication | "cancelled">;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth is used outside AuthProvider.");
  return value;
}

/** Supabase's `app_metadata.providers`, when it's a list of names (as the web's providersOf reads it). */
function providersOf(session: Session): string[] | undefined {
  const providers: unknown = session.user.app_metadata?.providers;
  if (!Array.isArray(providers)) return undefined;
  return providers.filter((provider): provider is string => typeof provider === "string");
}

/**
 * A session for an account with no email (an Apple account that shared none): the API needs a confirmed email and
 * there's no code to send, so it's never shown as signed in, wherever it comes from (an exchange, a refresh, launch).
 */
function isEmailless(session: Session | null): boolean {
  return session !== null && !session.user.email;
}

function stateOf(session: Session | null): AuthState {
  if (!session || isEmailless(session)) return { status: "signed-out" };
  const providers = providersOf(session);
  return {
    status: "signed-in",
    userId: session.user.id,
    email: session.user.email,
    // As the web's AuthContext: the API decides what an admin may do; this only picks what to ask it for.
    isAdmin: session.user.app_metadata?.role === "admin",
    emailConfirmed: Boolean(session.user.email_confirmed_at),
    ...(providers ? { providers } : {}),
  };
}

/** Supabase answers with `{ error }` rather than throwing. */
function throwIfError(error: Error | null): void {
  if (error) throw error;
}

/** A refused new password, or no connection: the checked reset code's session is kept for a retry. */
function keepsRecovery(error: Error): boolean {
  if (isAuthRetryableFetchError(error)) return true;
  return isAuthApiError(error) && (error.code === "weak_password" || error.code === "same_password");
}

/** This phone's copy of the signed-in account's own data (the Tickets cache): wiped with the session, every time. */
export interface AccountData {
  wipe(): Promise<void>;
}

interface Backend {
  client: SupabaseClient;
  storage: EncryptedStorage;
  /** Wiped with `storage` whenever the session ends (a sign-out, a refused session, none found at launch). */
  accountData?: AccountData;
  /** The session's name in `storage` (src/auth/supabase.ts authStorageKey): whose it is, when it can't be refreshed. */
  sessionKey?: string;
  /** A new throwaway client per re-authentication (createReauthClient); without it, re-authenticating fails. */
  reauthClient?: () => SupabaseClient;
}

function createBackend(): Backend | { problems: string[] } {
  const problems = envProblems(appEnv);
  const url = appEnv.supabaseUrl;
  const key = appEnv.supabasePublishableKey;
  if (problems.length > 0 || !url || !key) return { problems };
  const storage = deviceSessionStorage();
  return {
    client: createAuthClient(url, key, storage),
    storage,
    accountData: deviceAccountData(),
    sessionKey: authStorageKey(url),
    reauthClient: () => createReauthClient(url, key),
  };
}

export function AuthProvider({ children, backend: given }: { children: ReactNode; backend?: Backend }) {
  const [backend] = useState(() => given ?? createBackend());
  const client = "client" in backend ? backend.client : null;
  const storage = "storage" in backend ? backend.storage : null;
  const accountData = "storage" in backend ? backend.accountData : undefined;
  const sessionKey = "storage" in backend ? backend.sessionKey : undefined;
  const reauthClient = "client" in backend ? (backend.reauthClient ?? null) : null;
  const [state, setState] = useState<AuthState>(() =>
    "problems" in backend ? { status: "unconfigured", problems: backend.problems } : { status: "loading" },
  );
  // While a reset code's session exists it isn't a sign-in: the reset screen stays put.
  const resetting = useRef(false);
  const recovery = useRef<{ email: string } | null>(null);
  // The reset asked for last (a token per confirmPasswordReset call); null once the screen has left it. A reset
  // whose screen left before it ran never checks its code, and one that left while Supabase was answering ends
  // its own session when the answer comes.
  const resetOwner = useRef<object | null>(null);
  // A provider's sign-in sheet is open (or its token is being exchanged): a second tap opens no second sheet.
  const providerSignIn = useRef(false);
  // A provider's token is being exchanged with Supabase: the session it lands isn't shown until its email has been
  // checked (an emailless one is ended unseen, so "You're signed in." is never said for it).
  const exchanging = useRef(false);
  // Bumped by every sign-in and sign-out: a slower sign-out that finishes after a newer sign-in began must not
  // wipe that sign-in's session or show it as signed out.
  const generation = useRef(0);
  // Counts Supabase's auth events: a session read that finishes after a newer event mustn't overwrite it.
  const authEvents = useRef(0);
  // The account of the last session Supabase reported (or found stored, offline), for telling an account change.
  const lastAccount = useRef<string | null>(null);
  // Set while this provider ends the session itself (endSession wipes after it): Supabase's SIGNED_OUT is ours then.
  const endingSession = useRef(0);
  // Every operation that changes the session (a sign-in, a reset's steps, a sign-out, ending a refused session,
  // the launch wipe) runs in turn, in the order called, so none lands in the middle of another: a wipe never
  // deletes a newer session, and a reset code's session never lands over a sign-in or is ended on top of one.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(operation);
    // The next operation runs whatever this one did; this one's failure is its own caller's.
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  /**
   * Wipes this phone's session storage and the account's own data on it (the Tickets cache, whichever way the session
   * ended), and `alsoWipe`'s data (the door's, on a sign-out on purpose); resolves to whether all of it worked. Called
   * inside a queued operation (inTurn), so nothing else changes the session meanwhile.
   */
  const wipeStorage = useCallback(async (alsoWipe?: () => Promise<void>): Promise<boolean> => {
    const tasks = [storage?.wipe(), accountData?.wipe(), alsoWipe?.()].filter((task): task is Promise<void> => task !== undefined);
    if (tasks.length === 0) return true;
    const results = await Promise.allSettled(tasks);
    return results.every((result) => result.status === "fulfilled");
  }, [storage, accountData]);

  /**
   * Notes the account of a session now shown (Supabase's event, or a provider sign-in's exchange, whose event is
   * ignored while it's checked): another account than the last one seen gets nothing of that one's data on this
   * phone. The wipe is queued (in turn), so it never waits on the operation that may be calling this.
   */
  const noteAccount = useCallback(
    (account: string) => {
      const previous = lastAccount.current;
      if (account === previous) return;
      lastAccount.current = account;
      if (previous !== null && accountData) void inTurn(() => accountData.wipe()).catch(() => undefined);
    },
    [accountData, inTurn],
  );

  /**
   * Reads the stored session again: signed in, "offline" when a refresh couldn't reach Supabase (it keeps the
   * session stored then, and nothing is wiped), or signed out. Signed out, whatever an earlier sign-out's failed
   * wipe left (the key, the session folder) is wiped now (in turn), so "Restart the app" clears it.
   */
  const retrySession = useCallback(async () => {
    if (!client) return;
    const mine = generation.current;
    const events = authEvents.current;
    let next: AuthState;
    try {
      const { data, error } = await client.auth.getSession();
      if (data.session) next = stateOf(data.session);
      else next = error && isAuthRetryableFetchError(error) ? { status: "offline" } : { status: "signed-out" };
    } catch {
      // The stored session couldn't be read: as the access-token reader does, that's offline, not signed out.
      next = { status: "offline" };
    }
    if (next.status === "offline" && storage && sessionKey) {
      // Whose session is stored: Supabase's own copy of it (kept, unrefreshed, for want of a connection).
      const stored = storedSessionAccount(await storage.getItem(sessionKey).catch(() => null));
      if (stored) next = { status: "offline", userId: stored };
    }
    // A newer sign-in or sign-out, a reset, or a provider's token being exchanged (its session is shown only once its
    // email has been checked) supersedes this read entirely.
    const superseded = () => generation.current !== mine || resetting.current || exchanging.current;
    if (superseded()) return;
    // The stored session's account is the last one seen: another account's session arriving later wipes its data.
    if (next.status === "offline" && next.userId && authEvents.current === events) lastAccount.current = next.userId;
    // A newer auth event decides what's shown; a signed-out answer still wipes (a refused refresh fires SIGNED_OUT
    // while it's read), unless a sign-in or a session has come since.
    if (authEvents.current === events) setState(next);
    if (next.status !== "signed-out") return;
    await inTurn(async () => {
      if (superseded() || lastAccount.current !== null) return;
      if (await wipeStorage()) return;
      if (superseded() || lastAccount.current !== null) return;
      setState({ status: "signed-out", cleanupFailed: true });
    });
  }, [client, inTurn, wipeStorage, storage, sessionKey]);

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      authEvents.current += 1;
      if (resetting.current || exchanging.current) return;
      if (event === "INITIAL_SESSION" && !session) {
        // Supabase also starts with no session when it couldn't refresh an expired one for want of a connection,
        // though it keeps it stored: the session is read again to tell that from signed out. (Outside this
        // callback: Supabase's advice is no auth calls inside it.)
        setTimeout(() => void retrySession(), 0);
        return;
      }
      setState(stateOf(session));
      const events = authEvents.current;
      const previous = lastAccount.current;
      if (!session || isEmailless(session)) {
        // No account is signed in: an emailless session (say, one whose ending failed, refreshed or read at launch)
        // counts as none, so retrySession's read of it isn't taken as superseded by a session, and does wipe.
        lastAccount.current = null;
        if (session) {
          // It replaced another account's session: nothing of that one's may stay, whatever that read does.
          if (previous !== null && accountData) void inTurn(() => accountData.wipe()).catch(() => undefined);
          // Shown as signed out (stateOf), and the session is read again, which wipes this phone's copy of it.
          setTimeout(() => void retrySession(), 0);
          return;
        }
        // Supabase ended the session itself (a refresh it refused, a stored session it found invalid): this phone's
        // copy of it and the account's data go too, as on a sign-out. A sign-out of ours wipes in its own turn.
        if (endingSession.current > 0) return;
        void inTurn(async () => {
          if (authEvents.current !== events || resetting.current) return;
          if (await wipeStorage()) return;
          if (authEvents.current !== events || resetting.current) return;
          setState({ status: "signed-out", cleanupFailed: true });
        }).catch(() => undefined);
        return;
      }
      noteAccount(session.user.id);
    });
    return () => data.subscription.unsubscribe();
  }, [client, retrySession, inTurn, wipeStorage, accountData, noteAccount]);

  // The launch: whose session is stored is read at once, and if Supabase has reported nothing by LAUNCH_WAIT_MS it shows
  // as offline. Its report then decides as ever: signed in, still offline, or refused (signed out, and wiped).
  useEffect(() => {
    if (!client || !storage || !sessionKey) return;
    const stored = storage.getItem(sessionKey).then(storedSessionAccount, () => null);
    let live = true;
    const timer = setTimeout(() => {
      void stored.then((account) => {
        if (!live || !account || authEvents.current > 0 || generation.current > 0) return;
        lastAccount.current = account;
        setState({ status: "offline", userId: account });
      });
    }, LAUNCH_WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, storage, sessionKey]);

  // Refresh tokens only while the app is in the foreground (Supabase's advice for React Native).
  useEffect(() => {
    if (!client) return;
    if (AppState.currentState === "active") void client.auth.startAutoRefresh();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void client.auth.startAutoRefresh();
      else void client.auth.stopAutoRefresh();
    });
    return () => {
      subscription.remove();
      void client.auth.stopAutoRefresh();
    };
  }, [client]);

  const requireClient = useCallback((): SupabaseClient => {
    if (!client) throw new Error("This build isn’t set up to sign in.");
    return client;
  }, [client]);

  // The token getAccessToken last handed out (the one a request, a deletion say, went with), and the sign-in or
  // sign-out generation it was read in: checkAccount asks about the account with it, never through a refresh.
  const lastIssued = useRef<{ token: string; generation: number } | null>(null);
  const [getAccessToken] = useState(() => {
    const read = createAccessTokenReader(async () => {
      if (!client) return { data: { session: null }, error: null };
      return client.auth.getSession();
    });
    return async (): Promise<string> => {
      const mine = generation.current;
      const token = await read();
      if (generation.current === mine) lastIssued.current = { token, generation: mine };
      return token;
    };
  });

  /**
   * The session on this phone now: null when there's none (or Supabase refused it), undefined when it couldn't
   * be read, including a refresh that couldn't reach Supabase (the session is still stored then).
   */
  const readSession = useCallback(async (): Promise<Session | null | undefined> => {
    try {
      const { data, error } = await requireClient().auth.getSession();
      if (data.session) return data.session;
      return error && isAuthRetryableFetchError(error) ? undefined : null;
    } catch {
      return undefined;
    }
  }, [requireClient]);

  const signIn = useCallback(
    (email: string, password: string) =>
      inTurn(async () => {
        generation.current += 1;
        const auth = requireClient().auth;
        const { error } = await auth.signInWithPassword({ email, password });
        throwIfError(error);
        // An earlier sign-out stopped the token refresh; it runs again now, while the app is in the foreground.
        if (AppState.currentState === "active") void auth.startAutoRefresh();
      }),
    [inTurn, requireClient],
  );

  // A sign-up, and the code that confirms it, can sign in: in turn, as a sign-in is.
  const signUp = useCallback(
    (email: string, password: string) =>
      inTurn(async () => {
        generation.current += 1;
        const { error } = await requireClient().auth.signUp({ email, password });
        throwIfError(error);
      }),
    [inTurn, requireClient],
  );

  const confirmSignUp = useCallback(
    (email: string, code: string) =>
      inTurn(async () => {
        generation.current += 1;
        const auth = requireClient().auth;
        const { error } = await auth.verifyOtp({ email, token: code.trim(), type: "signup" });
        throwIfError(error);
        if (AppState.currentState === "active") void auth.startAutoRefresh();
      }),
    [inTurn, requireClient],
  );

  const resendSignUpCode = useCallback(
    async (email: string) => {
      const { error } = await requireClient().auth.resend({ type: "signup", email });
      throwIfError(error);
    },
    [requireClient],
  );

  const requestPasswordReset = useCallback(
    async (email: string) => {
      const { error } = await requireClient().auth.resetPasswordForEmail(email);
      throwIfError(error);
    },
    [requireClient],
  );

  /**
   * Ends this phone's session with `scope`, wipes the storage, and shows signed out, unless it's been superseded.
   * `remaining` is the session still there (undefined when unknown or superseded); `cleanupFailed`, a failed wipe.
   * A session still there gets its token refresh back (while in the foreground), unless `keepRefreshStopped`.
   */
  const endSession = useCallback(
    async (
      scope: "local" | "global",
      mine: number,
      alsoWipe?: () => Promise<void>,
      keepRefreshStopped = false,
    ): Promise<{ remaining: Session | null | undefined; cleanupFailed: boolean }> => {
      const auth = requireClient().auth;
      await auth.stopAutoRefresh().catch(() => undefined);
      endingSession.current += 1;
      try {
        await auth.signOut({ scope });
      } catch {
        // Whether a session remains is read below.
      } finally {
        endingSession.current -= 1;
      }
      const superseded = { remaining: undefined, cleanupFailed: false };
      if (generation.current !== mine) return superseded;
      const remaining = await readSession();
      if (generation.current !== mine) return superseded;
      if (remaining === null) {
        // Gone from Supabase's storage: now make it unreadable for good (the key goes first).
        const cleanupFailed = !(await wipeStorage(alsoWipe));
        if (generation.current === mine) setState(cleanupFailed ? { status: "signed-out", cleanupFailed } : { status: "signed-out" });
        return { remaining, cleanupFailed };
      }
      if (!keepRefreshStopped && AppState.currentState === "active") void auth.startAutoRefresh();
      return { remaining, cleanupFailed: false };
    },
    [readSession, requireClient, wipeStorage],
  );

  const signOut = useCallback(
    (options?: SignOutOptions) =>
      inTurn(async () => {
        const mine = ++generation.current;
        // The door's wipe runs here, in the same queued operation, only once the session is confirmed gone.
        const { remaining, cleanupFailed } = await endSession("local", mine, options?.alsoWipe, options?.accountDeleted === true);
        if (cleanupFailed) throw new CleanupFailedError();
        if (options?.accountDeleted && remaining !== null && generation.current === mine) {
          // A deleted account's session that wouldn't go: its storage is wiped anyway (the key goes, so it can't be
          // read back), with the rest, and it's never shown again.
          const wiped = await wipeStorage(options.alsoWipe);
          if (generation.current === mine) setState(wiped ? { status: "signed-out" } : { status: "signed-out", cleanupFailed: true });
          if (!wiped) throw new CleanupFailedError();
          return;
        }
        if (remaining !== null && generation.current === mine) {
          // Still signed in (or unknown): the screen shows the session that's there, and the person is told.
          if (remaining) setState(stateOf(remaining));
          throw new SignOutFailedError();
        }
      }),
    [endSession, inTurn, wipeStorage],
  );

  /**
   * An emailless session a provider sign-in landed: ended on this phone, as a sign-out ends one, and tried once more
   * if that failed, its token refresh kept stopped throughout. Never shown (stateOf refuses it anywhere). If it's
   * still there after both, the storage is wiped anyway (the key goes, so it can't be read back): signed out, or,
   * when the wipe failed too, signed out with "Restart the app" (a restart reads it, refuses it and wipes again).
   * In turn only.
   */
  const endEmaillessSession = useCallback(async () => {
    let ended = await endSession("local", ++generation.current, undefined, true);
    if (ended.remaining !== null) ended = await endSession("local", ++generation.current, undefined, true);
    if (ended.remaining === null) return;
    const mine = generation.current;
    const wiped = await wipeStorage();
    if (generation.current === mine) setState(wiped ? { status: "signed-out" } : { status: "signed-out", cleanupFailed: true });
  }, [endSession, wipeStorage]);

  /**
   * The provider's sheet runs outside the queue, so an open sheet never holds up a sign-out or the 401 re-check;
   * the exchange with Supabase runs in turn, as a password sign-in does. The session it lands is shown only once its
   * email has been checked. The SDK is signed out of after, however it went (social-sign-in.ts endProviderSession).
   */
  const signInWithProvider = useCallback(
    async (provider: OAuthProvider, options?: ProviderSignInOptions): Promise<ProviderSignInResult> => {
      const auth = requireClient().auth;
      if (providerSignIn.current) return "cancelled";
      providerSignIn.current = true;
      /** Signed in, mid-reset, or not known (a stored session that couldn't be refreshed: said as no connection). */
      const signedIn = async (): Promise<boolean> => {
        if (resetting.current) return true;
        const existing = await readSession();
        if (existing === undefined) throw new SocialSignInError(provider, "offline");
        return existing !== null;
      };
      try {
        if (await signedIn()) return "already-signed-in";
        const result = await getProviderToken(provider);
        if (result.type === "cancelled") return "cancelled";
        const { token } = result;
        // An account with no email would be a dead end (the API needs a confirmed email, and there's no code to
        // send): refused before Supabase is asked, so no account is made.
        if (!token.email) throw new SocialSignInError(provider, "no-email");
        options?.onToken?.();
        return await inTurn(async (): Promise<ProviderSignInResult> => {
          // Another sign-in finished while the sheet was open: it stays, and this token is dropped.
          if (await signedIn()) return "already-signed-in";
          generation.current += 1;
          exchanging.current = true;
          try {
            const { data, error } = await auth.signInWithIdToken({
              provider,
              token: token.idToken,
              ...(token.nonce ? { nonce: token.nonce } : {}),
            });
            throwIfError(error);
            if (!data.session?.user.email) {
              // An older emailless account, found by its provider id: ended before it's ever shown (signed out, so
              // no account is the last one seen).
              await endEmaillessSession();
              lastAccount.current = null;
              throw new SocialSignInError(provider, "no-email");
            }
            // Supabase's SIGNED_IN for it was ignored while exchanging: the account change is noted here instead.
            noteAccount(data.session.user.id);
            setState(stateOf(data.session));
          } finally {
            exchanging.current = false;
          }
          if (AppState.currentState === "active") void auth.startAutoRefresh();
          return "signed-in";
        });
      } finally {
        try {
          await endProviderSession(provider);
        } finally {
          // Only now: a new tap can't start while the SDK is still being signed out of.
          providerSignIn.current = false;
        }
      }
    },
    [endEmaillessSession, inTurn, noteAccount, readSession, requireClient],
  );

  /** Ends a checked reset code's session, if there is one: run only in turn (inside a queued operation). */
  const endRecovery = useCallback(async () => {
    if (!recovery.current) return;
    recovery.current = null;
    const mine = ++generation.current;
    try {
      // The web ends a reset's session everywhere (its default sign-out); a stale copy here is wiped either way, so
      // this last wipe is what says whether the phone is clear.
      const { remaining } = await endSession("global", mine);
      // A session still there (or unknown) means Supabase didn't end the code's session: said on its own, apart
      // from a failed wipe of this phone.
      const resetSessionKept = remaining !== null;
      const cleanupFailed = !(await wipeStorage());
      if (generation.current !== mine) return;
      setState({
        status: "signed-out",
        ...(cleanupFailed ? { cleanupFailed } : {}),
        ...(resetSessionKept ? { resetSessionKept } : {}),
      });
    } finally {
      resetting.current = false;
    }
  }, [endSession, wipeStorage]);

  const confirmPasswordReset = useCallback(
    (email: string, code: string, newPassword: string) => {
      // Owned from the call, so leaving the screen after it (even before it runs) is seen.
      const mine = {};
      resetOwner.current = mine;
      const departed = () => resetOwner.current !== mine;
      return inTurn(async () => {
        const auth = requireClient().auth;
        if (recovery.current?.email !== email) {
          await endRecovery();
          // The screen left before the code was checked: it never is (its own ending is queued after this).
          if (departed()) throw new ResetEndedError();
          resetting.current = true;
          let verified: Awaited<ReturnType<typeof auth.verifyOtp>>;
          try {
            verified = await auth.verifyOtp({ email, token: code.trim(), type: "recovery" });
          } catch (error) {
            // It threw (say, storing the session failed): a code's session may be partly stored, so it's ended as
            // a left reset's is (a global sign-out, then a wipe, the reset flag cleared), and the error goes on.
            recovery.current = { email };
            await endRecovery();
            throw error;
          }
          if (verified.error) {
            resetting.current = false;
            throw verified.error;
          }
          recovery.current = { email };
          if (departed()) {
            await endRecovery();
            throw new ResetEndedError();
          }
        } else if (departed()) {
          throw new ResetEndedError();
        }
        const updated = await auth.updateUser({ password: newPassword });
        if (updated.error) {
          // Kept for a retry only while the screen is there to retry from.
          if (!keepsRecovery(updated.error) || departed()) await endRecovery();
          throw updated.error;
        }
        await endRecovery();
      });
    },
    [endRecovery, inTurn, requireClient],
  );

  /** The screen ends the reset (it closed, or "Send a new code"): also one asked for but not yet run, or still out. */
  const endPasswordReset = useCallback(() => {
    resetOwner.current = null;
    return inTurn(endRecovery);
  }, [endRecovery, inTurn]);

  // In turn, the refresh included: the refresh can store a rotated session, so a sign-out or sign-in asked for
  // meanwhile runs after it rather than under it.
  const recheckSession = useCallback(
    () =>
      inTurn(async (): Promise<SessionCheck> => {
        const auth = requireClient().auth;
        let result: Awaited<ReturnType<typeof auth.refreshSession>>;
        try {
          result = await auth.refreshSession();
        } catch {
          return "offline";
        }
        if (result.data.session) return "signed-in";
        if (result.error && isAuthRetryableFetchError(result.error)) return "offline";
        // Supabase refused the session (or there's none): it's over, so this phone's copy goes too.
        const { remaining } = await endSession("local", ++generation.current);
        return remaining === null ? "signed-out" : "offline";
      }),
    [endSession, inTurn, requireClient],
  );

  /** The app's signed-in session, to re-authenticate: a ReauthError when there's none, or it can't be read. */
  const signedInSession = useCallback(async (): Promise<{ session: Session; email: string }> => {
    const current = await readSession();
    if (current === undefined) throw new ReauthError("offline");
    const email = current?.user.email;
    if (!current || !email) throw new ReauthError("signed-out");
    return { session: current, email };
  }, [readSession]);

  const requireReauthClient = useCallback((): SupabaseClient => {
    if (!reauthClient) throw new Error("This build isn’t set up to sign in.");
    return reauthClient();
  }, [reauthClient]);

  // In turn, so it's checked against a settled session (never one a sign-out or sign-in is halfway through). The
  // app's session isn't touched: no generation bump, nothing stored.
  const reauthenticate = useCallback(
    (password: string) =>
      inTurn(async (): Promise<Reauthentication> => {
        const { session: expected, email } = await signedInSession();
        const client = requireReauthClient();
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        throwIfError(error);
        return confirmedAs(client, data.session, expected);
      }),
    [inTurn, requireReauthClient, signedInSession],
  );

  const reauthenticateWithProvider = useCallback(
    async (provider: OAuthProvider, options?: ProviderSignInOptions): Promise<Reauthentication | "cancelled"> => {
      if (providerSignIn.current) return "cancelled";
      providerSignIn.current = true;
      try {
        const { session: expected, email } = await signedInSession();
        const result = await getProviderToken(provider);
        if (result.type === "cancelled") return "cancelled";
        const { token } = result;
        // Another address can't be this account (Supabase would sign it up, or in, as someone else): refused here,
        // before Supabase is asked. An Apple ID that shared no email can't be this account either.
        checkProviderToken(token, provider, { email, identities: expected.user.identities });
        options?.onToken?.();
        return await inTurn(async () => {
          // The app's account changed (or signed out) while the sheet was open: this token isn't for it any more.
          const { session: current } = await signedInSession();
          if (current.user.id !== expected.user.id) throw new ReauthError("signed-out");
          const client = requireReauthClient();
          const { data, error } = await client.auth.signInWithIdToken({
            provider,
            token: token.idToken,
            ...(token.nonce ? { nonce: token.nonce } : {}),
          });
          throwIfError(error);
          return confirmedAs(client, data.session, current, token.authorizationCode);
        });
      } finally {
        try {
          await endProviderSession(provider);
        } finally {
          providerSignIn.current = false;
        }
      }
    },
    [inTurn, requireReauthClient, signedInSession],
  );

  const checkAccount = useCallback(
    () =>
      inTurn(async (): Promise<AccountCheck> => {
        // The token the deletion went with, as it's in memory: reading the session could refresh it first, and a
        // refresh for a deleted account fails (Supabase then ends the session), which would read as signed out where
        // Supabase Auth would say "no such user". Only without one (none handed out since this sign-in) is it read.
        const issued = lastIssued.current;
        let token: string;
        if (issued && issued.generation === generation.current) {
          token = issued.token;
        } else {
          const current = await readSession();
          if (current === undefined) return "unknown";
          if (current === null) return "signed-out";
          token = current.access_token;
        }
        const check = await checkAccountWith(requireClient(), token);
        if (check === "signed-out") await endSession("local", ++generation.current);
        return check;
      }),
    [endSession, inTurn, readSession, requireClient],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signIn,
      signInWithProvider,
      signUp,
      confirmSignUp,
      resendSignUpCode,
      requestPasswordReset,
      confirmPasswordReset,
      endPasswordReset,
      signOut,
      recheckSession,
      retrySession,
      getAccessToken,
      reauthenticate,
      reauthenticateWithProvider,
      checkAccount,
    }),
    [
      state,
      signIn,
      signInWithProvider,
      signUp,
      confirmSignUp,
      resendSignUpCode,
      requestPasswordReset,
      confirmPasswordReset,
      endPasswordReset,
      signOut,
      recheckSession,
      retrySession,
      getAccessToken,
      reauthenticate,
      reauthenticateWithProvider,
      checkAccount,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
