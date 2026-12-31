// @vitest-environment jsdom
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { AUTH_CONNECTION_FAILED } from "@/lib/auth/connection-error";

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
const signOut = vi.fn(async (): Promise<{ error: Error | null }> => {
  stored = null;
  listener?.("SIGNED_OUT", null);
  return { error: null };
});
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
    signOut,
  },
};
/** The SDK's module handing out its client. */
const getSupabaseBrowserClient = vi.fn(() => (configured ? client : undefined));
let configured = true;
vi.mock("@/lib/supabase/config", () => ({
  SUPABASE_URL: "https://lazy.supabase.co",
  get isSupabaseConfigured() {
    return configured;
  },
}));
vi.mock("@/lib/supabase/browser", () => ({ getSupabaseBrowserClient }));

const DOWNLOAD_FAILED = "Failed to fetch dynamically imported module";
/** Whether downloading the SDK's module (lib/supabase/browser.ts) fails from now on, as offline. */
function sdkDownloadFails(fail: boolean) {
  vi.doMock("@/lib/supabase/browser", () => {
    if (fail) throw new Error(DOWNLOAD_FAILED);
    return { getSupabaseBrowserClient };
  });
}
/** Whether downloading the sign-out code (lib/auth/end-every-session.ts, fetched with the SDK) fails from now on. */
function signOutCodeDownloadFails(fail: boolean) {
  vi.doMock("@/lib/auth/end-every-session", async (importOriginal) => {
    if (fail) throw new Error(DOWNLOAD_FAILED);
    return importOriginal<typeof import("@/lib/auth/end-every-session")>();
  });
}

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
  sdkDownloadFails(false);
  signOutCodeDownloadFails(false);
  listener = undefined;
  signOut.mockClear();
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

  it("the SDK failing to download for a stored session: not shown signed out but as failed, and tried again when back online", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    stored = session("user-a");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    sdkDownloadFails(true);
    await mountAuth();
    await waitFor(() => expect(current().accountLoadFailed).toBe(true));
    expect(current().status).toBe("loading");
    expect(consoleError).toHaveBeenCalledWith("Your account couldn't be loaded:", AUTH_CONNECTION_FAILED);
    sdkDownloadFails(false);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-a", accountLoadFailed: false }));
  });

  it("Try again after a failed download: loads it; with the stored session gone meanwhile, signed out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(STORAGE_KEY, "{}");
    sdkDownloadFails(true);
    await mountAuth();
    await waitFor(() => expect(current().accountLoadFailed).toBe(true));
    // Still offline: Try again fails again, and says so again.
    act(() => current().retryAccountLoad());
    await waitFor(() => expect(current().accountLoadFailed).toBe(true));
    localStorage.removeItem(STORAGE_KEY);
    act(() => current().retryAccountLoad());
    expect(current()).toMatchObject({ status: "signed-out", accountLoadFailed: false });
    expect(getSupabaseBrowserClient).not.toHaveBeenCalled();
  });

  it("an account action whose download fails: AuthConnectionError, in words for the person; the next one tries again", async () => {
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-out"));
    sdkDownloadFails(true);
    const failed = current().signIn("a@example.com", "password");
    // (A fresh page's modules, so its own AuthConnectionError class: matched by name.)
    await expect(failed).rejects.toMatchObject({ name: "AuthConnectionError", message: "Couldn’t connect. Check your connection and try again." });
    expect(signInWithPassword).not.toHaveBeenCalled();
    sdkDownloadFails(false);
    await act(async () => {
      await current().signIn("a@example.com", "password");
    });
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" }));
  });

  it("the sign-out code downloads with the SDK: if it fails, nothing is half-loaded and the next try loads both", async () => {
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-out"));
    signOutCodeDownloadFails(true);
    const lazy = await import("@/lib/supabase/lazy-browser");
    await expect(lazy.loadSupabaseBrowserKit()).rejects.toMatchObject({ name: "AuthConnectionError", message: AUTH_CONNECTION_FAILED });
    expect(lazy.loadedSupabaseBrowserClient()).toBeUndefined();
    signOutCodeDownloadFails(false);
    // (vitest keeps a failed mocked module: a fresh registry stands for the browser's next download.)
    vi.resetModules();
    const again = await import("@/lib/supabase/lazy-browser");
    const kit = await again.loadSupabaseBrowserKit();
    expect(kit?.client).toBe(client);
    expect(typeof kit?.endEverySession).toBe("function");
  });

  it("a tab shown again (or back from the back/forward cache) loads a session stored meanwhile", async () => {
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-out"));
    stored = session("user-c");
    // Stored by another tab while this one was hidden or frozen: its storage event missed.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-c" }));
  });

  it("visibilitychange to visible loads a session stored meanwhile", async () => {
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-out"));
    stored = session("user-d");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-d" }));
  });

  it("this device's sign-out when the SDK can't download: shown signed out, the download failure logged, never rejects", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(STORAGE_KEY, "{}");
    sdkDownloadFails(true);
    await mountAuth();
    await waitFor(() => expect(current().accountLoadFailed).toBe(true));
    await act(async () => {
      await current().signOut("local");
    });
    expect(current().status).toBe("signed-out");
    expect(consoleError).toHaveBeenCalledWith("Sign-out couldn't be loaded:", AUTH_CONNECTION_FAILED);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("this device's sign-out failing inside auth-js isn't logged as a download failure", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    stored = session("user-a");
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    await mountAuth();
    await waitFor(() => expect(current().status).toBe("signed-in"));
    signOut.mockRejectedValueOnce(new Error("auth-js broke"));
    let outcome: unknown;
    await act(async () => {
      await current()
        .signOut("local")
        .catch((err: unknown) => {
          outcome = err;
        });
    });
    expect(outcome).toMatchObject({ message: "auth-js broke" });
    expect(consoleError).not.toHaveBeenCalledWith("Sign-out couldn't be loaded:", expect.anything());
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
