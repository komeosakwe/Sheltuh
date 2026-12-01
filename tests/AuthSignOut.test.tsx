// @vitest-environment jsdom
import { AuthApiError, AuthRetryableFetchError, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, SessionExpiredError, SignOutEverywhereError, useAuth, type AuthContextValue } from "@/lib/auth/AuthContext";
import { announceUserSignOut, endsSession, lastUserSignOut, onUserSignOut } from "@/lib/auth/sign-out-signal";
import { keepOfferToken, keptOfferToken } from "@/lib/ticket-transfer-return";

// A stand-in for the Supabase browser client: only what AuthProvider calls.
let listener: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
let stored: Session | null = null;
// This browser's sign-out (auth-js's `signOut`): like auth-js, it removes the stored session, telling the tab, even
// when its request fails (offline), and returns that failure as `{ error }`.
const signOut = vi.fn<(options?: { scope: string }) => Promise<{ error: Error | null }>>(async () => {
  stored = null;
  listener?.("SIGNED_OUT", null);
  return { error: null };
});
// Supabase Auth's /logout with a session's access token (what auth-js's own sign-out calls): the server only.
const adminSignOut = vi.fn<(jwt: string, scope?: string) => Promise<{ data: null; error: Error | null }>>(async () => ({
  data: null,
  error: null,
}));
const getSession = vi.fn(async () => ({ data: { session: stored }, error: null as Error | null }));
const verifyOtp = vi.fn(async () => ({ data: {}, error: null }));
const updateUser = vi.fn(async () => ({ data: {}, error: null }));
const client = {
  auth: {
    onAuthStateChange: (callback: (event: AuthChangeEvent, session: Session | null) => void) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
    // What's in storage right now (shared by every tab): read when called.
    getSession,
    signOut,
    verifyOtp,
    updateUser,
    admin: { signOut: adminSignOut },
  },
};
// The demo (no Supabase env) when false: no client at all.
let configured = true;
vi.mock("@/lib/supabase/config", () => ({
  get isSupabaseConfigured() {
    return configured;
  },
}));
vi.mock("@/lib/supabase/browser", () => ({ getSupabaseBrowserClient: () => (configured ? client : undefined) }));

function session(userId: string, lastSignInAt = "2026-10-25T09:00:00Z"): Session {
  const value: Pick<Session, "access_token" | "refresh_token" | "expires_in" | "token_type"> & {
    user: Pick<Session["user"], "id" | "email" | "last_sign_in_at" | "app_metadata" | "user_metadata" | "aud" | "created_at">;
  } = {
    access_token: `${userId}-token`,
    refresh_token: "r",
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: userId,
      email: `${userId}@example.com`,
      last_sign_in_at: lastSignInAt,
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-01-01T00:00:00Z",
    },
  };
  return value as Session;
}

const captured: { value?: AuthContextValue } = {};
function Probe() {
  const auth = useAuth();
  useEffect(() => {
    captured.value = auth;
  });
  return null;
}
function current(): AuthContextValue {
  if (!captured.value) throw new Error("AuthProvider didn't render");
  return captured.value;
}

/** Supabase telling this tab about a session (or its end), as it does for every tab. */
function supabaseSays(next: Session | null) {
  stored = next;
  act(() => listener?.(next ? "SIGNED_IN" : "SIGNED_OUT", next));
}

beforeEach(() => {
  localStorage.clear();
  stored = null;
  configured = true;
  signOut.mockClear();
  adminSignOut.mockClear();
  getSession.mockClear();
  verifyOtp.mockClear();
  updateUser.mockClear();
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
});
afterEach(() => {
  cleanup();
  captured.value = undefined;
  listener = undefined;
  vi.unstubAllGlobals();
});

