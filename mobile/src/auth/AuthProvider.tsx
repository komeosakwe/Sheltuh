import { isAuthApiError, isAuthRetryableFetchError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { appEnv, envProblems } from "~/config/env";
import { deviceSessionStorage } from "./device-storage";
import type { EncryptedStorage } from "./encrypted-storage";
import { createAccessTokenReader } from "./session-token";
import { authStorageKey, createAuthClient } from "./supabase";
import { deviceAccountData } from "./account-data";

export type AuthState =
  /** The build is missing its public env: nothing can sign in. */
  | { status: "unconfigured"; problems: string[] }
  | { status: "loading" }
  /**
   * A session is stored on this phone, but Supabase couldn't be reached to refresh it (say, an expired session at
   * a launch without a connection): not signed out, and nothing is wiped. A refresh that works signs back in.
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
  | { status: "signed-in"; userId: string; email: string | undefined; isAdmin: boolean; emailConfirmed: boolean };

/**
 * The account whose data on this phone may be shown: the signed-in one, or a stored session's that couldn't be
 * refreshed (offline); null otherwise.
 */
export function accountOf(state: AuthState): string | null {
  if (state.status === "signed-in") return state.userId;
  if (state.status === "offline") return state.userId ?? null;
  return null;
}

/** The account of a session as supabase-js stores it (JSON with `user.id`), or null when it isn't one. */
export function storedSessionAccount(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const user: unknown = Reflect.get(parsed, "user");
    if (typeof user !== "object" || user === null) return null;
    const id: unknown = Reflect.get(user, "id");
    return typeof id === "string" && id.length > 0 ? id : null;
  } catch {
    return null;
  }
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
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth is used outside AuthProvider.");
  return value;
}

function stateOf(session: Session | null): AuthState {
  if (!session) return { status: "signed-out" };
  return {
    status: "signed-in",
    userId: session.user.id,
    email: session.user.email,
    // As the web's AuthContext: the API decides what an admin may do; this only picks what to ask it for.
    isAdmin: session.user.app_metadata?.role === "admin",
    emailConfirmed: Boolean(session.user.email_confirmed_at),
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
}

function createBackend(): Backend | { problems: string[] } {
  const problems = envProblems(appEnv);
  if (problems.length > 0 || !appEnv.supabaseUrl || !appEnv.supabasePublishableKey) return { problems };
  const storage = deviceSessionStorage();
  return {
    client: createAuthClient(appEnv.supabaseUrl, appEnv.supabasePublishableKey, storage),
    storage,
    accountData: deviceAccountData(),
    sessionKey: authStorageKey(appEnv.supabaseUrl),
  };
}

export function AuthProvider({ children, backend: given }: { children: ReactNode; backend?: Backend }) {
  const [backend] = useState(() => given ?? createBackend());
  const client = "client" in backend ? backend.client : null;
  const storage = "storage" in backend ? backend.storage : null;
  const accountData = "storage" in backend ? backend.accountData : undefined;
  const sessionKey = "storage" in backend ? backend.sessionKey : undefined;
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
    if (generation.current !== mine || resetting.current) return;
    // The stored session's account is the last one seen: another account's session arriving later wipes its data.
    if (next.status === "offline" && next.userId && authEvents.current === events) lastAccount.current = next.userId;
    // A newer auth event decides what's shown; a signed-out answer still wipes (a refused refresh fires SIGNED_OUT
    // while it's read), unless a sign-in or a session has come since.
    if (authEvents.current === events) setState(next);
    if (next.status !== "signed-out") return;
    const superseded = () => generation.current !== mine || resetting.current || lastAccount.current !== null;
    await inTurn(async () => {
      if (superseded()) return;
      if (await wipeStorage()) return;
      if (superseded()) return;
      setState({ status: "signed-out", cleanupFailed: true });
    });
  }, [client, inTurn, wipeStorage, storage, sessionKey]);

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      authEvents.current += 1;
      if (resetting.current) return;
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
      if (!session) {
        lastAccount.current = null;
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
      const account = session.user.id;
      if (account === previous) return;
      lastAccount.current = account;
      // Another account than the last: nothing of the last one's may show for it.
      if (previous !== null && accountData) void inTurn(() => accountData.wipe()).catch(() => undefined);
    });
    return () => data.subscription.unsubscribe();
  }, [client, retrySession, inTurn, wipeStorage, accountData]);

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

  const [getAccessToken] = useState(() =>
    createAccessTokenReader(async () => {
      if (!client) return { data: { session: null }, error: null };
      return client.auth.getSession();
    }),
  );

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
   */
  const endSession = useCallback(
    async (
      scope: "local" | "global",
      mine: number,
      alsoWipe?: () => Promise<void>,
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
      if (AppState.currentState === "active") void auth.startAutoRefresh();
      return { remaining, cleanupFailed: false };
    },
    [readSession, requireClient, wipeStorage],
  );

  const signOut = useCallback(
    (options?: SignOutOptions) =>
      inTurn(async () => {
        const mine = ++generation.current;
        // The door's wipe runs here, in the same queued operation, only once the session is confirmed gone.
        const { remaining, cleanupFailed } = await endSession("local", mine, options?.alsoWipe);
        if (cleanupFailed) throw new CleanupFailedError();
        if (remaining !== null && generation.current === mine) {
          // Still signed in (or unknown): the screen shows the session that's there, and the person is told.
          if (remaining) setState(stateOf(remaining));
          throw new SignOutFailedError();
        }
      }),
    [endSession, inTurn],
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

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signIn,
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
    }),
    [state, signIn, signUp, confirmSignUp, resendSignUpCode, requestPasswordReset, confirmPasswordReset, endPasswordReset, signOut, recheckSession, retrySession, getAccessToken],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
