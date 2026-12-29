// @vitest-environment jsdom
import {
  AuthApiError,
  AuthRefreshDiscardedError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  type AuthChangeEvent,
  type Session,
} from "@supabase/supabase-js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthProvider,
  SessionAlreadyEndedError,
  SessionExpiredError,
  SIGN_OUT_EVERYWHERE_TIMEOUT_MS,
  SignOutEverywhereError,
  useAuth,
  type AuthContextValue,
} from "@/lib/auth/AuthContext";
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
// A forced refresh (after a bad_jwt): by default, the same account with a new token.
const refreshSession = vi.fn(async () => {
  const next: Session | null = stored ? { ...stored, access_token: `${stored.user.id}-token-2` } : null;
  stored = next;
  return { data: { session: next, user: next?.user ?? null }, error: null as Error | null };
});
// As auth-js answers: the account the code (or the session, for updateUser) is for.
const verifyOtp = vi.fn(async () => ({ data: { user: stored?.user ?? null, session: stored }, error: null }));
const updateUser = vi.fn(async () => ({ data: { user: stored?.user ?? null }, error: null }));
const client = {
  auth: {
    onAuthStateChange: (callback: (event: AuthChangeEvent, session: Session | null) => void) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
    // What's in storage right now (shared by every tab): read when called.
    getSession,
    refreshSession,
    signOut,
    verifyOtp,
    updateUser,
    admin: { signOut: adminSignOut },
  },
};
// The demo (no Supabase env) when false: no client at all.
let configured = true;
vi.mock("@/lib/supabase/config", () => ({
  SUPABASE_URL: "https://test.supabase.co",
  get isSupabaseConfigured() {
    return configured;
  },
}));
/** Where supabase-js stores the session for that URL: something stored there loads the client at once. */
const STORAGE_KEY = "sb-test-auth-token";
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