describe("AuthProvider: signedOutBy (was it the person's own Sign out?)", () => {
  it("the person's own Sign out (global, the default): recorded for every tab before this browser's session goes, and 'user'", async () => {
    supabaseSays(session("user-a"));
    adminSignOut.mockImplementationOnce(async () => {
      // Not before every session has ended: it might not (SignOutEverywhereError).
      expect(lastUserSignOut()).toBeNull();
      return { data: null, error: null };
    });
    signOut.mockImplementationOnce(async () => {
      // Recorded first, so other tabs can already tell when Supabase's sign-out reaches them.
      expect(lastUserSignOut()).toMatchObject({ userId: "user-a" });
      return { error: null };
    });
    await act(async () => {
      await current().signOut();
    });
    expect(adminSignOut).toHaveBeenCalledWith("user-a-token", "global");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
    // Supabase's own sign-out event arriving afterwards doesn't change that.
    supabaseSays(null);
    expect(current().signedOutBy).toBe("user");
  });

  it("a local sign-out (refusing a wrong-account sign-in) isn't the person's own: 'session', and nothing is recorded", async () => {
    supabaseSays(session("user-a"));
    await act(async () => {
      await current().signOut("local");
    });
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(current().signedOutBy).toBe("session");
    expect(lastUserSignOut()).toBeNull();
  });

  it("the person's own Sign out forgets a sent ticket's accept link kept in this tab; a local one (Switch account) keeps it", async () => {
    const token = "T".repeat(40) + "k_-";
    supabaseSays(session("user-a"));
    keepOfferToken(token);
    await act(async () => {
      await current().signOut("local");
    });
    expect(keptOfferToken()).toBe(token);
    supabaseSays(session("user-a"));
    await act(async () => {
      await current().signOut();
    });
    expect(keptOfferToken()).toBeNull();
  });

  it("a session that ends by itself (expiry, a revoked refresh token) is 'session'", () => {
    supabaseSays(session("user-a"));
    supabaseSays(null);
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" });
  });

  it("another tab's Sign out, recorded before Supabase's sign-out reaches this tab, is 'user' here too", () => {
    supabaseSays(session("user-a"));
    announceUserSignOut("user-a");
    supabaseSays(null);
    expect(current().signedOutBy).toBe("user");
  });

  it("another tab's Sign out heard after Supabase's sign-out (BroadcastChannel) turns 'session' into 'user'", async () => {
    supabaseSays(session("user-a"));
    // Simulate Supabase's event winning the race: nothing recorded yet.
    supabaseSays(null);
    expect(current().signedOutBy).toBe("session");
    // The other tab's message (no storage write this time, as if storage were unavailable there).
    const channel = new BroadcastChannel("sheltuh-auth");
    channel.postMessage({ userId: "user-a", at: Date.now() });
    channel.close();
    await waitFor(() => expect(current().signedOutBy).toBe("user"));
  });

  it("a Sign out recorded before this session began (signed out, then in again) doesn't explain its later expiry", () => {
    announceUserSignOut("user-a", Date.now() - 60_000);
    supabaseSays(session("user-a", "2026-10-25T10:00:00Z"));
    supabaseSays(null);
    expect(current().signedOutBy).toBe("session");
  });

  it("another account's recorded Sign out doesn't count for this one", () => {
    supabaseSays(session("user-a"));
    announceUserSignOut("user-b");
    supabaseSays(null);
    expect(current().signedOutBy).toBe("session");
  });
});

describe("AuthProvider: signing out everywhere (signOut's outcome)", () => {
  const OFFER = "T".repeat(40) + "k_-";

  /** Signs out (global unless asked), and what came of it: "done", or what it rejected with. */
  async function signOutNow(scope?: "global" | "local"): Promise<unknown> {
    let outcome: unknown = "done";
    await act(async () => {
      await current()
        .signOut(scope)
        .catch((err: unknown) => {
          outcome = err;
        });
    });
    return outcome;
  }

  /** Nothing changed: still signed in as user-a, here (the stored session too), nothing recorded or forgotten. */
  function expectStillSignedIn() {
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-a", accessToken: "user-a-token" });
    expect(stored?.user.id).toBe("user-a");
    expect(signOut).not.toHaveBeenCalled();
    expect(lastUserSignOut()).toBeNull();
    expect(keptOfferToken()).toBe(OFFER);
  }

  beforeEach(() => {
    supabaseSays(session("user-a"));
    keepOfferToken(OFFER);
  });

  it("succeeds: every session ended on Supabase Auth with this session's token, then this browser's; signed out", async () => {
    expect(await signOutNow()).toBe("done");
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    expect(adminSignOut.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]);
    expect(stored).toBeNull();
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
    expect(lastUserSignOut()).toMatchObject({ userId: "user-a" });
    expect(keptOfferToken()).toBeNull();
  });

  it.each([
    ["offline", new AuthRetryableFetchError("Failed to fetch", 0)],
    ["a 5xx", new AuthApiError("Internal server error", 500, "unexpected_failure")],
    ["a 429", new AuthApiError("Too many requests", 429, "over_request_rate_limit")],
  ])("fails (%s): rejects with SignOutEverywhereError, and this browser stays signed in", async (_case, error) => {
    adminSignOut.mockResolvedValueOnce({ data: null, error });
    const outcome = await signOutNow();
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(outcome).toMatchObject({ message: "Couldn’t sign out everywhere. Check your connection and try again.", cause: error });
    expectStillSignedIn();
  });

  it("fails when the request throws: rejected the same way, still signed in", async () => {
    const thrown = new TypeError("Failed to fetch");
    adminSignOut.mockRejectedValueOnce(thrown);
    const outcome = await signOutNow();
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(outcome).toMatchObject({ cause: thrown });
    expectStillSignedIn();
  });

  it("fails when the session can't be read (an expired token that can't be refreshed offline): still signed in", async () => {
    const error = new AuthRetryableFetchError("Failed to fetch", 0);
    getSession.mockResolvedValueOnce({ data: { session: null }, error });
    const outcome = await signOutNow();
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(adminSignOut).not.toHaveBeenCalled();
    expectStillSignedIn();
  });

  it("can be tried again after a failure, and then signs out", async () => {
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthRetryableFetchError("Failed to fetch", 0) });
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(await signOutNow()).toBe("done");
    expect(adminSignOut).toHaveBeenCalledTimes(2);
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
  });

  it.each([
    ["401", new AuthApiError("invalid JWT", 401, "bad_jwt")],
    ["403", new AuthApiError("Session not found", 403, "session_not_found")],
    ["404", new AuthApiError("User not found", 404, "user_not_found")],
  ])("a %s (the session or account had already ended, as auth-js reads it) signs out here", async (_case, error) => {
    adminSignOut.mockResolvedValueOnce({ data: null, error });
    expect(await signOutNow()).toBe("done");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
  });

  it("a local sign-out works offline: this browser's session goes, and it resolves", async () => {
    signOut.mockImplementationOnce(async () => {
      // auth-js: removed here even though the request failed.
      stored = null;
      listener?.("SIGNED_OUT", null);
      return { error: new AuthRetryableFetchError("Failed to fetch", 0) };
    });
    expect(await signOutNow("local")).toBe("done");
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(stored).toBeNull();
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" });
  });
});

