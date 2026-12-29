// @vitest-environment jsdom
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContextValue } from "@/lib/auth/AuthContext";

/*
 * Supabase's SDK loads only when it's needed (lib/supabase/lazy-browser.ts): at
 * once when a session may be stored here, otherwise on an account action or
 * when another tab stores a session. A stand-in client counts how often the
 * SDK's module was asked for one.
 */

const STORAGE_KEY = "sb-lazy-auth-token";

let listener: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
let stored: Session | null = null;
const getSession = vi.fn(async () => ({ data: { session: stored }, error: null }));
const signInWithPassword = vi.fn(async () => {
  stored = session("user-a");
  listener?.("SIGNED_IN", stored);
  return { data: { session: stored, user: stored.user }, error: null };
});
const client = {
  auth: {
    onAuthStateChange: (callback: (event: AuthChangeEvent, session: Session | null) => void) => {
      listener = callback;
      // As auth-js: the initial session follows the subscription.
      queueMicrotask(() => callback("INITIAL_SESSION", stored));
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
    getSession,
    signInWithPassword,
  },
};
/** The SDK's module handing out its client; `failNext` makes the next load fail, as a download that didn't arrive. */
let failNext = false;
const getSupabaseBrowserClient = vi.fn(() => {
  if (failNext) {
    failNext = false;
    throw new Error("Failed to fetch dynamically imported module");
  }
  return configured ? client : undefined;
});
let configured = true;
vi.mock("@/lib/supabase/config", () => ({
  SUPABASE_URL: "https://lazy.supabase.co",
  get isSupabaseConfigured() {
    return configured;
  },
}));
vi.mock("@/lib/supabase/browser", () => ({ getSupabaseBrowserClient }));

function session(userId: string): Session {
  return {
    access_token: `${userId}-token`,
    refresh_token: "r",
    expires_in: 3600,
    token_type: "bearer",
    user: { id: userId, email: `${userId}@example.com`, app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "" },
  };
}

const captured: { value?: AuthContextValue } = {};
function current(): AuthContextValue {
  if (!captured.value) throw new Error("AuthProvider didn't render");
  return captured.value;
}

/** A fresh page load: new modules (nothing loaded yet), the provider mounted. */
async function mountAuth() {
  vi.resetModules();
  const { AuthProvider, useAuth } = await import("@/lib/auth/AuthContext");
  function Probe() {
    const auth = useAuth();
    useEffect(() => {
      captured.value = auth;
    });
    return null;
  }
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  stored = null;
  configured = true;
  failNext = false;
  listener = undefined;
  getSupabaseBrowserClient.mockClear();
  getSession.mockClear();
  signInWithPassword.mockClear();
});
afterEach(() => {
  cleanup();
  captured.value = undefined;
  vi.restoreAllMocks();
});

describe("AuthProvider: Supabase's SDK loads only when it's needed", () => {
  it("a visitor with no stored session: signed out without the SDK, and reading a token doesn't load it", async () => {
    await mountAuth();
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" }));
    await expect(current().getAccessToken()).rejects.toMatchObject({ name: "SessionExpiredError" });
    await act(async () => {
      await current().refresh();
    });
    expect(current().status).toBe("signed-out");
    expect(getSupabaseBrowserClient).not.toHaveBeenCalled();
    expect(listener).toBeUndefined();
  });

  it("a stored session: the SDK loads at once and restores it", async () => {
    stored = session("user-a");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    await mountAuth();
    expect(current().status).toBe("loading");
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" }));
    expect(getSupabaseBrowserClient).toHaveBeenCalledTimes(1);
    await expect(current().getAccessToken()).resolves.toBe("user-a-token");
  });

  it("another tab signing in (its session stored): the SDK loads and this tab shows it", async () => {
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-out"));
    // Other keys, and a session removed, aren't a sign-in.
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "sheltuh:theme", newValue: "dark" }));
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: null }));
    });
    expect(getSupabaseBrowserClient).not.toHaveBeenCalled();
    stored = session("user-b");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: JSON.stringify(stored) }));
    });
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-b" }));
    expect(getSupabaseBrowserClient).toHaveBeenCalledTimes(1);
  });

  it("signing in loads the SDK and subscribes before the sign-in, so its SIGNED_IN shows", async () => {
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-out"));
    await act(async () => {
      await current().signIn("a@example.com", "password");
    });
    expect(signInWithPassword).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" }));
  });

  it("the SDK failing to download for a stored session: shown signed out, and the next account action tries again", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(STORAGE_KEY, "{}");
    failNext = true;
    await mountAuth();
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" }));
    expect(consoleError).toHaveBeenCalledWith("Sign-in couldn't be loaded:", "Failed to fetch dynamically imported module");
    await act(async () => {
      await current().signIn("a@example.com", "password");
    });
    expect(getSupabaseBrowserClient).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" }));
  });

  it("the demo (no Supabase): signed out, nothing loaded", async () => {
    configured = false;
    localStorage.setItem(STORAGE_KEY, "{}");
    await mountAuth();
    expect(current().status).toBe("signed-out");
    await expect(current().getAccessToken()).rejects.toMatchObject({ name: "SessionExpiredError" });
    expect(getSupabaseBrowserClient).not.toHaveBeenCalled();
  });
});