beforeEach(async () => {
  localStorage.clear();
  // A session may be stored, so the provider loads the client (lib/supabase/lazy-browser.ts) and subscribes.
  localStorage.setItem(STORAGE_KEY, "{}");
  stored = null;
  configured = true;
  signOut.mockClear();
  adminSignOut.mockClear();
  getSession.mockClear();
  refreshSession.mockClear();
  verifyOtp.mockClear();
  updateUser.mockClear();
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(listener).toBeDefined());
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
    let recordedFirst: unknown;
    signOut.mockImplementationOnce(async () => {
      // Recorded first, so other tabs can already tell when Supabase's sign-out reaches them.
      recordedFirst = lastUserSignOut();
      return { error: null };
    });
    await act(async () => {
      await current().signOut();
    });
    expect(adminSignOut).toHaveBeenCalledWith("user-a-token", "global");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(recordedFirst).toMatchObject({ userId: "user-a" });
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
  const STILL_SIGNED_IN = "Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.";
  const ALREADY_ENDED =
    "You were already signed out on this device, so we couldn’t sign out your other devices. Sign in again, then sign out to end them.";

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
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });
    expect(stored?.user.id).toBe("user-a");
    expect(signOut).not.toHaveBeenCalled();
    expect(lastUserSignOut()).toBeNull();
    expect(keptOfferToken()).toBe(OFFER);
  }

  /** Signed out here as the person's own sign-out (recorded, the accept link forgotten), the stored session gone. */
  async function expectSignedOutHere() {
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
    expect(lastUserSignOut()).toMatchObject({ userId: "user-a" });
    expect(keptOfferToken()).toBeNull();
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    await waitFor(() => expect(stored).toBeNull());
  }

  beforeEach(() => {
    supabaseSays(session("user-a"));
    keepOfferToken(OFFER);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("succeeds: every session ended on Supabase Auth with this session's token, then this browser's; signed out", async () => {
    expect(await signOutNow()).toBe("done");
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    expect(adminSignOut.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]);
    await expectSignedOutHere();
  });

  it("resolves without waiting for this browser's own /logout (its answer doesn't matter), which still removes the session", async () => {
    let answer: () => void = () => {};
    signOut.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => {
            stored = null;
            listener?.("SIGNED_OUT", null);
            resolve({ error: null });
          };
        }),
    );
    expect(await signOutNow()).toBe("done");
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
    expect(stored).not.toBeNull();
    act(() => answer());
    await waitFor(() => expect(stored).toBeNull());
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
  });

  it("the account itself gone (user_not_found): nothing left signed in anywhere, so done", async () => {
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("User not found", 404, "user_not_found") });
    expect(await signOutNow()).toBe("done");
    await expectSignedOutHere();
  });

  it.each([
    ["offline", new AuthRetryableFetchError("Failed to fetch", 0)],
    ["a 5xx", new AuthApiError("Internal server error", 500, "unexpected_failure")],
    ["a 429", new AuthApiError("Too many requests", 429, "over_request_rate_limit")],
    // Keyed on the code: a 401 or 403 that isn't one of the known ones isn't "done".
    ["a 401 without a known code", new AuthApiError("Unauthorized", 401, undefined)],
    ["a 403 not_admin", new AuthApiError("Forbidden", 403, "not_admin")],
  ])("fails (%s): rejects with SignOutEverywhereError, and this browser stays signed in", async (_case, error) => {
    adminSignOut.mockResolvedValueOnce({ data: null, error });
    const outcome = await signOutNow();
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(outcome).toMatchObject({ message: STILL_SIGNED_IN, cause: error });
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

  it.each([
    ["offline (an expired token that can't be refreshed)", new AuthRetryableFetchError("Failed to fetch", 0)],
    ["another tab refreshing it at the same moment", new AuthRefreshDiscardedError()],
  ])("fails when the session can't be read for a while (%s): still signed in", async (_case, error) => {
    getSession.mockResolvedValueOnce({ data: { session: null }, error });
    const outcome = await signOutNow();
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(adminSignOut).not.toHaveBeenCalled();
    expectStillSignedIn();
  });

  it(`fails after ${SIGN_OUT_EVERYWHERE_TIMEOUT_MS / 1000} seconds without an answer: still signed in`, async () => {
    vi.useFakeTimers();
    adminSignOut.mockImplementationOnce(() => new Promise(() => {}));
    let outcome: unknown;
    const done = current()
      .signOut()
      .catch((err: unknown) => {
        outcome = err;
      });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SIGN_OUT_EVERYWHERE_TIMEOUT_MS - 1);
    });
    expect(outcome).toBeUndefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await done;
    });
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expectStillSignedIn();
  });

  it("can be tried again after a failure, and then signs out", async () => {
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthRetryableFetchError("Failed to fetch", 0) });
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(await signOutNow()).toBe("done");
    expect(adminSignOut).toHaveBeenCalledTimes(2);
    await expectSignedOutHere();
  });

  it("bad_jwt (this device's clock is behind): refreshes the session and tries once more with the new token", async () => {
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("invalid JWT: token is expired", 403, "bad_jwt") });
    expect(await signOutNow()).toBe("done");
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(adminSignOut.mock.calls).toEqual([
      ["user-a-token", "global"],
      ["user-a-token-2", "global"],
    ]);
    await expectSignedOutHere();
  });

  it("bad_jwt again after the refresh: SignOutEverywhereError, still signed in (tried only once more)", async () => {
    const badJwt = new AuthApiError("invalid JWT", 401, "bad_jwt");
    adminSignOut.mockResolvedValueOnce({ data: null, error: badJwt }).mockResolvedValueOnce({ data: null, error: badJwt });
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(adminSignOut).toHaveBeenCalledTimes(2);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expectStillSignedIn();
  });

  it("bad_jwt and the refresh can't reach Supabase: SignOutEverywhereError, still signed in", async () => {
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") });
    refreshSession.mockResolvedValueOnce({ data: { session: null, user: null }, error: new AuthRetryableFetchError("Failed to fetch", 0) });
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(adminSignOut).toHaveBeenCalledTimes(1);
    expectStillSignedIn();
  });

  it("bad_jwt and the refresh is rate limited (429): SignOutEverywhereError, still signed in, to try again", async () => {
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") });
    const limited = new AuthApiError("Request rate limit reached", 429, "over_request_rate_limit");
    refreshSession.mockResolvedValueOnce({ data: { session: null, user: null }, error: limited });
    const outcome = await signOutNow();
    expect(outcome).toBeInstanceOf(SignOutEverywhereError);
    expect(outcome).toMatchObject({ cause: limited });
    expect(adminSignOut).toHaveBeenCalledTimes(1);
    expectStillSignedIn();
  });

  describe("bound to the account it started for: another account signed in meanwhile (another tab) is left alone", () => {
    /** Another tab signs in as user-b: storage has B's session (this tab hears of it later). */
    function anotherTabSignsInAsB() {
      stored = session("user-b");
    }

    /** B's session is untouched here: still stored, not signed out locally, nobody's sign-out announced. */
    function expectBLeftAlone() {
      expect(stored?.user.id).toBe("user-b");
      expect(signOut).not.toHaveBeenCalled();
      expect(adminSignOut.mock.calls.map(([jwt]) => jwt)).not.toContain("user-b-token");
      expect(adminSignOut.mock.calls.map(([jwt]) => jwt)).not.toContain("user-b-token-2");
      expect(lastUserSignOut()).toBeNull();
    }

    it("before anything is sent (this tab still shows A): nothing sent with B's token, SessionAlreadyEndedError", async () => {
      anotherTabSignsInAsB();
      expect(current().userId).toBe("user-a");
      const outcome = await signOutNow();
      expect(outcome).toBeInstanceOf(SessionAlreadyEndedError);
      expect(adminSignOut).not.toHaveBeenCalled();
      expectBLeftAlone();
      expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });
    });

    it("bad_jwt, and by the refresh it's B's session: no retry with B's token, SessionAlreadyEndedError", async () => {
      adminSignOut.mockImplementationOnce(async () => {
        anotherTabSignsInAsB();
        return { data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") };
      });
      const outcome = await signOutNow();
      expect(outcome).toBeInstanceOf(SessionAlreadyEndedError);
      expect(refreshSession).toHaveBeenCalledTimes(1);
      expect(adminSignOut.mock.calls).toEqual([["user-a-token", "global"]]);
      expectBLeftAlone();
    });

    it("A's sessions ended, and by then it's B's session here: done, but B's isn't ended here or announced", async () => {
      adminSignOut.mockImplementationOnce(async () => {
        anotherTabSignsInAsB();
        return { data: null, error: null };
      });
      expect(await signOutNow()).toBe("done");
      expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
      expectBLeftAlone();
      // A's own sign-out did happen: the accept link kept for A's round trip isn't left for B.
      expect(keptOfferToken()).toBeNull();
    });

    it("A's session already dead, and by then it's B's session here: SessionAlreadyEndedError, B's left alone", async () => {
      adminSignOut.mockImplementationOnce(async () => {
        anotherTabSignsInAsB();
        return { data: null, error: new AuthApiError("Session not found", 403, "session_not_found") };
      });
      expect(await signOutNow()).toBeInstanceOf(SessionAlreadyEndedError);
      expectBLeftAlone();
    });

    it("the same account signed in again meanwhile (a new session of A): still A's, so ended as usual", async () => {
      adminSignOut.mockImplementationOnce(async () => {
        stored = session("user-a", "2026-10-25T11:00:00Z");
        return { data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") };
      });
      expect(await signOutNow()).toBe("done");
      expect(adminSignOut.mock.calls).toEqual([
        ["user-a-token", "global"],
        ["user-a-token-2", "global"],
      ]);
      await expectSignedOutHere();
    });
  });

  describe(`after ${SIGN_OUT_EVERYWHERE_TIMEOUT_MS / 1000} seconds it has failed, so nothing more is sent`, () => {
    /** Starts signing out, lets the time limit pass, and returns what it rejected with. */
    async function timeOut(): Promise<unknown> {
      let outcome: unknown;
      const done = current()
        .signOut()
        .catch((err: unknown) => {
          outcome = err;
        });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_OUT_EVERYWHERE_TIMEOUT_MS);
        await done;
      });
      return outcome;
    }

    it("reading the session answers late: the sign-out isn't sent then", async () => {
      vi.useFakeTimers();
      let answer: () => void = () => {};
      getSession.mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve({ data: { session: stored }, error: null }))),
      );
      expect(await timeOut()).toBeInstanceOf(SignOutEverywhereError);
      await act(async () => answer());
      expect(adminSignOut).not.toHaveBeenCalled();
      expectStillSignedIn();
    });

    it("the bad_jwt answers late: no refresh then (nor a retry)", async () => {
      vi.useFakeTimers();
      let answer: () => void = () => {};
      adminSignOut.mockImplementationOnce(
        () =>
          new Promise((resolve) => (answer = () => resolve({ data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") }))),
      );
      expect(await timeOut()).toBeInstanceOf(SignOutEverywhereError);
      await act(async () => answer());
      expect(refreshSession).not.toHaveBeenCalled();
      expect(adminSignOut).toHaveBeenCalledTimes(1);
      expectStillSignedIn();
    });

    it("the refresh after a bad_jwt answers late: the retry isn't sent then", async () => {
      vi.useFakeTimers();
      adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") });
      let answer: () => void = () => {};
      refreshSession.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = () => {
              const next = stored && { ...stored, access_token: "user-a-token-2" };
              stored = next;
              resolve({ data: { session: next, user: next?.user ?? null }, error: null });
            };
          }),
      );
      expect(await timeOut()).toBeInstanceOf(SignOutEverywhereError);
      await act(async () => answer());
      expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
      expect(signOut).not.toHaveBeenCalled();
      expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });
    });
  });

  describe("this browser's session already dead: ended here too, SessionAlreadyEndedError (never 'done')", () => {
    it.each([
      [
        "session_not_found (e.g. another device signed out its other sessions)",
        () => adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("Session not found", 403, "session_not_found") }),
      ],
      [
        // What auth-js actually hands over for Supabase Auth's session_not_found (lib/fetch.js).
        "session_not_found, as auth-js reports it (AuthSessionMissingError)",
        () => adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthSessionMissingError() }),
      ],
      [
        "bad_jwt, then its refresh token is gone",
        () => {
          adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") });
          refreshSession.mockResolvedValueOnce({
            data: { session: null, user: null },
            error: new AuthApiError("Invalid Refresh Token: Refresh Token Not Found", 400, "refresh_token_not_found"),
          });
        },
      ],
      [
        "the session can't be read: its refresh token is gone",
        () =>
          getSession.mockResolvedValueOnce({
            data: { session: null },
            error: new AuthApiError("Invalid Refresh Token: Refresh Token Not Found", 400, "refresh_token_not_found"),
          }),
      ],
      ["the session can't be read: none", () => getSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthSessionMissingError() })],
      ["no session here at all", () => getSession.mockResolvedValueOnce({ data: { session: null }, error: null })],
    ])("%s", async (_case, arrange) => {
      arrange();
      const outcome = await signOutNow();
      expect(outcome).toBeInstanceOf(SessionAlreadyEndedError);
      expect(outcome).toMatchObject({ message: ALREADY_ENDED });
      // Signed out here (the person pressed Sign out), so Try again can't loop on a dead session.
      await expectSignedOutHere();
    });
  });

  it("a local sign-out works offline: this browser's session goes, and it resolves", async () => {
    signOut.mockImplementationOnce(async () => {
      // auth-js: removed here even though the request failed (the access token hadn't expired).
      stored = null;
      listener?.("SIGNED_OUT", null);
      return { error: new AuthRetryableFetchError("Failed to fetch", 0) };
    });
    expect(await signOutNow("local")).toBe("done");
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(stored).toBeNull();
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" });
  });

  it("signOutThisDevice: the person's own sign-out (recorded, the accept link forgotten), this browser only", async () => {
    await act(async () => {
      await current().signOutThisDevice("user-a");
    });
    expect(adminSignOut).not.toHaveBeenCalled();
    await expectSignedOutHere();
  });

  it("signOutThisDevice for A, with B signed in here since (another tab): B's left alone, nothing announced; resolves", async () => {
    stored = session("user-b");
    await act(async () => {
      await current().signOutThisDevice("user-a");
    });
    expect(signOut).not.toHaveBeenCalled();
    expect(stored?.user.id).toBe("user-b");
    expect(lastUserSignOut()).toBeNull();
    // A is gone from here: the accept link kept for A's round trip isn't left for B.
    expect(keptOfferToken()).toBeNull();
  });

  it("two Sign out buttons at once share one sign-out: one request, and both get its outcome (done)", async () => {
    let answer: () => void = () => {};
    adminSignOut.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ data: null, error: null }))));
    const outcomes: unknown[] = [];
    let both: Promise<unknown> = Promise.resolve();
    act(() => {
      both = Promise.all(
        [current().signOut(), current().signOut()].map((p) =>
          p.then(
            () => outcomes.push("done"),
            (err: unknown) => outcomes.push(err),
          ),
        ),
      );
    });
    await waitFor(() => expect(adminSignOut).toHaveBeenCalled());
    await act(async () => {
      answer();
      await both;
    });
    expect(outcomes).toEqual(["done", "done"]);
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    await expectSignedOutHere();
    // Over: the next Sign out is a new one.
    supabaseSays(session("user-a", "2026-10-25T12:00:00Z"));
    expect(await signOutNow()).toBe("done");
    expect(adminSignOut).toHaveBeenCalledTimes(2);
  });
});

