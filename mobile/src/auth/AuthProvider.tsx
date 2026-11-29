import type { Session, SupabaseClient } from "@supabase/supabase-js";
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

export interface AuthContextValue {
  state: AuthState;
  signIn(email: string, password: string): Promise<void>;
  /** Emails a reset code (no link: the code is typed into the app, as on the web). */
  requestPasswordReset(email: string): Promise<void>;
  /** Checks the code, sets the new password, then signs out so the person signs in with it. */
  confirmPasswordReset(email: string, code: string, newPassword: string): Promise<void>;
  /** Ends this phone's session only (other door phones on the same login stay signed in) and wipes its storage. */
  signOut(): Promise<void>;
  /** A currently valid access token, read fresh per request; SignedOutError without a session. */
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
  const [state, setState] = useState<AuthState>(() =>
    "problems" in backend ? { status: "unconfigured", problems: backend.problems } : { status: "loading" },
  );
  // While a reset code is being used, its short-lived session isn't a sign-in: the reset screen stays put.
  const resetting = useRef(false);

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
      if (!client) return null;
      const { data } = await client.auth.getSession();
      return data.session;
    }),
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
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

  const signOut = useCallback(async () => {
    const auth = requireClient().auth;
    try {
      // "local": the shared door login stays signed in on the other phones.
      await auth.signOut({ scope: "local" });
    } finally {
      if ("storage" in backend) await backend.storage.wipe();
      setState({ status: "signed-out" });
    }
  }, [backend, requireClient]);

  const confirmPasswordReset = useCallback(
    async (email: string, code: string, newPassword: string) => {
      const auth = requireClient().auth;
      resetting.current = true;
      try {
        const verified = await auth.verifyOtp({ email, token: code.trim(), type: "recovery" });
        throwIfError(verified.error);
        try {
          const updated = await auth.updateUser({ password: newPassword });
          throwIfError(updated.error);
        } finally {
          // Either way the recovery session ends here: they sign in with the new password (or ask for a new code).
          await auth.signOut({ scope: "local" }).catch(() => undefined);
          if ("storage" in backend) await backend.storage.wipe();
        }
      } finally {
        resetting.current = false;
        setState({ status: "signed-out" });
      }
    },
    [backend, requireClient],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ state, signIn, requestPasswordReset, confirmPasswordReset, signOut, getAccessToken }),
    [state, signIn, requestPasswordReset, confirmPasswordReset, signOut, getAccessToken],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
