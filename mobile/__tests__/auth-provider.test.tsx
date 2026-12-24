import { createHash } from "node:crypto";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";
import { act, render, screen, waitFor } from "@testing-library/react-native";
import * as AppleAuthentication from "expo-apple-authentication";
import { useEffect } from "react";
import { AppState, Platform, Text, type AppStateStatus } from "react-native";
import { accountOf, AuthProvider, CleanupFailedError, LAUNCH_WAIT_MS, ResetEndedError, SignOutFailedError, useAuth, type AuthContextValue } from "~/auth/AuthProvider";
import type { EncryptedStorage } from "~/auth/encrypted-storage";
import { SocialSignInError } from "~/auth/social-sign-in";
import { authStorageKey, createAuthClient } from "~/auth/supabase";
import { appleCredential, coded, idToken } from "./social-mocks";

// Native Google and Apple sign-in: the providers' SDKs mocked per call (__tests__/social-sign-in.test.ts covers them
// in detail), the build set up for both.
jest.mock("expo-apple-authentication", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").appleAuthenticationMock());
jest.mock("expo-crypto", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").expoCryptoMock());
jest.mock("@react-native-google-signin/google-signin", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").googleSignInMock());
jest.mock("~/auth/google-sign-in-module", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").googleLoaderMock());
jest.mock("~/config/env", () => ({
  ...jest.requireActual("~/config/env"),
  socialSignInEnv: {
    authProviders: "google,apple",
    googleWebClientId: "123456789012-webclient0abc.apps.googleusercontent.com",
    googleIosClientId: "123456789012-iosclient0def.apps.googleusercontent.com",
  },
}));
const apple = jest.mocked(AppleAuthentication);
const google = jest.mocked(GoogleSignin);

type Listener = (event: string, session: Session | null) => void;

/**
 * A session signed in through a provider: its email (none for an emailless account, confirmed otherwise: Supabase
 * takes the provider's verified email as confirmed) and app_metadata.providers.
 */
function providerSession(email: string | undefined, providers: string[]): Session {
  const base = session();
  const confirmed = email ? { email_confirmed_at: "2026-12-01T00:00:00Z" } : {};
  return { ...base, user: { ...base.user, id: "user-2", email, ...confirmed, app_metadata: { provider: providers[0], providers } } };
}

/** A promise and the functions that settle it, for a step that stays open until the test says. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
type Result = { data: object; error: Error | null };

function session(role?: string): Session {
  return {
    access_token: "access",
    refresh_token: "refresh",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: "user-1", email: "door@example.com", app_metadata: role ? { role } : {}, user_metadata: {}, aud: "authenticated", created_at: "" },
  };
}

/** Where Supabase keeps the session in the fake's storage. */
const SESSION_KEY = "sb-project-auth-token";

/**
 * Supabase's auth, faked: it tells listeners about sign-ins and sign-outs as the real one does, and keeps the
 * session in the (in-memory) storage, as the real one does in the phone's.
 */
function fakeBackend() {
  const listeners: Listener[] = [];
  const calls: string[] = [];
  const stored = new Map<string, string>();
  let current: Session | null = null;
  const emit = (event: string, next: Session | null) => {
    current = next;
    for (const listener of listeners) listener(event, next);
  };
  const ok = async (): Promise<Result> => ({ data: {}, error: null });
  const auth = {
    onAuthStateChange: jest.fn((listener: Listener) => {
      listeners.push(listener);
      queueMicrotask(() => listener("INITIAL_SESSION", current));
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    }),
    startAutoRefresh: jest.fn(async () => undefined),
    stopAutoRefresh: jest.fn(async () => {
      calls.push("stopAutoRefresh");
    }),
    getSession: jest.fn(async (): Promise<{ data: { session: Session | null }; error: Error | null }> => ({ data: { session: current }, error: null })),
    signInWithPassword: jest.fn(async (): Promise<Result> => {
      stored.set(SESSION_KEY, "the new session");
      emit("SIGNED_IN", session("admin"));
      return { data: {}, error: null };
    }),
    signOut: jest.fn(async (_options: { scope: string }): Promise<{ error: Error | null }> => {
      calls.push("signOut");
      stored.delete(SESSION_KEY);
      emit("SIGNED_OUT", null);
      return { error: null };
    }),
    resetPasswordForEmail: jest.fn(ok),
    // With email confirmation on, as the project has it: no session until the code is confirmed.
    signUp: jest.fn(ok),
    resend: jest.fn(ok),
    verifyOtp: jest.fn(async (): Promise<Result> => {
      stored.set(SESSION_KEY, "the reset code's session");
      emit("SIGNED_IN", session());
      return { data: {}, error: null };
    }),
    updateUser: jest.fn(ok),
    // As Supabase's: a provider sign-in, the account's email as the token's (an Apple account with none has none).
    signInWithIdToken: jest.fn(
      async (_credentials: { provider: string; token: string; nonce?: string }): Promise<{ data: { session: Session | null }; error: Error | null }> => {
        const next = providerSession("fan@example.com", ["apple"]);
        stored.set(SESSION_KEY, "the provider's session");
        emit("SIGNED_IN", next);
        return { data: { session: next }, error: null };
      },
    ),
    refreshSession: jest.fn(async (): Promise<{ data: { session: Session | null }; error: Error | null }> => ({
      data: { session: current },
      error: null,
    })),
    // As Supabase's with a token: the account behind it (no refresh, nothing stored).
    getUser: jest.fn(async (_jwt?: string): Promise<{ data: { user: User | null }; error: Error | null }> => ({
      data: { user: current?.user ?? null },
      error: null,
    })),
  };
  const wipe = jest.fn(async (): Promise<void> => {
    stored.clear();
  });
  const storage: EncryptedStorage = {
    getItem: jest.fn(async (name: string) => stored.get(name) ?? null),
    setItem: jest.fn(async (name: string, value: string) => {
      stored.set(name, value);
    }),
    removeItem: jest.fn(async (name: string) => {
      stored.delete(name);
    }),
    wipe,
  };
  return { auth, storage, stored, wipe, calls, emit, backend: { client: { auth } as unknown as SupabaseClient, storage, sessionKey: SESSION_KEY } };
}

let auth: AuthContextValue;
/** Every state the provider rendered, in order. */
const seen: string[] = [];
function Probe() {
  const value = useAuth();
  useEffect(() => {
    auth = value;
    seen.push(value.state.status);
  });
  const { state } = value;
  if (state.status === "signed-in") return <Text>{`in:${state.isAdmin ? "admin" : "organiser"}`}</Text>;
  if (state.status !== "signed-out") return <Text>{state.status}</Text>;
  const flags = [state.cleanupFailed ? "cleanup-failed" : "", state.resetSessionKept ? "reset-session-kept" : ""].filter(Boolean);
  return <Text>{["signed-out", ...flags].join(":")}</Text>;
}

/** `fn`'s result, run inside one awaited act(). */
async function inAct<T>(fn: () => Promise<T>): Promise<T | undefined> {
  const box: { value?: T } = {};
  await act(async () => {
    box.value = await fn();
  });
  return box.value;
}

async function mount(fake: ReturnType<typeof fakeBackend>) {
  await render(
    <AuthProvider backend={fake.backend}>
      <Probe />
    </AuthProvider>,
  );
  await screen.findByText("signed-out");
  // The launch's own wipe (signed out at launch: nothing of an earlier session may be left).
  await waitFor(() => expect(fake.wipe).toHaveBeenCalledTimes(1));
  fake.wipe.mockClear();
  seen.length = 0;
}

describe("AuthProvider", () => {
  let appStateListener: ((state: AppStateStatus) => void) | undefined;
  beforeEach(() => {
    seen.length = 0;
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      appStateListener = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
  });
  afterEach(() => jest.restoreAllMocks());

  describe("sign-in and sign-out", () => {
    it("signs in, reads the admin role, and signs out this phone only, wiping its storage", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(screen.getByText("in:admin")).toBeTruthy();
      await expect(auth.getAccessToken()).resolves.toBe("access");

      await act(() => auth.signOut());
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(fake.calls).toEqual(["stopAutoRefresh", "signOut"]);
      expect(fake.storage.wipe).toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
      await expect(auth.getAccessToken()).rejects.toMatchObject({ name: "SignedOutError" });
    });

    it("says whether the account's email is confirmed (Supabase's email_confirmed_at)", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(async () => fake.emit("SIGNED_IN", session()));
      expect(auth.state).toMatchObject({ status: "signed-in", emailConfirmed: false });
      const confirmed = session();
      await act(async () => fake.emit("USER_UPDATED", { ...confirmed, user: { ...confirmed.user, email_confirmed_at: "2026-12-01T00:00:00Z" } }));
      expect(auth.state).toMatchObject({ status: "signed-in", emailConfirmed: true });
    });

    it("wipes the account's own data on this phone (the Tickets cache) with the session, whichever way it ends", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      await screen.findByText("signed-out");
      // The launch's wipe (no session) takes it too.
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(1));
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(accountData.wipe).toHaveBeenCalledTimes(1);
      await act(() => auth.signOut());
      expect(accountData.wipe).toHaveBeenCalledTimes(2);
      expect(fake.storage.wipe).toHaveBeenCalled();
    });

    it("wipes the session storage and the account's data when Supabase ends the session itself (a refused refresh)", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      await screen.findByText("signed-out");
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(1));
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.wipe.mockClear();
      await act(async () => fake.emit("SIGNED_OUT", null));
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(2));
      expect(fake.wipe).toHaveBeenCalledTimes(1);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("says the phone couldn't clear its data when a wipe after Supabase's own SIGNED_OUT fails", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.wipe.mockRejectedValueOnce(new Error("keychain unavailable"));
      await act(async () => fake.emit("SIGNED_OUT", null));
      expect(await screen.findByText("signed-out:cleanup-failed")).toBeTruthy();
    });

    it("still wipes when Supabase refuses the stored session while it's read again (SIGNED_OUT during getSession)", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      fake.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      expect(await screen.findByText("offline")).toBeTruthy();
      expect(accountData.wipe).not.toHaveBeenCalled();
      fake.wipe.mockClear();
      fake.auth.getSession.mockImplementationOnce(async () => {
        fake.emit("SIGNED_OUT", null);
        return { data: { session: null }, error: null };
      });
      await act(() => auth.retrySession());
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalled());
      expect(fake.wipe).toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("wipes the last account's data when another account's session arrives", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      await screen.findByText("signed-out");
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(1));
      await act(() => auth.signIn("door@example.com", "Secret123"));
      await act(async () => fake.emit("TOKEN_REFRESHED", session("admin")));
      expect(accountData.wipe).toHaveBeenCalledTimes(1);
      const other = session();
      await act(async () => fake.emit("SIGNED_IN", { ...other, user: { ...other.user, id: "user-2" } }));
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(2));
      expect(auth.state).toMatchObject({ status: "signed-in", userId: "user-2" });
    });

    it("offline, knows whose session is stored from Supabase's own copy, and wipes when another account's arrives", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      fake.stored.set(SESSION_KEY, JSON.stringify({ access_token: "expired", user: { id: "user-1", email: "door@example.com" } }));
      fake.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      expect(await screen.findByText("offline")).toBeTruthy();
      expect(auth.state).toEqual({ status: "offline", userId: "user-1" });
      expect(accountOf(auth.state)).toBe("user-1");
      // The same account's session coming back keeps its data; another account's wipes it.
      await act(async () => fake.emit("SIGNED_IN", session()));
      expect(accountData.wipe).not.toHaveBeenCalled();
      const other = session();
      await act(async () => fake.emit("SIGNED_IN", { ...other, user: { ...other.user, id: "user-2" } }));
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(1));
    });

    it("offline with a stored emailless session, knows no account (it's never the remembered one)", async () => {
      const fake = fakeBackend();
      fake.stored.set(SESSION_KEY, JSON.stringify({ access_token: "expired", user: { id: "user-1" } }));
      fake.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
      await render(
        <AuthProvider backend={fake.backend}>
          <Probe />
        </AuthProvider>,
      );
      expect(await screen.findByText("offline")).toBeTruthy();
      expect(auth.state).toEqual({ status: "offline" });
      expect(accountOf(auth.state)).toBeNull();
    });

    it("offline with a stored session it can't read, knows no account", async () => {
      const fake = fakeBackend();
      fake.stored.set(SESSION_KEY, "not a session");
      fake.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
      await render(
        <AuthProvider backend={fake.backend}>
          <Probe />
        </AuthProvider>,
      );
      expect(await screen.findByText("offline")).toBeTruthy();
      expect(auth.state).toEqual({ status: "offline" });
    });

    it("stores the session under supabase-js's own default name", () => {
      expect(authStorageKey("https://abcd1234.supabase.co")).toBe("sb-abcd1234-auth-token");
    });

    it("says the phone couldn't clear its data when the Tickets cache's wipe fails", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      await screen.findByText("signed-out");
      await act(() => auth.signIn("door@example.com", "Secret123"));
      accountData.wipe.mockRejectedValueOnce(new Error("disk"));
      await act(async () => {
        await expect(auth.signOut()).rejects.toBeInstanceOf(CleanupFailedError);
      });
      expect(screen.getByText("signed-out:cleanup-failed")).toBeTruthy();
    });

    it("says so, and stays signed in, when the session is still there after signing out", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
      await act(() => expect(auth.signOut()).rejects.toBeInstanceOf(SignOutFailedError));
      expect(fake.storage.wipe).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
      await expect(auth.getAccessToken()).resolves.toBe("access");
    });

    it("stays signed in, wiping nothing, when the session after signing out couldn't be read offline", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      // The sign-out didn't remove it, and reading it back needed a refresh that couldn't reach Supabase.
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthRetryableFetchError("Failed to fetch", 0) }));
      fake.auth.getSession.mockImplementationOnce(async () => ({ data: { session: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) }));
      await act(() => expect(auth.signOut()).rejects.toBeInstanceOf(SignOutFailedError));
      expect(fake.wipe).not.toHaveBeenCalled();
      await expect(fake.storage.getItem(SESSION_KEY)).resolves.toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("checks the account with the token last handed out, never reading (and so refreshing) the session", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      await expect(auth.getAccessToken()).resolves.toBe("access");
      // A read now would refresh it (and a refresh for a deleted account fails): it isn't read.
      fake.auth.getSession.mockClear();
      fake.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("User from sub claim in JWT does not exist", 403, "user_not_found") });
      expect(await inAct(() => auth.checkAccount())).toBe("deleted");
      expect(fake.auth.getUser).toHaveBeenLastCalledWith("access");
      expect(fake.auth.getSession).not.toHaveBeenCalled();
      // After a sign-out and a new sign-in, the old token isn't this session's: the session is read.
      await act(() => auth.signOut());
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.auth.getSession.mockClear();
      expect(await inAct(() => auth.checkAccount())).toBe("exists");
      expect(fake.auth.getSession).toHaveBeenCalled();
    });

    it("after a deletion, wipes this phone and shows signed out even when Supabase's sign-out leaves the session", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      const alsoWipe = jest.fn(async () => undefined);
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
      fake.auth.startAutoRefresh.mockClear();
      await act(() => auth.signOut({ alsoWipe, accountDeleted: true }));
      expect(fake.wipe).toHaveBeenCalledTimes(1);
      expect(alsoWipe).toHaveBeenCalledTimes(1);
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      // Never shown signed in again, nor refreshed.
      expect(screen.getByText("signed-out")).toBeTruthy();
      expect(fake.auth.startAutoRefresh).not.toHaveBeenCalled();
    });

    it("after a deletion, a wipe that fails is still said, and it shows signed out", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthRetryableFetchError("Failed to fetch", 0) }));
      const alsoWipe = jest.fn(async () => {
        throw new Error("sqlite");
      });
      await act(() => expect(auth.signOut({ alsoWipe, accountDeleted: true })).rejects.toBeInstanceOf(CleanupFailedError));
      expect(screen.getByText("signed-out:cleanup-failed")).toBeTruthy();
    });

    it("checks the account with the app's own token: a refused session is ended here, a deleted account left to signOut", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(await inAct(() => auth.checkAccount())).toBe("exists");
      expect(fake.auth.getUser).toHaveBeenLastCalledWith("access");

      fake.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError("User from sub claim in JWT does not exist", 403, "user_not_found") });
      expect(await inAct(() => auth.checkAccount())).toBe("deleted");
      fake.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) });
      expect(await inAct(() => auth.checkAccount())).toBe("unknown");
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();

      fake.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthSessionMissingError() });
      expect(await inAct(() => auth.checkAccount())).toBe("signed-out");
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(screen.getByText("signed-out")).toBeTruthy();
      // No session at all: signed out, Supabase not asked.
      fake.auth.getUser.mockClear();
      expect(await inAct(() => auth.checkAccount())).toBe("signed-out");
      expect(fake.auth.getUser).not.toHaveBeenCalled();
    });

    it("makes a sign-in asked for during a slow sign-out wait for it, wipe and all", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      let finishSignOut: () => void = () => undefined;
      fake.auth.signOut.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSignOut = () => {
              fake.emit("SIGNED_OUT", null);
              resolve({ error: null });
            };
          }),
      );
      let signingOut: Promise<void> = Promise.resolve();
      await act(async () => {
        signingOut = auth.signOut();
      });
      // A new sign-in starts while the old sign-out is still out, and is still out when that one finishes.
      let finishSignIn: () => void = () => undefined;
      fake.auth.signInWithPassword.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSignIn = () => {
              fake.stored.set(SESSION_KEY, "the new session");
              fake.emit("SIGNED_IN", session("admin"));
              resolve({ data: {}, error: null });
            };
          }),
      );
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        signingIn = auth.signIn("door@example.com", "Secret123");
        finishSignOut();
        await signingOut;
      });
      // The sign-in ran only once the sign-out (its wipe included) had finished.
      await waitFor(() => expect(fake.auth.signInWithPassword).toHaveBeenCalledTimes(2));
      expect(fake.wipe).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishSignIn();
        await signingIn;
      });
      await expect(fake.storage.getItem(SESSION_KEY)).resolves.toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });
    it("makes a sign-in wait for a sign-out's storage wipe, so the wipe can't delete the new session", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      let finishWipe: () => void = () => undefined;
      fake.wipe.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishWipe = () => {
              fake.stored.clear();
              resolve();
            };
          }),
      );
      let signingOut: Promise<void> = Promise.resolve();
      await act(async () => {
        signingOut = auth.signOut();
      });
      expect(fake.wipe).toHaveBeenCalledTimes(1);
      // A new sign-in starts while the wipe is still running: it waits for it.
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        signingIn = auth.signIn("door@example.com", "Secret123");
      });
      expect(fake.auth.signInWithPassword).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishWipe();
        await signingOut;
        await signingIn;
      });
      expect(fake.auth.signInWithPassword).toHaveBeenCalledTimes(2);
      await expect(fake.storage.getItem(SESSION_KEY)).resolves.toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("wipes the door's offline store with the session, and only once the session is gone", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      const alsoWipe = jest.fn(async () => undefined);
      // The session is still there: nothing of the door's is wiped.
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
      await act(() => expect(auth.signOut({ alsoWipe })).rejects.toBeInstanceOf(SignOutFailedError));
      expect(alsoWipe).not.toHaveBeenCalled();
      await act(() => auth.signOut({ alsoWipe }));
      expect(alsoWipe).toHaveBeenCalledTimes(1);
      expect(fake.storage.wipe).toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("a door wipe that fails is this phone's failed cleanup, and the next sign-in waits for it", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      let failWipe: () => void = () => undefined;
      const alsoWipe = jest.fn(() => new Promise<void>((_, reject) => (failWipe = () => reject(new Error("sqlite")))));
      let signingOut: Promise<void> = Promise.resolve();
      let signingIn: Promise<void> = Promise.resolve();
      fake.auth.signInWithPassword.mockClear();
      await act(async () => {
        signingOut = auth.signOut({ alsoWipe });
        await waitFor(() => expect(alsoWipe).toHaveBeenCalled());
        signingIn = auth.signIn("door@example.com", "Secret123");
        await Promise.resolve();
        expect(fake.auth.signInWithPassword).not.toHaveBeenCalled();
        failWipe();
        await expect(signingOut).rejects.toBeInstanceOf(CleanupFailedError);
        await signingIn;
      });
      expect(fake.auth.signInWithPassword).toHaveBeenCalledTimes(1);
    });

    it("signs out, but says so, when this phone's storage couldn't be wiped", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.wipe.mockRejectedValueOnce(new Error("keychain unavailable"));
      await act(() => expect(auth.signOut()).rejects.toBeInstanceOf(CleanupFailedError));
      expect(screen.getByText("signed-out:cleanup-failed")).toBeTruthy();
      // The next sign-in is a clean start.
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(screen.getByText("in:admin")).toBeTruthy();
    });
  });

  describe("sign-up", () => {
    it("makes the account without signing in, then the emailed code confirms it and signs it in", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signUp("fan@example.com", "Correct-horse-1"));
      expect(fake.auth.signUp).toHaveBeenCalledWith({ email: "fan@example.com", password: "Correct-horse-1" });
      expect(screen.getByText("signed-out")).toBeTruthy();

      await act(() => auth.confirmSignUp("fan@example.com", " 123456 "));
      expect(fake.auth.verifyOtp).toHaveBeenCalledWith({ email: "fan@example.com", token: "123456", type: "signup" });
      expect(await screen.findByText("in:organiser")).toBeTruthy();
    });

    it("sends a new sign-up code", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.resendSignUpCode("fan@example.com"));
      expect(fake.auth.resend).toHaveBeenCalledWith({ type: "signup", email: "fan@example.com" });
    });

    it("passes Supabase's refusals on, signed out still", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const exists = new AuthApiError("User already registered", 422, "user_already_exists");
      fake.auth.signUp.mockImplementationOnce(async () => ({ data: {}, error: exists }));
      await expect(inAct(() => auth.signUp("fan@example.com", "Correct-horse-1"))).rejects.toBe(exists);
      const expired = new AuthApiError("Token has expired or is invalid", 403, "otp_expired");
      fake.auth.verifyOtp.mockImplementationOnce(async () => ({ data: {}, error: expired }));
      await expect(inAct(() => auth.confirmSignUp("fan@example.com", "000000"))).rejects.toBe(expired);
      const rate = new AuthApiError("Email rate limit exceeded", 429, "over_email_send_rate_limit");
      fake.auth.resend.mockImplementationOnce(async () => ({ data: {}, error: rate }));
      await expect(inAct(() => auth.resendSignUpCode("fan@example.com"))).rejects.toBe(rate);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });
  });

  describe("password reset", () => {
    it("never shows the reset code's session as a sign-in, and ends it everywhere once the password is set", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.confirmPasswordReset("door@example.com", " 123456 ", "NewSecret1"));
      expect(fake.auth.verifyOtp).toHaveBeenCalledWith({ email: "door@example.com", token: "123456", type: "recovery" });
      expect(fake.auth.updateUser).toHaveBeenCalledWith({ password: "NewSecret1" });
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(fake.storage.wipe).toHaveBeenCalled();
      expect(seen).not.toContain("signed-in");
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("keeps the checked code after a refused password, so the retry sends only the new password", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Password is too weak", 422, "weak_password") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "weak")).rejects.toThrow("Password is too weak"));
      expect(fake.auth.signOut).not.toHaveBeenCalled();

      await act(() => auth.confirmPasswordReset("door@example.com", "123456", "Str0ngerPass"));
      expect(fake.auth.verifyOtp).toHaveBeenCalledTimes(1);
      expect(fake.auth.updateUser).toHaveBeenLastCalledWith({ password: "Str0ngerPass" });
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(seen).not.toContain("signed-in");
    });

    it("ends the checked code's session when asked (a new code, or leaving the screen)", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Same", 422, "same_password") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "Same1234")).rejects.toThrow());
      await act(() => auth.endPasswordReset());
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(fake.storage.wipe).toHaveBeenCalled();
      // Nothing to end the second time.
      fake.auth.signOut.mockClear();
      await act(() => auth.endPasswordReset());
      expect(fake.auth.signOut).not.toHaveBeenCalled();
    });

    it("sets the password, and says so on sign-in, when the code's session couldn't be wiped from this phone", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.wipe.mockRejectedValue(new Error("files unavailable"));
      await act(() => auth.confirmPasswordReset("door@example.com", "123456", "NewSecret1"));
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(screen.getByText("signed-out:cleanup-failed")).toBeTruthy();
    });

    it("never lets a reset's cleanup, still running when the screen closed, wipe a sign-in that started after it", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Password is too weak", 422, "weak_password") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "weak")).rejects.toThrow());
      let finishSignOut: () => void = () => undefined;
      fake.auth.signOut.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSignOut = () => {
              fake.stored.delete(SESSION_KEY);
              fake.emit("SIGNED_OUT", null);
              resolve({ error: null });
            };
          }),
      );
      // The screen closes (ending the reset, not waited for), and a sign-in starts while that's still out.
      let ending: Promise<void> = Promise.resolve();
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        ending = auth.endPasswordReset();
        signingIn = auth.signIn("door@example.com", "Secret123");
      });
      expect(fake.auth.signInWithPassword).not.toHaveBeenCalled();
      await act(async () => {
        finishSignOut();
        await ending;
        await signingIn;
      });
      // The reset's wipes ran before the sign-in stored its session.
      const signedInAt = fake.auth.signInWithPassword.mock.invocationCallOrder.at(-1) ?? 0;
      expect(fake.wipe).toHaveBeenCalled();
      expect(fake.wipe.mock.invocationCallOrder.every((order) => order < signedInAt)).toBe(true);
      await expect(fake.storage.getItem(SESSION_KEY)).resolves.toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("still wipes a reset's session when a sign-in queued behind its cleanup fails", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Password is too weak", 422, "weak_password") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "weak")).rejects.toThrow());
      expect(fake.stored.get(SESSION_KEY)).toBe("the reset code's session");
      // The global sign-out fails on the server (the session stays stored), and a sign-in is queued behind it.
      let failSignOut: () => void = () => undefined;
      fake.auth.signOut.mockImplementationOnce(
        () => new Promise((resolve) => (failSignOut = () => resolve({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }))),
      );
      fake.auth.signInWithPassword.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") }));
      let ending: Promise<void> = Promise.resolve();
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        ending = auth.endPasswordReset();
        signingIn = auth.signIn("door@example.com", "wrong");
      });
      await act(async () => {
        failSignOut();
        await ending;
        await expect(signingIn).rejects.toThrow("Invalid login credentials");
      });
      expect(fake.wipe).toHaveBeenCalled();
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
    });

    it("ends a reset whose screen closed while the code was being checked", async () => {
      const fake = fakeBackend();
      await mount(fake);
      let finishVerify: () => void = () => undefined;
      fake.auth.verifyOtp.mockImplementationOnce(
        () =>
          new Promise<Result>((resolve) => {
            finishVerify = () => {
              fake.stored.set(SESSION_KEY, "the reset code's session");
              fake.emit("SIGNED_IN", session());
              resolve({ data: {}, error: null });
            };
          }),
      );
      fake.auth.updateUser.mockImplementation(async () => ({ data: {}, error: new AuthApiError("Password is too weak", 422, "weak_password") }));
      let confirming: Promise<void> = Promise.resolve();
      await act(async () => {
        confirming = auth.confirmPasswordReset("door@example.com", "123456", "weak");
      });
      // The screen closes (its unmount ends the reset) before Supabase has checked the code.
      // Queued behind the reset it ends, so not waited for here.
      let leaving: Promise<void> = Promise.resolve();
      await act(async () => {
        leaving = auth.endPasswordReset();
      });
      await act(async () => {
        finishVerify();
        await expect(confirming).rejects.toBeInstanceOf(ResetEndedError);
        await leaving;
      });
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      expect(seen).not.toContain("signed-in");
      // The reset flag is cleared: a later sign-in shows.
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("makes a sign-in wait for a left reset's code check, so the code's session never lands over it", async () => {
      const fake = fakeBackend();
      await mount(fake);
      let finishVerify: () => void = () => undefined;
      fake.auth.verifyOtp.mockImplementationOnce(
        () =>
          new Promise<Result>((resolve) => {
            finishVerify = () => {
              fake.stored.set(SESSION_KEY, "the reset code's session");
              fake.emit("SIGNED_IN", session());
              resolve({ data: {}, error: null });
            };
          }),
      );
      let confirming: Promise<void> = Promise.resolve();
      await act(async () => {
        confirming = auth.confirmPasswordReset("door@example.com", "123456", "NewSecret1");
      });
      // The screen closes, and they sign in while Supabase is still checking the code.
      // Queued behind the reset it ends, so not waited for here.
      let leaving: Promise<void> = Promise.resolve();
      await act(async () => {
        leaving = auth.endPasswordReset();
      });
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        signingIn = auth.signIn("door@example.com", "Secret123");
      });
      expect(fake.auth.signInWithPassword).not.toHaveBeenCalled();
      await act(async () => {
        finishVerify();
        await expect(confirming).rejects.toBeInstanceOf(ResetEndedError);
        await leaving;
        await signingIn;
      });
      expect(fake.auth.updateUser).not.toHaveBeenCalled();
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(fake.stored.get(SESSION_KEY)).toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("never checks a new code whose screen left while an earlier reset's cleanup held it up", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Password is too weak", 422, "weak_password") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "weak")).rejects.toThrow());
      expect(fake.auth.verifyOtp).toHaveBeenCalledTimes(1);
      // The earlier reset's cleanup is held ("Send a new code"), a new code is confirmed behind it, then the screen
      // closes and they sign in.
      let finishSignOut: () => void = () => undefined;
      fake.auth.signOut.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSignOut = () => {
              fake.stored.delete(SESSION_KEY);
              fake.emit("SIGNED_OUT", null);
              resolve({ error: null });
            };
          }),
      );
      let earlier: Promise<void> = Promise.resolve();
      let confirming: Promise<void> = Promise.resolve();
      let leaving: Promise<void> = Promise.resolve();
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        earlier = auth.endPasswordReset();
        confirming = auth.confirmPasswordReset("door@example.com", "654321", "NewSecret1");
        leaving = auth.endPasswordReset();
        signingIn = auth.signIn("door@example.com", "Secret123");
      });
      await act(async () => {
        finishSignOut();
        await earlier;
        await expect(confirming).rejects.toBeInstanceOf(ResetEndedError);
        await leaving;
        await signingIn;
      });
      expect(fake.auth.verifyOtp).toHaveBeenCalledTimes(1);
      await expect(fake.storage.getItem(SESSION_KEY)).resolves.toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it.each([
      ["while the screen is open", false],
      ["after the screen left", true],
    ])("ends whatever a code check that threw left behind, %s", async (_when, leave) => {
      const fake = fakeBackend();
      await mount(fake);
      let fail: () => void = () => undefined;
      fake.auth.verifyOtp.mockImplementationOnce(
        () =>
          new Promise<Result>((_resolve, reject) => {
            fail = () => {
              // The session was partly stored before storing it failed.
              fake.stored.set(SESSION_KEY, "the reset code's session");
              reject(new Error("couldn't store the session"));
            };
          }),
      );
      let confirming: Promise<void> = Promise.resolve();
      let leaving: Promise<void> = Promise.resolve();
      await act(async () => {
        confirming = auth.confirmPasswordReset("door@example.com", "123456", "NewSecret1");
      });
      expect(fake.auth.verifyOtp).toHaveBeenCalledTimes(1);
      // The screen closes while Supabase is checking the code.
      if (leave) {
        await act(async () => {
          leaving = auth.endPasswordReset();
        });
      }
      await act(async () => {
        fail();
        await expect(confirming).rejects.toThrow("couldn't store the session");
        await leaving;
      });
      expect(fake.auth.updateUser).not.toHaveBeenCalled();
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      // The reset flag is cleared: a later sign-in shows.
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("ends a reset whose screen closed while a refused password was out", async () => {
      const fake = fakeBackend();
      await mount(fake);
      let refuse: () => void = () => undefined;
      fake.auth.updateUser.mockImplementationOnce(
        () => new Promise<Result>((resolve) => (refuse = () => resolve({ data: {}, error: new AuthApiError("Same", 422, "same_password") }))),
      );
      let confirming: Promise<void> = Promise.resolve();
      await act(async () => {
        confirming = auth.confirmPasswordReset("door@example.com", "123456", "Same1234");
      });
      // Queued behind the reset it ends, so not waited for here.
      let leaving: Promise<void> = Promise.resolve();
      await act(async () => {
        leaving = auth.endPasswordReset();
      });
      await act(async () => {
        refuse();
        await expect(confirming).rejects.toThrow("Same");
        await leaving;
      });
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("keeps a new code's session hidden while an earlier reset's cleanup is still running", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Password is too weak", 422, "weak_password") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "weak")).rejects.toThrow());
      let finishSignOut: () => void = () => undefined;
      fake.auth.signOut.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSignOut = () => {
              fake.emit("SIGNED_OUT", null);
              resolve({ error: null });
            };
          }),
      );
      let finishUpdate: () => void = () => undefined;
      fake.auth.updateUser.mockImplementationOnce(() => new Promise<Result>((resolve) => (finishUpdate = () => resolve({ data: {}, error: null }))));
      // "Send a new code" ends the first reset without waiting, and the new code is sent before that's done.
      let confirming: Promise<void> = Promise.resolve();
      await act(async () => {
        void auth.endPasswordReset();
        confirming = auth.confirmPasswordReset("door@example.com", "654321", "NewSecret1");
      });
      await act(async () => finishSignOut());
      expect(fake.auth.verifyOtp).toHaveBeenCalledTimes(2);
      expect(seen).not.toContain("signed-in");
      await act(async () => {
        finishUpdate();
        await confirming;
      });
      expect(seen).not.toContain("signed-in");
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("says so when the code's session couldn't be ended", async () => {
      const fake = fakeBackend();
      await mount(fake);
      // The global sign-out fails on the server and leaves the session on the phone.
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
      await act(() => auth.confirmPasswordReset("door@example.com", "123456", "NewSecret1"));
      // This phone was wiped: only the server's session is left, and that's what's said.
      expect(fake.wipe).toHaveBeenCalled();
      expect(screen.getByText("signed-out:reset-session-kept")).toBeTruthy();
    });

    it("ends the code's session at once after any other failure", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Session expired", 401, "session_expired") }));
      await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "NewSecret1")).rejects.toThrow());
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "global" });
      expect(screen.getByText("signed-out")).toBeTruthy();
    });
  });

  describe("re-checking the session after the API's 401", () => {
    it("is offline, and signs nothing out, when Supabase can't be reached", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.auth.refreshSession.mockImplementationOnce(async () => ({ data: { session: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) }));
      expect(await inAct(() => auth.recheckSession())).toBe("offline");
      fake.auth.refreshSession.mockImplementationOnce(() => Promise.reject(new Error("boom")));
      expect(await inAct(() => auth.recheckSession())).toBe("offline");
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("makes a sign-in asked for during a refused refresh wait for it, then signs in", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      let refuse: () => void = () => undefined;
      fake.auth.refreshSession.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            refuse = () => resolve({ data: { session: null }, error: new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found") });
          }),
      );
      let checking: Promise<string> = Promise.resolve("");
      let signingIn: Promise<void> = Promise.resolve();
      await act(async () => {
        checking = auth.recheckSession();
        signingIn = auth.signIn("door@example.com", "Secret123");
      });
      expect(fake.auth.signInWithPassword).toHaveBeenCalledTimes(1);
      let result = "";
      await act(async () => {
        refuse();
        result = await checking;
        await signingIn;
      });
      // The refused session ended first; the sign-in after it is the one that's there.
      expect(result).toBe("signed-out");
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      await expect(fake.storage.getItem(SESSION_KEY)).resolves.toBe("the new session");
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("runs a sign-out asked for during a refresh after it, so the rotated session is removed too", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      let rotate: () => void = () => undefined;
      fake.auth.refreshSession.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            rotate = () => {
              fake.stored.set(SESSION_KEY, "the rotated session");
              fake.emit("TOKEN_REFRESHED", session("admin"));
              resolve({ data: { session: session("admin") }, error: null });
            };
          }),
      );
      let checking: Promise<string> = Promise.resolve("");
      let signingOut: Promise<void> = Promise.resolve();
      await act(async () => {
        checking = auth.recheckSession();
        signingOut = auth.signOut();
      });
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      let result = "";
      await act(async () => {
        rotate();
        result = await checking;
        await signingOut;
      });
      expect(result).toBe("signed-in");
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("is signed in when the refresh works", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(await inAct(() => auth.recheckSession())).toBe("signed-in");
      expect(fake.auth.signOut).not.toHaveBeenCalled();
    });

    it("ends this phone's copy only when Supabase refused the session", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.auth.refreshSession.mockImplementationOnce(async () => ({
        data: { session: null },
        error: new AuthApiError("Invalid Refresh Token: Session Expired", 400, "session_expired"),
      }));
      expect(await inAct(() => auth.recheckSession())).toBe("signed-out");
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(screen.getByText("signed-out")).toBeTruthy();
    });
  });

  describe("launching signed out", () => {
    async function launch(fake: ReturnType<typeof fakeBackend>) {
      await render(
        <AuthProvider backend={fake.backend}>
          <Probe />
        </AuthProvider>,
      );
    }

    it("wipes what an earlier sign-out's failed wipe left on the phone", async () => {
      const fake = fakeBackend();
      fake.stored.set("sb-project-auth-token-code-verifier", "left over");
      await launch(fake);
      await waitFor(() => expect(fake.wipe).toHaveBeenCalledTimes(1));
      expect(fake.stored.size).toBe(0);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("keeps saying so when that wipe fails too", async () => {
      const fake = fakeBackend();
      fake.wipe.mockRejectedValueOnce(new Error("keychain unavailable"));
      await launch(fake);
      expect(await screen.findByText("signed-out:cleanup-failed")).toBeTruthy();
    });
  });

  describe("launching with a session that's expired, without a connection", () => {
    // Supabase's real client, as the app makes it, over an in-memory storage holding an expired session.
    const URL = "https://project.supabase.example";
    const KEY = "sb-project-auth-token";
    const user = { id: "user-1", email: "door@example.com", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "" };
    const expired = () => ({
      access_token: "expired-access",
      refresh_token: "refresh",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) - 60,
      user,
    });

    /** The client reads its storage as it's made: `empty` has nothing there from the start. */
    function realBackend({ empty = false } = {}) {
      const stored = new Map<string, string>(empty ? [] : [[KEY, JSON.stringify(expired())]]);
      const storage: EncryptedStorage = {
        getItem: async (name) => stored.get(name) ?? null,
        setItem: async (name, value) => {
          stored.set(name, value);
        },
        removeItem: async (name) => {
          stored.delete(name);
        },
        wipe: jest.fn(async () => {
          stored.clear();
        }),
      };
      return { stored, storage, backend: { client: createAuthClient(URL, "sb_publishable_test", storage), storage, sessionKey: KEY } };
    }

    let online = false;
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
      online = false;
      jest.spyOn(console, "warn").mockImplementation(() => undefined);
      jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
        if (!online) throw new TypeError("Network request failed");
        const fresh = { ...expired(), access_token: "fresh-access", refresh_token: "refresh-2", expires_at: Math.floor(Date.now() / 1000) + 3600 };
        return new Response(JSON.stringify(fresh), { status: 200, headers: { "content-type": "application/json" } });
      });
    });
    afterEach(() => jest.useRealTimers());

    it("offers a retry, not sign-in, keeps the stored session, and signs in once Supabase answers", async () => {
      const real = realBackend();
      const view = await render(
        <AuthProvider backend={real.backend}>
          <Probe />
        </AuthProvider>,
      );
      // Supabase retries the refresh for most of a 30-second tick before it gives up.
      await act(() => jest.advanceTimersByTimeAsync(31_000));
      expect(screen.getByText("offline")).toBeTruthy();
      expect(seen).not.toContain("signed-out");
      expect(real.storage.wipe).not.toHaveBeenCalled();
      expect(real.stored.get(KEY)).toContain("expired-access");

      // Back online, after Supabase's cool-down on a failed refresh: the retry signs back in.
      online = true;
      await act(() => jest.advanceTimersByTimeAsync(61_000));
      await act(() => auth.retrySession());
      expect(screen.getByText("in:organiser")).toBeTruthy();
      expect(real.stored.get(KEY)).toContain("fresh-access");
      await view.unmount();
    });

    async function launch(real: ReturnType<typeof realBackend>, accountData?: { wipe: () => Promise<void> }) {
      return render(
        <AuthProvider backend={{ ...real.backend, ...(accountData ? { accountData } : {}) }}>
          <Probe />
        </AuthProvider>,
      );
    }

    it("while Supabase retries: loading for 2 seconds, never signed out, then offline as the stored account", async () => {
      const real = realBackend();
      const view = await launch(real);
      await act(() => jest.advanceTimersByTimeAsync(LAUNCH_WAIT_MS - 100));
      expect(screen.getByText("loading")).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(200));
      expect(screen.getByText("offline")).toBeTruthy();
      expect(accountOf(auth.state)).toBe("user-1");
      // Still offline all through the retries and once they've failed: no flicker back, nothing wiped.
      seen.length = 0;
      await act(() => jest.advanceTimersByTimeAsync(31_000));
      expect(new Set(seen.length > 0 ? seen : ["offline"])).toEqual(new Set(["offline"]));
      expect(accountOf(auth.state)).toBe("user-1");
      expect(real.storage.wipe).not.toHaveBeenCalled();
      await view.unmount();
    });

    it("the refresh finishes behind offline: signed in as it lands, keeping the account's data", async () => {
      const real = realBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      const view = await launch(real, accountData);
      await act(() => jest.advanceTimersByTimeAsync(3_000));
      expect(screen.getByText("offline")).toBeTruthy();
      online = true;
      await act(() => jest.advanceTimersByTimeAsync(10_000));
      expect(screen.getByText("in:organiser")).toBeTruthy();
      expect(accountData.wipe).not.toHaveBeenCalled();
      await view.unmount();
    });

    it("a refresh Supabase refuses after that signs out and wipes, as ever", async () => {
      const real = realBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      let answer: () => void = () => undefined;
      jest.mocked(globalThis.fetch).mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = () => resolve(new Response(JSON.stringify({ code: "refresh_token_not_found", message: "Invalid Refresh Token" }), { status: 400, headers: { "content-type": "application/json" } }));
          }),
      );
      jest.spyOn(console, "error").mockImplementation(() => undefined);
      const view = await launch(real, accountData);
      await act(() => jest.advanceTimersByTimeAsync(3_000));
      expect(screen.getByText("offline")).toBeTruthy();
      await act(async () => {
        answer();
        await jest.advanceTimersByTimeAsync(1_000);
      });
      expect(screen.getByText("signed-out")).toBeTruthy();
      expect(real.storage.wipe).toHaveBeenCalled();
      expect(accountData.wipe).toHaveBeenCalled();
      await view.unmount();
    });

    it("with nothing stored, it's signed out at once: no wait, never offline", async () => {
      const real = realBackend({ empty: true });
      const view = await launch(real);
      await act(() => jest.advanceTimersByTimeAsync(50));
      expect(screen.getByText("signed-out")).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(LAUNCH_WAIT_MS));
      expect(seen).not.toContain("offline");
      await view.unmount();
    });
  });

  describe("Continue with Apple or Google", () => {
    const APPLE_TOKEN = idToken({ sub: "apple-user", email: "abc@privaterelay.appleid.com" });
    const GOOGLE_TOKEN = idToken({ sub: "google-user", email: "fan@example.com" });

    beforeEach(() => {
      apple.isAvailableAsync.mockReset().mockResolvedValue(true);
      apple.signInAsync.mockReset().mockResolvedValue(appleCredential(APPLE_TOKEN));
      google.configure.mockReset();
      google.hasPlayServices.mockReset().mockResolvedValue(true);
      google.signOut.mockReset().mockResolvedValue(null);
      google.signIn.mockReset().mockResolvedValue({
        type: "success",
        data: {
          user: { id: "g", name: null, email: "fan@example.com", photo: null, familyName: null, givenName: null },
          scopes: [],
          idToken: GOOGLE_TOKEN,
          serverAuthCode: null,
        },
      });
    });

    it("signs in with Apple: the raw nonce to Supabase, its hash to Apple, and reads the account's providers", async () => {
      const fake = fakeBackend();
      await mount(fake);
      expect(await inAct(() => auth.signInWithProvider("apple"))).toBe("signed-in");
      expect(fake.auth.signInWithIdToken).toHaveBeenCalledTimes(1);
      const credentials = fake.auth.signInWithIdToken.mock.calls[0]?.[0];
      expect(credentials).toEqual({ provider: "apple", token: APPLE_TOKEN, nonce: expect.stringMatching(/^[0-9a-f]{64}$/) });
      const hashed = apple.signInAsync.mock.calls[0]?.[0]?.nonce;
      expect(hashed).toBe(createHash("sha256").update(credentials?.nonce ?? "").digest("hex"));
      expect(screen.getByText("in:organiser")).toBeTruthy();
      expect(auth.state).toEqual({
        status: "signed-in",
        userId: "user-2",
        email: "fan@example.com",
        isAdmin: false,
        emailConfirmed: true,
        providers: ["apple"],
      });
      await expect(auth.getAccessToken()).resolves.toBe("access");
    });

    it("signs in with Google with no nonce, signed out of Google's SDK before and after", async () => {
      const fake = fakeBackend();
      await mount(fake);
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("signed-in");
      expect(fake.auth.signInWithIdToken).toHaveBeenCalledWith({ provider: "google", token: GOOGLE_TOKEN });
      expect(google.signOut).toHaveBeenCalledTimes(2);
      const [before, after] = google.signOut.mock.invocationCallOrder;
      expect(before).toBeLessThan(google.signIn.mock.invocationCallOrder[0] ?? 0);
      expect(after).toBeGreaterThan(fake.auth.signInWithIdToken.mock.invocationCallOrder[0] ?? Infinity);
      expect(screen.getByText("in:organiser")).toBeTruthy();
    });

    it("says when the provider's sheet has handed back (the Signing in… line): before the exchange, never on a cancel", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const onToken = jest.fn();
      expect(await inAct(() => auth.signInWithProvider("google", { onToken }))).toBe("signed-in");
      expect(onToken).toHaveBeenCalledTimes(1);
      expect(onToken.mock.invocationCallOrder[0]).toBeGreaterThan(google.signIn.mock.invocationCallOrder[0] ?? Infinity);
      expect(onToken.mock.invocationCallOrder[0]).toBeLessThan(fake.auth.signInWithIdToken.mock.invocationCallOrder[0] ?? 0);

      await act(() => auth.signOut());
      onToken.mockClear();
      google.signIn.mockResolvedValueOnce({ type: "cancelled", data: null });
      expect(await inAct(() => auth.signInWithProvider("google", { onToken }))).toBe("cancelled");
      // A token with no email is refused before the exchange: no "Signing in…" either.
      apple.signInAsync.mockResolvedValueOnce(appleCredential(idToken({ sub: "apple-user" })));
      await act(() => expect(auth.signInWithProvider("apple", { onToken })).rejects.toMatchObject({ reason: "no-email" }));
      expect(onToken).not.toHaveBeenCalled();
    });

    it("is cancelled, with nothing sent to Supabase, when the sheet is closed", async () => {
      const fake = fakeBackend();
      await mount(fake);
      apple.signInAsync.mockRejectedValueOnce(coded("ERR_REQUEST_CANCELED"));
      expect(await inAct(() => auth.signInWithProvider("apple"))).toBe("cancelled");
      google.signIn.mockResolvedValueOnce({ type: "cancelled", data: null });
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("cancelled");
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
      // Google's SDK is still signed out of after a cancel.
      expect(google.signOut).toHaveBeenCalledTimes(2);
    });

    it("passes the provider's failure on, with nothing sent to Supabase", async () => {
      const fake = fakeBackend();
      await mount(fake);
      apple.signInAsync.mockRejectedValueOnce(coded("ERR_REQUEST_FAILED"));
      await act(() => expect(auth.signInWithProvider("apple")).rejects.toMatchObject({ name: "SocialSignInError", reason: "failed" }));
      google.signIn.mockRejectedValueOnce(Object.assign(new Error("developer error"), { code: "DEVELOPER_ERROR" }));
      await act(() => expect(auth.signInWithProvider("google")).rejects.toMatchObject({ provider: "google", reason: "failed" }));
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it.each([
      ["provider_email_needs_verification", 422],
      ["user_banned", 403],
      ["signup_disabled", 422],
    ])("stays signed out when Supabase refuses the token (%s), and passes its error on", async (code, status) => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.signInWithIdToken.mockImplementationOnce(async () => ({ data: { session: null }, error: new AuthApiError("refused", status, code) }));
      await act(() => expect(auth.signInWithProvider("google")).rejects.toMatchObject({ code }));
      expect(screen.getByText("signed-out")).toBeTruthy();
      // Signed out of Google's SDK all the same.
      expect(google.signOut).toHaveBeenCalledTimes(2);
    });

    it("refuses a provider token with no email before asking Supabase, so no account is made", async () => {
      const fake = fakeBackend();
      await mount(fake);
      apple.signInAsync.mockResolvedValueOnce(appleCredential(idToken({ sub: "apple-user" })));
      const failure = await inAct(() => auth.signInWithProvider("apple").catch((error: unknown) => error));
      expect(failure).toBeInstanceOf(SocialSignInError);
      expect(failure).toMatchObject({ provider: "apple", reason: "no-email" });
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    /** Supabase signs in an older emailless account (found by its provider id), as the real one would: stored, then told. */
    function emaillessExchange(fake: ReturnType<typeof fakeBackend>) {
      fake.auth.signInWithIdToken.mockImplementationOnce(async () => {
        const emailless = providerSession(undefined, ["apple"]);
        fake.stored.set(SESSION_KEY, "the emailless session");
        fake.emit("SIGNED_IN", emailless);
        return { data: { session: emailless }, error: null };
      });
    }

    it("ends a session Supabase signs in with no email after all, never showing it as signed in", async () => {
      const fake = fakeBackend();
      await mount(fake);
      emaillessExchange(fake);
      // Ending it is held, so React renders whatever was set when Supabase told the listener it signed in.
      const ending = deferred<void>();
      const signOut = fake.auth.signOut.getMockImplementation();
      fake.auth.signOut.mockImplementationOnce(async (options) => {
        await ending.promise;
        return signOut ? signOut(options) : { error: null };
      });
      let signingIn: Promise<unknown> = Promise.resolve();
      await act(async () => {
        signingIn = auth.signInWithProvider("apple").catch((error: unknown) => error);
      });
      await waitFor(() => expect(fake.auth.signOut).toHaveBeenCalled());
      expect(screen.getByText("signed-out")).toBeTruthy();
      await act(async () => {
        ending.resolve();
        await expect(signingIn).resolves.toMatchObject({ name: "SocialSignInError", reason: "no-email" });
      });
      expect(seen).not.toContain("signed-in");
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(fake.wipe).toHaveBeenCalled();
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      expect(screen.getByText("signed-out")).toBeTruthy();
      // Nothing it set up keeps running for it.
      expect(fake.auth.startAutoRefresh).not.toHaveBeenCalled();
    });

    it("tries once more when ending the emailless session fails, and never shows it", async () => {
      const fake = fakeBackend();
      await mount(fake);
      emaillessExchange(fake);
      fake.auth.signOut.mockImplementationOnce(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
      await act(() => expect(auth.signInWithProvider("apple")).rejects.toMatchObject({ reason: "no-email" }));
      expect(fake.auth.signOut).toHaveBeenCalledTimes(2);
      expect(seen).not.toContain("signed-in");
      expect(fake.stored.has(SESSION_KEY)).toBe(false);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    /** The app in the foreground for this test (the test environment's AppState has no state), put back after. */
    function inForeground(): () => void {
      const original = Object.getOwnPropertyDescriptor(AppState, "currentState");
      Object.defineProperty(AppState, "currentState", { value: "active", configurable: true, writable: true });
      return () => {
        if (original) Object.defineProperty(AppState, "currentState", original);
      };
    }

    it("wipes the phone when the emailless session can't be ended at all, never restarting its refresh or showing it", async () => {
      const restore = inForeground();
      try {
        const fake = fakeBackend();
        await mount(fake);
        emaillessExchange(fake);
        fake.auth.signOut.mockImplementation(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
        fake.auth.startAutoRefresh.mockClear();
        await act(() => expect(auth.signInWithProvider("apple")).rejects.toMatchObject({ reason: "no-email" }));
        expect(fake.auth.signOut).toHaveBeenCalledTimes(2);
        expect(fake.auth.startAutoRefresh).not.toHaveBeenCalled();
        expect(fake.wipe).toHaveBeenCalled();
        expect(seen).not.toContain("signed-in");
        // The wipe worked: this phone is clear, so it's plainly signed out.
        expect(screen.getByText("signed-out")).toBeTruthy();
      } finally {
        restore();
      }
    });

    it("says Restart the app when the wipe fails too, and a later refresh of that session never shows it", async () => {
      const fake = fakeBackend();
      await mount(fake);
      emaillessExchange(fake);
      fake.auth.signOut.mockImplementation(async () => ({ error: new AuthApiError("Something broke", 500, "unexpected_failure") }));
      fake.wipe.mockRejectedValue(new Error("keychain locked"));
      await act(() => expect(auth.signInWithProvider("apple")).rejects.toMatchObject({ reason: "no-email" }));
      expect(screen.getByText("signed-out:cleanup-failed")).toBeTruthy();
      // Supabase refreshes the session it still holds: refused again, and this phone's copy is wiped again.
      fake.wipe.mockClear();
      await act(async () => fake.emit("TOKEN_REFRESHED", providerSession(undefined, ["apple"])));
      await waitFor(() => expect(fake.wipe).toHaveBeenCalled());
      expect(seen).not.toContain("signed-in");
      expect(auth.state.status).toBe("signed-out");
    });

    it("wipes the last account's data when a provider sign-in lands another account (its SIGNED_IN is ignored meanwhile)", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      // Launched offline with user-1's session stored: user-1 is the last account seen, and its data is kept.
      fake.stored.set(SESSION_KEY, JSON.stringify({ access_token: "expired", user: { id: "user-1", email: "door@example.com" } }));
      fake.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthRetryableFetchError("offline", 0) });
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      expect(await screen.findByText("offline")).toBeTruthy();
      expect(accountData.wipe).not.toHaveBeenCalled();
      // The stored session is gone by the time of the tap (read as signed out): Apple signs in user-2.
      expect(await inAct(() => auth.signInWithProvider("apple"))).toBe("signed-in");
      expect(auth.state).toMatchObject({ status: "signed-in", userId: "user-2" });
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(1));
      // Later events for the same account wipe nothing more.
      await act(async () => fake.emit("TOKEN_REFRESHED", providerSession("fan@example.com", ["apple"])));
      expect(accountData.wipe).toHaveBeenCalledTimes(1);
    });

    it("wipes the last account's data and the phone's copy when an emailless session replaces it", async () => {
      const fake = fakeBackend();
      const accountData = { wipe: jest.fn(async () => undefined) };
      await render(
        <AuthProvider backend={{ ...fake.backend, accountData }}>
          <Probe />
        </AuthProvider>,
      );
      await screen.findByText("signed-out");
      await waitFor(() => expect(accountData.wipe).toHaveBeenCalledTimes(1));
      await act(() => auth.signIn("door@example.com", "Secret123"));
      fake.wipe.mockClear();
      accountData.wipe.mockClear();
      // Not taken as a new account that a signed-out read must not wipe under: it counts as no account.
      await act(async () => fake.emit("TOKEN_REFRESHED", providerSession(undefined, ["apple"])));
      await waitFor(() => expect(fake.wipe).toHaveBeenCalledTimes(1));
      expect(accountData.wipe).toHaveBeenCalled();
      expect(seen.filter((status) => status === "signed-in")).toHaveLength(1);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("never shows an emailless session found at launch, and wipes it", async () => {
      const fake = fakeBackend();
      fake.stored.set(SESSION_KEY, "an emailless session");
      fake.emit("SIGNED_IN", providerSession(undefined, ["apple"]));
      await render(
        <AuthProvider backend={fake.backend}>
          <Probe />
        </AuthProvider>,
      );
      await waitFor(() => expect(fake.wipe).toHaveBeenCalled());
      expect(seen).not.toContain("signed-in");
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("shows the session only once its email is checked: never while Supabase is still answering", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const answer = deferred<void>();
      fake.auth.signInWithIdToken.mockImplementationOnce(async () => {
        const next = providerSession("fan@example.com", ["google"]);
        fake.stored.set(SESSION_KEY, "the provider's session");
        // Supabase tells its listeners before the call returns, as the real one does.
        fake.emit("SIGNED_IN", next);
        await answer.promise;
        return { data: { session: next }, error: null };
      });
      let signingIn: Promise<string> = Promise.resolve("");
      await act(async () => {
        signingIn = auth.signInWithProvider("google");
      });
      await waitFor(() => expect(fake.auth.signInWithIdToken).toHaveBeenCalled());
      await act(async () => undefined);
      expect(seen).not.toContain("signed-in");
      expect(screen.getByText("signed-out")).toBeTruthy();
      await act(async () => {
        answer.resolve();
        await expect(signingIn).resolves.toBe("signed-in");
      });
      expect(auth.state).toMatchObject({ status: "signed-in", email: "fan@example.com", providers: ["google"] });
    });

    it("fails as no connection, opening no sheet, when whether it's signed in can't be read", async () => {
      const fake = fakeBackend();
      await mount(fake);
      fake.auth.getSession.mockImplementationOnce(async () => ({ data: { session: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) }));
      await act(() => expect(auth.signInWithProvider("google")).rejects.toMatchObject({ name: "SocialSignInError", reason: "offline" }));
      expect(google.signIn).not.toHaveBeenCalled();
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
    });

    it("drops the token as no connection when the session can't be read once the sheet hands back", async () => {
      const fake = fakeBackend();
      await mount(fake);
      google.signIn.mockImplementationOnce(async () => {
        fake.auth.getSession.mockImplementationOnce(async () => ({ data: { session: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) }));
        return {
          type: "success",
          data: { user: { id: "g", name: null, email: "fan@example.com", photo: null, familyName: null, givenName: null }, scopes: [], idToken: GOOGLE_TOKEN, serverAuthCode: null },
        };
      });
      await act(() => expect(auth.signInWithProvider("google")).rejects.toMatchObject({ reason: "offline" }));
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("takes no new tap until Google's SDK has been signed out of", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const leaving = deferred<null>();
      // The first signOut is before the sheet; the second, after the exchange, is held.
      google.signOut.mockResolvedValueOnce(null).mockImplementationOnce(() => leaving.promise);
      let first: Promise<string> = Promise.resolve("");
      await act(async () => {
        first = auth.signInWithProvider("google");
      });
      await waitFor(() => expect(google.signOut).toHaveBeenCalledTimes(2));
      await act(() => auth.signOut());
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("cancelled");
      expect(google.signIn).toHaveBeenCalledTimes(1);
      await act(async () => {
        leaving.resolve(null);
        await expect(first).resolves.toBe("signed-in");
      });
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("signed-in");
      expect(google.signIn).toHaveBeenCalledTimes(2);
    });

    it("opens no sheet when already signed in", async () => {
      const fake = fakeBackend();
      await mount(fake);
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(await inAct(() => auth.signInWithProvider("apple"))).toBe("already-signed-in");
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("already-signed-in");
      expect(apple.signInAsync).not.toHaveBeenCalled();
      expect(google.signIn).not.toHaveBeenCalled();
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("drops the token when another sign-in finished while the sheet was open", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const sheet = deferred<AppleAuthentication.AppleAuthenticationCredential>();
      apple.signInAsync.mockImplementationOnce(() => sheet.promise);
      let signingIn: Promise<string> = Promise.resolve("");
      await act(async () => {
        signingIn = auth.signInWithProvider("apple");
      });
      await waitFor(() => expect(apple.signInAsync).toHaveBeenCalled());
      // The sheet holds nothing up: a password sign-in and a 401 re-check both finish while it's open.
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(await inAct(() => auth.recheckSession())).toBe("signed-in");
      await act(async () => {
        sheet.resolve(appleCredential(APPLE_TOKEN));
        await expect(signingIn).resolves.toBe("already-signed-in");
      });
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("opens one sheet at a time: a second tap meanwhile is ignored", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const sheet = deferred<AppleAuthentication.AppleAuthenticationCredential>();
      apple.signInAsync.mockImplementationOnce(() => sheet.promise);
      let first: Promise<string> = Promise.resolve("");
      await act(async () => {
        first = auth.signInWithProvider("apple");
      });
      await waitFor(() => expect(apple.signInAsync).toHaveBeenCalledTimes(1));
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("cancelled");
      expect(google.signIn).not.toHaveBeenCalled();
      await act(async () => {
        sheet.resolve(appleCredential(APPLE_TOKEN));
        await expect(first).resolves.toBe("signed-in");
      });
      expect(apple.signInAsync).toHaveBeenCalledTimes(1);
    });

    it("exchanges the token in turn: a sign-out asked for meanwhile runs after it", async () => {
      const fake = fakeBackend();
      await mount(fake);
      const exchange = deferred<void>();
      fake.auth.signInWithIdToken.mockImplementationOnce(async () => {
        await exchange.promise;
        const next = providerSession("fan@example.com", ["google"]);
        fake.stored.set(SESSION_KEY, "the provider's session");
        fake.emit("SIGNED_IN", next);
        return { data: { session: next }, error: null };
      });
      let signingIn: Promise<string> = Promise.resolve("");
      let signingOut: Promise<void> = Promise.resolve();
      await act(async () => {
        signingIn = auth.signInWithProvider("google");
      });
      await waitFor(() => expect(fake.auth.signInWithIdToken).toHaveBeenCalled());
      await act(async () => {
        signingOut = auth.signOut();
      });
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      await act(async () => {
        exchange.resolve();
        await expect(signingIn).resolves.toBe("signed-in");
        await signingOut;
      });
      expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(fake.auth.signOut.mock.invocationCallOrder[0]).toBeGreaterThan(fake.auth.signInWithIdToken.mock.invocationCallOrder[0] ?? Infinity);
      expect(screen.getByText("signed-out")).toBeTruthy();
    });

    it("never offers Apple on Android", async () => {
      const fake = fakeBackend();
      await mount(fake);
      jest.replaceProperty(Platform, "OS", "android");
      await act(() => expect(auth.signInWithProvider("apple")).rejects.toMatchObject({ reason: "unavailable" }));
      expect(apple.signInAsync).not.toHaveBeenCalled();
      expect(await inAct(() => auth.signInWithProvider("google"))).toBe("signed-in");
    });
  });

  describe("re-authenticating in a throwaway session (the delete screen's Confirm it's you)", () => {
    const GOOGLE_TOKEN = idToken({ sub: "google-user", email: "Door@Example.com", email_verified: true });
    const APPLE_TOKEN = idToken({ sub: "apple-user", email: "door@example.com" });

    /** A throwaway client: its own sign-ins land a session for `userId`, kept in its memory only. */
    function throwawayClient(userId = "user-1") {
      let current: Session | null = null;
      const landed = (): Session => {
        const base = session();
        return { ...base, access_token: `fresh-${userId}`, user: { ...base.user, id: userId } };
      };
      type Answer = { data: { session: Session | null }; error: Error | null };
      const auth = {
        signInWithPassword: jest.fn(async (_credentials: { email: string; password: string }): Promise<Answer> => {
          current = landed();
          return { data: { session: current }, error: null };
        }),
        signInWithIdToken: jest.fn(async (_credentials: { provider: string; token: string; nonce?: string }): Promise<Answer> => {
          current = landed();
          return { data: { session: current }, error: null };
        }),
        getSession: jest.fn(async () => ({ data: { session: current }, error: null })),
        signOut: jest.fn(async (_options: { scope: string }) => {
          current = null;
          return { error: null };
        }),
        getUser: jest.fn(async (_jwt?: string): Promise<{ data: { user: User | null }; error: Error | null }> => ({
          data: { user: landed().user },
          error: null,
        })),
      };
      return { auth, client: { auth } as unknown as SupabaseClient };
    }

    /** Mounted and signed in as door@example.com (user-1), with `throwaway` as every re-authentication's client. */
    async function signedInWith(throwaway: ReturnType<typeof throwawayClient>) {
      const fake = fakeBackend();
      const made = jest.fn(() => throwaway.client);
      await render(
        <AuthProvider backend={{ ...fake.backend, reauthClient: made }}>
          <Probe />
        </AuthProvider>,
      );
      await screen.findByText("signed-out");
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(screen.getByText("in:admin")).toBeTruthy();
      fake.auth.signInWithPassword.mockClear();
      fake.wipe.mockClear();
      seen.length = 0;
      return { fake, made };
    }

    beforeEach(() => {
      apple.isAvailableAsync.mockReset().mockResolvedValue(true);
      apple.signInAsync.mockReset().mockResolvedValue(appleCredential(APPLE_TOKEN));
      google.configure.mockReset();
      google.hasPlayServices.mockReset().mockResolvedValue(true);
      google.signOut.mockReset().mockResolvedValue(null);
      google.signIn.mockReset().mockResolvedValue({
        type: "success",
        data: {
          user: { id: "g", name: null, email: "door@example.com", photo: null, familyName: null, givenName: null },
          scopes: [],
          idToken: GOOGLE_TOKEN,
          serverAuthCode: null,
        },
      });
    });

    it("confirms the password for the signed-in email in a new throwaway client, never touching the app's session", async () => {
      const throwaway = throwawayClient();
      const { fake, made } = await signedInWith(throwaway);
      const reauth = await inAct(() => auth.reauthenticate("Secret123"));
      expect(made).toHaveBeenCalledTimes(1);
      expect(throwaway.auth.signInWithPassword).toHaveBeenCalledWith({ email: "door@example.com", password: "Secret123" });
      // The app's own session: not signed in again, not stored, not shown changing.
      expect(fake.auth.signInWithPassword).not.toHaveBeenCalled();
      expect(fake.storage.setItem).not.toHaveBeenCalledWith(expect.anything(), "the new session");
      expect(seen).toEqual([]);
      expect(reauth?.userId).toBe("user-1");
      expect(reauth?.appleAuthorizationCode).toBeUndefined();
      await expect(reauth?.getAccessToken()).resolves.toBe("fresh-user-1");
      await expect(auth.getAccessToken()).resolves.toBe("access");

      // Ended once, however often it's asked; its token is gone after.
      await reauth?.end();
      await reauth?.end();
      expect(throwaway.auth.signOut).toHaveBeenCalledTimes(1);
      expect(throwaway.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      await expect(reauth?.getAccessToken()).rejects.toMatchObject({ name: "SignedOutError" });
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("refuses another account's session, ending it, and keeps the app's", async () => {
      const throwaway = throwawayClient("someone-else");
      const { fake } = await signedInWith(throwaway);
      await act(() => expect(auth.reauthenticate("Secret123")).rejects.toMatchObject({ name: "ReauthError", reason: "different-account" }));
      expect(throwaway.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("passes a wrong password on as Supabase's error", async () => {
      const throwaway = throwawayClient();
      await signedInWith(throwaway);
      throwaway.auth.signInWithPassword.mockResolvedValueOnce({
        data: { session: null },
        error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials"),
      });
      await act(() => expect(auth.reauthenticate("wrong")).rejects.toMatchObject({ code: "invalid_credentials" }));
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("refuses when signed out, asking nothing", async () => {
      const throwaway = throwawayClient();
      await signedInWith(throwaway);
      await act(() => auth.signOut());
      await act(() => expect(auth.reauthenticate("Secret123")).rejects.toMatchObject({ name: "ReauthError", reason: "signed-out" }));
      await act(() => expect(auth.reauthenticateWithProvider("google")).rejects.toMatchObject({ reason: "signed-out" }));
      expect(throwaway.auth.signInWithPassword).not.toHaveBeenCalled();
      expect(google.signIn).not.toHaveBeenCalled();
    });

    it("runs in turn: a sign-out asked for meanwhile waits for it, and one asked for first makes it refuse", async () => {
      const throwaway = throwawayClient();
      const { fake } = await signedInWith(throwaway);
      const answer = deferred<{ data: { session: Session | null }; error: Error | null }>();
      throwaway.auth.signInWithPassword.mockImplementationOnce(() => answer.promise);
      let reauthDone = false;
      let reauthResult: Promise<unknown> = Promise.resolve();
      await act(async () => {
        reauthResult = auth.reauthenticate("Secret123").then((value) => {
          reauthDone = true;
          return value;
        });
      });
      let signedOut: Promise<void> = Promise.resolve();
      await act(async () => {
        signedOut = auth.signOut();
      });
      expect(fake.auth.signOut).not.toHaveBeenCalled();
      const base = session();
      await act(async () => answer.resolve({ data: { session: { ...base, access_token: "fresh" } }, error: null }));
      await act(() => signedOut);
      expect(reauthDone).toBe(true);
      await expect(reauthResult).resolves.toMatchObject({ userId: "user-1" });
      expect(fake.auth.signOut).toHaveBeenCalledTimes(1);
      expect(fake.auth.signOut.mock.invocationCallOrder[0]).toBeGreaterThan(throwaway.auth.signInWithPassword.mock.invocationCallOrder[0] ?? Infinity);
    });

    it("confirms with Google in a throwaway client: the address matched first (any case), the SDK signed out of after", async () => {
      const throwaway = throwawayClient();
      const { fake } = await signedInWith(throwaway);
      const onToken = jest.fn();
      const reauth = await inAct(() => auth.reauthenticateWithProvider("google", { onToken }));
      expect(reauth).toMatchObject({ userId: "user-1" });
      expect(onToken).toHaveBeenCalledTimes(1);
      expect(throwaway.auth.signInWithIdToken).toHaveBeenCalledWith({ provider: "google", token: GOOGLE_TOKEN });
      expect(fake.auth.signInWithIdToken).not.toHaveBeenCalled();
      expect(google.signOut).toHaveBeenCalledTimes(2);
      expect(seen).toEqual([]);
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("refuses another Google account's address before Supabase is asked, so no account is made for it", async () => {
      const throwaway = throwawayClient();
      const { made } = await signedInWith(throwaway);
      google.signIn.mockResolvedValueOnce({
        type: "success",
        data: {
          user: { id: "g2", name: null, email: "other@example.com", photo: null, familyName: null, givenName: null },
          scopes: [],
          idToken: idToken({ sub: "google-other", email: "other@example.com", email_verified: true }),
          serverAuthCode: null,
        },
      });
      const onToken = jest.fn();
      await act(() => expect(auth.reauthenticateWithProvider("google", { onToken })).rejects.toMatchObject({ reason: "different-account" }));
      expect(made).not.toHaveBeenCalled();
      expect(onToken).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("confirms with Apple, carrying Apple's single-use code and the raw nonce to Supabase", async () => {
      const throwaway = throwawayClient();
      await signedInWith(throwaway);
      const reauth = await inAct(() => auth.reauthenticateWithProvider("apple"));
      expect(reauth).toMatchObject({ userId: "user-1", appleAuthorizationCode: "code" });
      const credentials = throwaway.auth.signInWithIdToken.mock.calls[0]?.[0];
      expect(credentials).toEqual({ provider: "apple", token: APPLE_TOKEN, nonce: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect(apple.signInAsync.mock.calls[0]?.[0]?.nonce).toBe(createHash("sha256").update(credentials?.nonce ?? "").digest("hex"));
    });

    it("refuses an Apple ID that lands another account (or shares no email), ending its session", async () => {
      const throwaway = throwawayClient("apple-someone");
      const { made } = await signedInWith(throwaway);
      await act(() => expect(auth.reauthenticateWithProvider("apple")).rejects.toMatchObject({ reason: "different-account" }));
      expect(throwaway.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      apple.signInAsync.mockResolvedValueOnce(appleCredential(idToken({ sub: "apple-user" })));
      made.mockClear();
      await act(() => expect(auth.reauthenticateWithProvider("apple")).rejects.toMatchObject({ reason: "different-account" }));
      expect(made).not.toHaveBeenCalled();
      expect(screen.getByText("in:admin")).toBeTruthy();
    });

    it("is cancelled, asking Supabase nothing, when the sheet is closed", async () => {
      const throwaway = throwawayClient();
      const { made } = await signedInWith(throwaway);
      apple.signInAsync.mockRejectedValueOnce(coded("ERR_REQUEST_CANCELED"));
      expect(await inAct(() => auth.reauthenticateWithProvider("apple"))).toBe("cancelled");
      google.signIn.mockResolvedValueOnce({ type: "cancelled", data: null });
      expect(await inAct(() => auth.reauthenticateWithProvider("google"))).toBe("cancelled");
      expect(made).not.toHaveBeenCalled();
    });

    it("asks Supabase Auth about the account with the token it landed with, and only user_not_found is deleted", async () => {
      const throwaway = throwawayClient();
      await signedInWith(throwaway);
      const reauth = await inAct(() => auth.reauthenticate("Secret123"));
      await expect(reauth?.checkAccount()).resolves.toBe("exists");
      expect(throwaway.auth.getUser).toHaveBeenLastCalledWith("fresh-user-1");
      const answers: [{ data: { user: User | null }; error: Error | null }, string][] = [
        [{ data: { user: null }, error: new AuthApiError("User from sub claim in JWT does not exist", 403, "user_not_found") }, "deleted"],
        [{ data: { user: null }, error: new AuthSessionMissingError() }, "signed-out"],
        [{ data: { user: null }, error: new AuthApiError("Session from session_id claim in JWT does not exist", 403, "session_not_found") }, "signed-out"],
        [{ data: { user: null }, error: new AuthApiError("Too many requests", 429, "over_request_rate_limit") }, "unknown"],
        [{ data: { user: null }, error: new AuthApiError("Something broke", 500, "unexpected_failure") }, "unknown"],
        [{ data: { user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) }, "unknown"],
      ];
      for (const [answer, check] of answers) {
        throwaway.auth.getUser.mockResolvedValueOnce(answer);
        await expect(reauth?.checkAccount()).resolves.toBe(check);
      }
      throwaway.auth.getUser.mockRejectedValueOnce(new Error("network"));
      await expect(reauth?.checkAccount()).resolves.toBe("unknown");
    });

    it("asks about the account with the token it last handed out, if the session's has been refreshed since landing", async () => {
      const throwaway = throwawayClient();
      await signedInWith(throwaway);
      const reauth = await inAct(() => auth.reauthenticate("Secret123"));
      const base = session();
      throwaway.auth.getSession.mockResolvedValueOnce({ data: { session: { ...base, access_token: "rotated" } }, error: null });
      await expect(reauth?.getAccessToken()).resolves.toBe("rotated");
      throwaway.auth.getSession.mockClear();
      await reauth?.checkAccount();
      expect(throwaway.auth.getUser).toHaveBeenLastCalledWith("rotated");
      expect(throwaway.auth.getSession).not.toHaveBeenCalled();
    });

    /** The app's session now has `identities` (as Supabase lists them on the user), for the token checks. */
    function withIdentities(fake: ReturnType<typeof fakeBackend>, identities: { provider: string; sub: string }[]) {
      const base = session("admin");
      const user = {
        ...base.user,
        identities: identities.map(({ provider, sub }) => ({
          id: sub,
          identity_id: `identity-${sub}`,
          user_id: "user-1",
          provider,
          identity_data: { sub },
        })),
      };
      fake.auth.getSession.mockResolvedValue({ data: { session: { ...base, user } }, error: null });
    }

    function googleSignsIn(token: string, email = "door@example.com") {
      google.signIn.mockResolvedValueOnce({
        type: "success",
        data: { user: { id: "g", name: null, email, photo: null, familyName: null, givenName: null }, scopes: [], idToken: token, serverAuthCode: null },
      });
    }

    it("refuses a Google account whose email Google hasn't verified, before Supabase is asked", async () => {
      const throwaway = throwawayClient();
      const { made } = await signedInWith(throwaway);
      for (const claims of [{}, { email_verified: false }, { email_verified: "false" }]) {
        googleSignsIn(idToken({ sub: "google-user", email: "door@example.com", ...claims }));
        await act(() => expect(auth.reauthenticateWithProvider("google")).rejects.toMatchObject({ reason: "unverified-email" }));
      }
      // Google's older tokens say it as a string.
      googleSignsIn(idToken({ sub: "google-user", email: "door@example.com", email_verified: "true" }));
      expect(await inAct(() => auth.reauthenticateWithProvider("google"))).toMatchObject({ userId: "user-1" });
      expect(made).toHaveBeenCalledTimes(1);
    });

    it("matches the token's sub with the account's identity for that provider when it has one, whatever the email", async () => {
      const throwaway = throwawayClient();
      const { fake, made } = await signedInWith(throwaway);
      withIdentities(fake, [
        { provider: "email", sub: "user-1" },
        { provider: "google", sub: "google-user" },
        { provider: "apple", sub: "apple-user" },
      ]);
      // Same email, another Google account: refused on its sub, Supabase never asked.
      googleSignsIn(idToken({ sub: "google-other", email: "door@example.com", email_verified: true }));
      await act(() => expect(auth.reauthenticateWithProvider("google")).rejects.toMatchObject({ reason: "different-account" }));
      apple.signInAsync.mockResolvedValueOnce(appleCredential(idToken({ sub: "apple-other", email: "door@example.com" })));
      await act(() => expect(auth.reauthenticateWithProvider("apple")).rejects.toMatchObject({ reason: "different-account" }));
      expect(made).not.toHaveBeenCalled();
      // The linked Apple ID, its email hidden behind Apple's relay: its sub is what counts.
      apple.signInAsync.mockResolvedValueOnce(appleCredential(idToken({ sub: "apple-user", email: "abc@privaterelay.appleid.com" })));
      expect(await inAct(() => auth.reauthenticateWithProvider("apple"))).toMatchObject({ userId: "user-1" });
      expect(made).toHaveBeenCalledTimes(1);
    });

    it("falls back to the email when the account has no identity for that provider yet", async () => {
      const throwaway = throwawayClient();
      const { fake, made } = await signedInWith(throwaway);
      withIdentities(fake, [{ provider: "email", sub: "user-1" }]);
      googleSignsIn(idToken({ sub: "google-new", email: "other@example.com", email_verified: true }), "other@example.com");
      await act(() => expect(auth.reauthenticateWithProvider("google")).rejects.toMatchObject({ reason: "different-account" }));
      expect(made).not.toHaveBeenCalled();
      googleSignsIn(idToken({ sub: "google-new", email: "Door@Example.com", email_verified: true }));
      expect(await inAct(() => auth.reauthenticateWithProvider("google"))).toMatchObject({ userId: "user-1" });
    });

    it("refuses a token when the app's account signed out while the sheet was open", async () => {
      const throwaway = throwawayClient();
      const { made } = await signedInWith(throwaway);
      google.signIn.mockImplementationOnce(async () => {
        await auth.signOut();
        return {
          type: "success",
          data: { user: { id: "g", name: null, email: "door@example.com", photo: null, familyName: null, givenName: null }, scopes: [], idToken: GOOGLE_TOKEN, serverAuthCode: null },
        };
      });
      await act(() => expect(auth.reauthenticateWithProvider("google")).rejects.toMatchObject({ reason: "signed-out" }));
      expect(made).not.toHaveBeenCalled();
    });
  });

  it("restarts the token refresh after a sign-in that follows a sign-out, only while in the foreground", async () => {
    const fake = fakeBackend();
    await mount(fake);
    await act(() => auth.signIn("door@example.com", "Secret123"));
    await act(() => auth.signOut());
    // The test environment's AppState has no real state: set one for this test, and put it back after.
    const original = Object.getOwnPropertyDescriptor(AppState, "currentState");
    const setState = (value: AppStateStatus) => Object.defineProperty(AppState, "currentState", { value, configurable: true, writable: true });
    setState("active");
    try {
      fake.auth.startAutoRefresh.mockClear();
      fake.auth.signInWithPassword.mockImplementationOnce(async () => ({ data: {}, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") }));
      await act(() => expect(auth.signIn("door@example.com", "wrong")).rejects.toThrow());
      expect(fake.auth.startAutoRefresh).not.toHaveBeenCalled();
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(fake.auth.startAutoRefresh).toHaveBeenCalledTimes(1);
      setState("background");
      await act(() => auth.signOut());
      fake.auth.startAutoRefresh.mockClear();
      await act(() => auth.signIn("door@example.com", "Secret123"));
      expect(fake.auth.startAutoRefresh).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(AppState, "currentState", original);
    }
  });

  it("refreshes tokens only while the app is in the foreground", async () => {
    const fake = fakeBackend();
    await mount(fake);
    fake.auth.startAutoRefresh.mockClear();
    await act(async () => appStateListener?.("background"));
    expect(fake.auth.stopAutoRefresh).toHaveBeenCalled();
    await act(async () => appStateListener?.("active"));
    expect(fake.auth.startAutoRefresh).toHaveBeenCalledTimes(1);
  });
});
