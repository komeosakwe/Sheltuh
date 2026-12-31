// @vitest-environment jsdom
/**
 * AuthProvider's sign-out against the real supabase-js client (only `fetch` stubbed): the requests it makes, and
 * how auth-js's own reading of Supabase Auth's answers reaches signOut's outcome. tests/AuthSignOut.test.tsx covers
 * the rest with a stand-in client.
 */
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, SessionAlreadyEndedError, SignOutEverywhereError, useAuth, type AuthContextValue } from "@/lib/auth/AuthContext";

const URL_BASE = "http://127.0.0.1:54321";
const PUBLISHABLE_KEY = "sb_publishable_contract-test";
/** supabase-js's own key for URL_BASE (sb-<host's first label>-auth-token), which AuthProvider looks for to load it. */
const STORAGE_KEY = "sb-127-auth-token";
const USER_JWT = "user-a-jwt";

interface Sent {
  method: string;
  url: string;
  headers: Headers;
}
let sent: Sent[] = [];
/** Supabase Auth's answer to each /logout, by scope. */
let logoutAnswer: (scope: string | null) => Response = () => new Response(null, { status: 204 });
/** Supabase Auth's answer to a refresh (/token?grant_type=refresh_token). */
let tokenAnswer: () => Response = () => new Response(JSON.stringify({ message: "not stubbed" }), { status: 404 });

const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  sent.push({ method: init?.method ?? "GET", url, headers: new Headers(init?.headers) });
  const parsed = new URL(url);
  if (parsed.pathname === "/auth/v1/logout") return logoutAnswer(parsed.searchParams.get("scope"));
  if (parsed.pathname === "/auth/v1/token") return tokenAnswer();
  return new Response(JSON.stringify({ message: "not stubbed" }), { status: 404, headers: { "Content-Type": "application/json" } });
});

let client: SupabaseClient | undefined;
vi.mock("@/lib/supabase/config", () => ({ isSupabaseConfigured: true, SUPABASE_URL: "http://127.0.0.1:54321" }));
vi.mock("@/lib/supabase/browser", () => ({ getSupabaseBrowserClient: () => client }));

function storedSession(): Session {
  return {
    access_token: USER_JWT,
    refresh_token: "user-a-refresh",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: "bearer",
    user: {
      id: "user-a",
      email: "a@example.com",
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-01-01T00:00:00Z",
    },
  };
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

async function signOutNow(): Promise<unknown> {
  let outcome: unknown = "done";
  await act(async () => {
    await current()
      .signOut()
      .catch((err: unknown) => {
        outcome = err;
      });
  });
  return outcome;
}

function json(status: number, body: object): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "X-Supabase-Api-Version": "2024-01-01" },
  });
}

beforeEach(async () => {
  sent = [];
  logoutAnswer = () => new Response(null, { status: 204 });
  tokenAnswer = () => new Response(JSON.stringify({ message: "not stubbed" }), { status: 404 });
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(storedSession()));
  // As lib/supabase/browser.ts makes it, but no refresh timer and our own fetch.
  client = createClient(URL_BASE, PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: "pkce", storageKey: STORAGE_KEY },
    global: { fetch: fetchStub },
  });
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" }));
});
afterEach(async () => {
  cleanup();
  captured.value = undefined;
  // Its visibility listener and BroadcastChannel outlive the provider: removed before the next test's client.
  await client?.auth.dispose();
  client = undefined;
});

describe("sign out everywhere, with the real supabase-js client", () => {
  it("POSTs /auth/v1/logout?scope=global with the user's own JWT and the publishable key, then ends this browser's session", async () => {
    expect(await signOutNow()).toBe("done");
    const [global, local] = sent;
    expect(global.method).toBe("POST");
    expect(global.url).toBe(`${URL_BASE}/auth/v1/logout?scope=global`);
    expect(global.headers.get("Authorization")).toBe(`Bearer ${USER_JWT}`);
    expect(global.headers.get("apikey")).toBe(PUBLISHABLE_KEY);
    // This browser's own, afterwards (not waited for).
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(local.url).toBe(`${URL_BASE}/auth/v1/logout?scope=local`);
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeNull());
    expect(current()).toMatchObject({ status: "signed-out", signedOutBy: "user" });
  });

  it("a 500: SignOutEverywhereError, and the stored session is still there (auth-js's own global sign-out would remove it)", async () => {
    logoutAnswer = () => json(500, { code: "unexpected_failure", message: "Internal server error" });
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(sent.map((request) => request.url)).toEqual([`${URL_BASE}/auth/v1/logout?scope=global`]);
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });
  });

  it("offline (fetch rejects): SignOutEverywhereError, still signed in", async () => {
    logoutAnswer = () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(current().status).toBe("signed-in");
  });

  it("403 session_not_found (this session was already revoked): SessionAlreadyEndedError, and it's ended here", async () => {
    logoutAnswer = () => json(403, { code: "session_not_found", message: "Session from session_id claim in JWT does not exist" });
    expect(await signOutNow()).toBeInstanceOf(SessionAlreadyEndedError);
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeNull());
    expect(current().status).toBe("signed-out");
  });

  it("403 bad_jwt, then the refresh is rate limited (429): SignOutEverywhereError, auth-js keeps the session, still signed in", async () => {
    logoutAnswer = () => json(403, { code: "bad_jwt", message: "invalid JWT: unable to parse or verify signature, token is expired" });
    tokenAnswer = () => json(429, { code: "over_request_rate_limit", message: "Request rate limit reached" });
    expect(await signOutNow()).toBeInstanceOf(SignOutEverywhereError);
    expect(sent.map((request) => new URL(request.url).pathname)).toEqual(["/auth/v1/logout", "/auth/v1/token"]);
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(current()).toMatchObject({ status: "signed-in", userId: "user-a" });
  });

  it("404 user_not_found (the account is gone): done", async () => {
    logoutAnswer = (scope) => (scope === "global" ? json(404, { code: "user_not_found", message: "User not found" }) : new Response(null, { status: 204 }));
    expect(await signOutNow()).toBe("done");
  });
});
