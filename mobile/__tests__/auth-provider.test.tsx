import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { act, render, screen } from "@testing-library/react-native";
import { useEffect } from "react";
import { AppState, Text, type AppStateStatus } from "react-native";
import { AuthProvider, useAuth, type AuthContextValue } from "~/auth/AuthProvider";
import type { EncryptedStorage } from "~/auth/encrypted-storage";

type Listener = (event: string, session: Session | null) => void;

function session(role?: string): Session {
  return {
    access_token: "access",
    refresh_token: "refresh",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: "user-1", email: "door@example.com", app_metadata: role ? { role } : {}, user_metadata: {}, aud: "authenticated", created_at: "" },
  };
}

/** Supabase's auth, faked: it tells listeners about sign-ins and sign-outs as the real one does. */
function fakeBackend() {
  const listeners: Listener[] = [];
  let current: Session | null = null;
  const emit = (event: string, next: Session | null) => {
    current = next;
    for (const listener of listeners) listener(event, next);
  };
  const auth = {
    onAuthStateChange: jest.fn((listener: Listener) => {
      listeners.push(listener);
      queueMicrotask(() => listener("INITIAL_SESSION", current));
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    }),
    startAutoRefresh: jest.fn(async () => undefined),
    stopAutoRefresh: jest.fn(async () => undefined),
    getSession: jest.fn(async () => ({ data: { session: current }, error: null })),
    signInWithPassword: jest.fn(async () => {
      emit("SIGNED_IN", session("admin"));
      return { data: {}, error: null };
    }),
    signOut: jest.fn(async () => {
      emit("SIGNED_OUT", null);
      return { error: null };
    }),
    resetPasswordForEmail: jest.fn(async () => ({ data: {}, error: null })),
    verifyOtp: jest.fn(async () => {
      emit("SIGNED_IN", session());
      return { data: {}, error: null };
    }),
    updateUser: jest.fn(async (): Promise<{ data: object; error: Error | null }> => ({ data: {}, error: null })),
  };
  const storage: EncryptedStorage = {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
    wipe: jest.fn(async () => undefined),
  };
  return { auth, storage, backend: { client: { auth } as unknown as SupabaseClient, storage } };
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
  return <Text>{value.state.status === "signed-in" ? `in:${value.state.isAdmin ? "admin" : "organiser"}` : value.state.status}</Text>;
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

  it("signs in, reads the admin role, and signs out this phone only, wiping its storage", async () => {
    const fake = fakeBackend();
    await render(
      <AuthProvider backend={fake.backend}>
        <Probe />
      </AuthProvider>,
    );
    expect(await screen.findByText("signed-out")).toBeTruthy();
    await act(() => auth.signIn("door@example.com", "Secret123"));
    expect(screen.getByText("in:admin")).toBeTruthy();
    await expect(auth.getAccessToken()).resolves.toBe("access");

    await act(() => auth.signOut());
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(fake.storage.wipe).toHaveBeenCalled();
    expect(screen.getByText("signed-out")).toBeTruthy();
    await expect(auth.getAccessToken()).rejects.toMatchObject({ name: "SignedOutError" });
  });

  it("resets a password without ever showing the reset code's session as a sign-in", async () => {
    const fake = fakeBackend();
    await render(
      <AuthProvider backend={fake.backend}>
        <Probe />
      </AuthProvider>,
    );
    await screen.findByText("signed-out");
    seen.length = 0;
    await act(() => auth.confirmPasswordReset("door@example.com", " 123456 ", "NewSecret1"));
    expect(fake.auth.verifyOtp).toHaveBeenCalledWith({ email: "door@example.com", token: "123456", type: "recovery" });
    expect(fake.auth.updateUser).toHaveBeenCalledWith({ password: "NewSecret1" });
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(fake.storage.wipe).toHaveBeenCalled();
    expect(seen).not.toContain("signed-in");
  });

  it("ends the reset session even when the new password is refused", async () => {
    const fake = fakeBackend();
    fake.auth.updateUser.mockImplementationOnce(async () => ({ data: {}, error: new Error("Password is too weak") }));
    await render(
      <AuthProvider backend={fake.backend}>
        <Probe />
      </AuthProvider>,
    );
    await screen.findByText("signed-out");
    await act(() => expect(auth.confirmPasswordReset("door@example.com", "123456", "weak")).rejects.toThrow("Password is too weak"));
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(screen.getByText("signed-out")).toBeTruthy();
  });

  it("refreshes tokens only while the app is in the foreground", async () => {
    const fake = fakeBackend();
    await render(
      <AuthProvider backend={fake.backend}>
        <Probe />
      </AuthProvider>,
    );
    fake.auth.startAutoRefresh.mockClear();
    await act(async () => appStateListener?.("background"));
    expect(fake.auth.stopAutoRefresh).toHaveBeenCalled();
    await act(async () => appStateListener?.("active"));
    expect(fake.auth.startAutoRefresh).toHaveBeenCalledTimes(1);
  });
});
