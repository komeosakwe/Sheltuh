import { isAuthApiError, isAuthRetryableFetchError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { appEnv, envProblems } from "~/config/env";
import { deviceSessionStorage } from "./device-storage";
import type { EncryptedStorage } from "./encrypted-storage";
import { createAccessTokenReader } from "./session-token";
import { createAuthClient } from "./supabase";

export type AuthState =
  /** The build is missing its public env: nothing can sign in. */
  | { status: "unconfigured"; problems: string[] }
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "signed-in"; userId: string; email: string | undefined; isAdmin: boolean };

/** Sign out didn't happen: the session is still on this phone (the screen still shows it). */
export class SignOutFailedError extends Error {
  constructor() {
    super("Couldn’t sign out. Check your connection, then try again.");
    this.name = "SignOutFailedError";
  }
}

/** What re-checking the session after the API's 401 found. */
export type SessionCheck = "signed-in" | "signed-out" | "offline";

export interface AuthContextValue {
  state: AuthState;
  signIn(email: string, password: string): Promise<void>;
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
   * Rejects with SignOutFailedError when the session is still there.
   */
  signOut(): Promise<void>;
  /**
   * After the API answered 401: refreshes the session. "signed-out" only when Supabase refused it (then this
   * phone's copy is ended); "offline" when Supabase couldn't be reached; never a sign-out on a session that may
   * still be good.
   */
  recheckSession(): Promise<SessionCheck>;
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

interface Backend {
  client: SupabaseClient;
  storage: EncryptedStorage;
}

function createBackend(): Backend | { problems: string[] } {
  const problems = envProblems(appEnv);
  if (problems.length > 0 || !appEnv.supabaseUrl || !appEnv.supabasePublishableKey) return { problems };
  const storage = deviceSessionStorage();
  return { client: createAuthClient(appEnv.supabaseUrl, appEnv.supabasePublishableKey, storage), storage };
}

export function AuthProvider({ children, backend: given }: { children: ReactNode; backend?: Backend }) {
  const [backend] = useState(() => given ?? createBackend());
  const client = "client" in backend ? backend.client : null;
  const storage = "storage" in backend ? backend.storage : null;
  const [state, setState] = useState<AuthState>(() =>
    "problems" in backend ? { status: "unconfigured", problems: backend.problems } : { status: "loading" },
  );
  // While a reset code's session exists it isn't a sign-in: the reset screen stays put.
  const resetting = useRef(false);
  const recovery = useRef<{ email: string } | null>(null);
  // Bumped by every sign-in and sign-out: a slower sign-out that finishes after a newer sign-in began must not
  // wipe that sign-in's session or show it as signed out.
  const generation = useRef(0);

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      if (resetting.current) return;
      setState(stateOf(session));
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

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

  /** The session on this phone now, or undefined when it couldn't be read. */
  const readSession = useCallback(async (): Promise<Session | null | undefined> => {
    try {
      return (await requireClient().auth.getSession()).data.session;
    } catch {
      return undefined;
    }
  }, [requireClient]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      generation.current += 1;
      const { error } = await requireClient().auth.signInWithPassword({ email, password });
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

  /** Ends this phone's session with `scope`, wipes the storage, and shows signed out, unless it's been superseded. */
  const endSession = useCallback(
    async (scope: "local" | "global", mine: number): Promise<Session | null | undefined> => {
      const auth = requireClient().auth;
      await auth.stopAutoRefresh().catch(() => undefined);
      try {
        await auth.signOut({ scope });
      } catch {
        // Whether a session remains is read below.
      }
      if (generation.current !== mine) return undefined;
      const remaining = await readSession();
      if (generation.current !== mine) return undefined;
      if (remaining === null) {
        // Gone from Supabase's storage: now make it unreadable for good (the key goes first).
        await storage?.wipe().catch(() => undefined);
        if (generation.current === mine) setState({ status: "signed-out" });
      } else if (AppState.currentState === "active") {
        void auth.startAutoRefresh();
      }
      return remaining;
    },
    [readSession, requireClient, storage],
  );

  const signOut = useCallback(async () => {
    const mine = ++generation.current;
    const remaining = await endSession("local", mine);
    if (remaining !== null && generation.current === mine) {
      // Still signed in (or unknown): the screen shows the session that's there, and the person is told.
      if (remaining) setState(stateOf(remaining));
      throw new SignOutFailedError();
    }
  }, [endSession]);

  const endRecovery = useCallback(async () => {
    if (!recovery.current) return;
    recovery.current = null;
    // The web ends a reset's session everywhere (its default sign-out); a stale copy here is wiped either way.
    await endSession("global", ++generation.current);
    await storage?.wipe().catch(() => undefined);
    resetting.current = false;
    setState({ status: "signed-out" });
  }, [endSession, storage]);

  const confirmPasswordReset = useCallback(
    async (email: string, code: string, newPassword: string) => {
      const auth = requireClient().auth;
      if (recovery.current?.email !== email) {
        await endRecovery();
        resetting.current = true;
        const verified = await auth.verifyOtp({ email, token: code.trim(), type: "recovery" });
        if (verified.error) {
          resetting.current = false;
          throw verified.error;
        }
        recovery.current = { email };
      }
      const updated = await auth.updateUser({ password: newPassword });
      if (updated.error) {
        if (!keepsRecovery(updated.error)) await endRecovery();
        throw updated.error;
      }
      await endRecovery();
    },
    [endRecovery, requireClient],
  );

  const recheckSession = useCallback(async (): Promise<SessionCheck> => {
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
    const remaining = await endSession("local", ++generation.current);
    return remaining === null ? "signed-out" : "offline";
  }, [endSession, requireClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signIn,
      requestPasswordReset,
      confirmPasswordReset,
      endPasswordReset: endRecovery,
      signOut,
      recheckSession,
      getAccessToken,
    }),
    [state, signIn, requestPasswordReset, confirmPasswordReset, endRecovery, signOut, recheckSession, getAccessToken],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