describe("AuthProvider: a password reset ends every session, and says when it couldn't", () => {
  const OFFER = "T".repeat(40) + "k_-";

  /** The recovery code signs in (verifyOtp); the session is then this account's. */
  function recoverySignsIn() {
    verifyOtp.mockImplementationOnce(async () => {
      const recovery = session("user-a");
      stored = recovery;
      listener?.("SIGNED_IN", recovery);
      return { data: { user: recovery.user, session: recovery }, error: null };
    });
  }

  async function settle(run: () => Promise<void>): Promise<unknown> {
    let outcome: unknown = "done";
    await act(async () => {
      await run().catch((err: unknown) => {
        outcome = err;
      });
    });
    return outcome;
  }

  beforeEach(() => keepOfferToken(OFFER));

  it("sets the password, then ends every session and this one, without Sign out's side effects", async () => {
    recoverySignsIn();
    expect(await settle(() => current().confirmForgotPassword("a@example.com", " 123456 ", "Hunter22x"))).toBe("done");
    expect(verifyOtp).toHaveBeenCalledWith({ email: "a@example.com", token: "123456", type: "recovery" });
    expect(updateUser).toHaveBeenCalledWith({ password: "Hunter22x" });
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    expect(updateUser.mock.invocationCallOrder[0]).toBeLessThan(adminSignOut.mock.invocationCallOrder[0]);
    expect(current().status).toBe("signed-out");
    await waitFor(() => expect(stored).toBeNull());
    // Not the person's Sign out: an accept link kept in this tab stays, and nothing is announced.
    expect(keptOfferToken()).toBe(OFFER);
    expect(lastUserSignOut()).toBeNull();
  });

  it("rejects with SignOutEverywhereError when the sign-out fails, keeping the recovery session; finishPasswordReset tries again", async () => {
    recoverySignsIn();
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("Internal server error", 500, "unexpected_failure") });
    expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBeInstanceOf(
      SignOutEverywhereError,
    );
    expect(signOut).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });

    expect(await settle(() => current().finishPasswordReset())).toBe("done");
    expect(adminSignOut).toHaveBeenCalledTimes(2);
    expect(verifyOtp).toHaveBeenCalledTimes(1);
    expect(current().status).toBe("signed-out");
    await waitFor(() => expect(stored).toBeNull());
    expect(keptOfferToken()).toBe(OFFER);
    expect(lastUserSignOut()).toBeNull();
  });

  it("Try signing out again after another tab signed in as B: nothing sent with B's token, B's session left alone", async () => {
    recoverySignsIn();
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("Internal server error", 500, "unexpected_failure") });
    expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBeInstanceOf(
      SignOutEverywhereError,
    );
    supabaseSays(session("user-b"));

    expect(await settle(() => current().finishPasswordReset())).toBeInstanceOf(SessionAlreadyEndedError);
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    expect(signOut).not.toHaveBeenCalled();
    expect(stored?.user.id).toBe("user-b");
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-b" });
  });

  it("every session of the reset account ended, and by then it's B's session here: done, B's left alone", async () => {
    recoverySignsIn();
    adminSignOut.mockImplementationOnce(async () => {
      stored = session("user-b");
      return { data: null, error: null };
    });
    expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBe("done");
    expect(adminSignOut).toHaveBeenCalledExactlyOnceWith("user-a-token", "global");
    expect(signOut).not.toHaveBeenCalled();
    expect(stored?.user.id).toBe("user-b");
  });

  it("once the reset's sign-out is done, the reset account is forgotten: another finishPasswordReset sends nothing", async () => {
    recoverySignsIn();
    expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBe("done");
    supabaseSays(session("user-a", "2026-10-25T12:00:00Z"));
    expect(await settle(() => current().finishPasswordReset())).toBeInstanceOf(SessionAlreadyEndedError);
    expect(adminSignOut).toHaveBeenCalledTimes(1);
  });

  it("not knowing whose password it was (no user in auth-js's answers): nothing sent, SessionAlreadyEndedError", async () => {
    recoverySignsIn();
    updateUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    verifyOtp.mockReset();
    verifyOtp.mockImplementationOnce(async () => {
      stored = session("user-a");
      listener?.("SIGNED_IN", stored);
      return { data: { user: null, session: stored }, error: null };
    });
    expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBeInstanceOf(
      SessionAlreadyEndedError,
    );
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(stored?.user.id).toBe("user-a");
  });

  describe("finishPasswordResetHere (Sign out of this device only, after a failed reset sign-out)", () => {
    async function resetWhoseSignOutFails() {
      recoverySignsIn();
      adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("Internal server error", 500, "unexpected_failure") });
      expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBeInstanceOf(
        SignOutEverywhereError,
      );
    }

    it("still the reset account's session: ended here (not the person's own sign-out), and the account forgotten", async () => {
      await resetWhoseSignOutFails();
      expect(await settle(() => current().finishPasswordResetHere())).toBe("done");
      expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
      expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "session" });
      expect(lastUserSignOut()).toBeNull();
      expect(keptOfferToken()).toBe(OFFER);
      expect(await settle(() => current().finishPasswordReset())).toBeInstanceOf(SessionAlreadyEndedError);
      expect(adminSignOut).toHaveBeenCalledTimes(1);
    });

    it("another account's session here by now (another tab): left alone; resolves", async () => {
      await resetWhoseSignOutFails();
      supabaseSays(session("user-b"));
      expect(await settle(() => current().finishPasswordResetHere())).toBe("done");
      expect(signOut).not.toHaveBeenCalled();
      expect(stored?.user.id).toBe("user-b");
      expect(current()).toMatchObject({ status: "signed-in", userId: "user-b" });
    });
  });

  it("finishPasswordReset with no reset confirmed here: sends nothing", async () => {
    supabaseSays(session("user-b"));
    expect(await settle(() => current().finishPasswordReset())).toBeInstanceOf(SessionAlreadyEndedError);
    expect(getSession).not.toHaveBeenCalled();
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("rejects with SessionAlreadyEndedError when the recovery session was already dead, and ends it here", async () => {
    recoverySignsIn();
    adminSignOut.mockResolvedValueOnce({ data: null, error: new AuthApiError("Session not found", 403, "session_not_found") });
    expect(await settle(() => current().confirmForgotPassword("a@example.com", "123456", "Hunter22x"))).toBeInstanceOf(
      SessionAlreadyEndedError,
    );
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    expect(current().status).toBe("signed-out");
    expect(keptOfferToken()).toBe(OFFER);
  });
});

describe("AuthProvider: signOut in the demo (no Supabase)", () => {
  it("signs out at once, global, local or this device only, without a client", async () => {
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
    await act(async () => {
      await current().signOutThisDevice(undefined);
    });
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
    expect(getSession).not.toHaveBeenCalled();
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe("AuthProvider: signing out everywhere with no account seen in this tab", () => {
  it("sends nothing (not even a session read) and rejects SessionAlreadyEndedError, leaving any stored session alone", async () => {
    // Stored (say, by another tab) but never reported to this one.
    stored = session("user-b");
    let outcome: unknown = "done";
    await act(async () => {
      await current()
        .signOut()
        .catch((err: unknown) => {
          outcome = err;
        });
    });
    expect(outcome).toBeInstanceOf(SessionAlreadyEndedError);
    expect(getSession).not.toHaveBeenCalled();
    expect(adminSignOut).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(stored?.user.id).toBe("user-b");
    expect(lastUserSignOut()).toBeNull();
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