describe("AuthProvider: confirmForgotPassword ends every session, and says when it couldn't", () => {
  /** The recovery code signs in (verifyOtp); the session is then this account's. */
  function recoverySignsIn() {
    verifyOtp.mockImplementationOnce(async () => {
      stored = session("user-a");
      listener?.("SIGNED_IN", stored);
      return { data: {}, error: null };
    });
  }

  it("sets the password, then ends every session and this one", async () => {
    recoverySignsIn();
    await act(async () => {
      await current().confirmForgotPassword("a@example.com", " 123456 ", "Hunter22x");
    });
    expect(verifyOtp).toHaveBeenCalledWith({ email: "a@example.com", token: "123456", type: "recovery" });
    expect(updateUser).toHaveBeenCalledWith({ password: "Hunter22x" });
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    expect(updateUser.mock.invocationCallOrder[0]).toBeLessThan(adminSignOut.mock.invocationCallOrder[0]);
    expect(current().status).toBe("signed-out");
  });

  it("rejects with SignOutEverywhereError when the sign-out fails, keeping the recovery session for signOut() to try again", async () => {
    recoverySignsIn();
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("Internal server error", 500, "unexpected_failure") });
    let outcome: unknown;
    await act(async () => {
      await current()
        .confirmForgotPassword("a@example.com", "123456", "Hunter22x")
        .catch((err: unknown) => {
          outcome = err;
        });
    });
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(signOut).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });

    expect(await act(async () => current().signOut())).toBeUndefined();
    expect(adminSignOut).toHaveBeenCalledTimes(2);
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
  });
});

describe("AuthProvider: signOut in the demo (no Supabase)", () => {
  it("signs out at once, global or local, without a client", async () => {
    cleanup();
    configured = false;
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    keepOfferToken("T".repeat(40) + "k_-");
    await act(async () => {
      await current().signOut("local");
    });
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" });
    await act(async () => {
      await current().signOut();
    });
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
    expect(keptOfferToken()).toBeNull();
    expect(getSession).not.toHaveBeenCalled();
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe("AuthProvider: getAccessTokenFor reads the session when it's called", () => {
  it("resolves the token only while the stored session is that account's, whatever React last rendered", async () => {
    supabaseSays(session("user-a"));
    await expect(current().getAccessTokenFor({ userId: "user-a" })).resolves.toBe("user-a-token");
    // Another tab signs in as B: storage has B's session before this tab's state says so.
    stored = session("user-b");
    expect(current().userId).toBe("user-a");
    await expect(current().getAccessTokenFor({ userId: "user-a" })).rejects.toBeInstanceOf(SessionExpiredError);
    await expect(current().getAccessTokenFor({ userId: "user-b" })).resolves.toBe("user-b-token");
    stored = null;
    await expect(current().getAccessTokenFor({ userId: "user-a" })).rejects.toBeInstanceOf(SessionExpiredError);
  });
});

describe("sign-out-signal", () => {
  it("endsSession: the same account, recorded at or after the session was first seen", () => {
    expect(endsSession({ userId: "a", at: 100 }, "a", 100)).toBe(true);
    expect(endsSession({ userId: "a", at: 99 }, "a", 100)).toBe(false);
    expect(endsSession({ userId: "b", at: 200 }, "a", 100)).toBe(false);
    expect(endsSession(null, "a", 100)).toBe(false);
    expect(endsSession({ userId: "a", at: 200 }, undefined, 100)).toBe(false);
  });

  it("ignores a damaged or foreign stored value", () => {
    localStorage.setItem("sheltuh:user-sign-out", "{not json");
    expect(lastUserSignOut()).toBeNull();
    localStorage.setItem("sheltuh:user-sign-out", JSON.stringify({ userId: 1, at: "x" }));
    expect(lastUserSignOut()).toBeNull();
  });

  it("without BroadcastChannel, another tab's sign-out arrives by the storage event", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const heard = vi.fn();
    const stop = onUserSignOut(heard);
    announceUserSignOut("user-a", 5);
    // A storage event only reaches *other* tabs: dispatch the one they'd get.
    window.dispatchEvent(
      new StorageEvent("storage", { key: "sheltuh:user-sign-out", newValue: localStorage.getItem("sheltuh:user-sign-out") }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: "something-else", newValue: "{}" }));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith({ userId: "user-a", at: 5 });
    stop();
  });
});
