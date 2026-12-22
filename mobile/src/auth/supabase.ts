import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SessionStorage } from "./encrypted-storage";

/**
 * Where the session is stored: supabase-js's own default name ("sb-<project ref>-auth-token"), set explicitly so the
 * app can read whose session is stored when it can't be refreshed (AuthProvider, offline).
 */
export function authStorageKey(url: string): string {
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

/**
 * The app's Supabase client, for auth only (as the web's lib/supabase/browser.ts): the session is sent to
 * Sheltüh's own API as a Bearer token, never to Supabase's Data API. The session is kept encrypted
 * (src/auth/device-storage.ts); its refresh runs only while the app is in the foreground (AuthProvider).
 */
export function createAuthClient(url: string, publishableKey: string, storage: SessionStorage): SupabaseClient {
  return createClient(url, publishableKey, {
    auth: {
      storage,
      storageKey: authStorageKey(url),
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
    },
  });
}

/**
 * A throwaway client for re-authenticating the signed-in account (the delete screen's "Confirm it's you"; native
 * social sign-in plan D6): its session lives in this client's memory only (never the phone's storage, never the
 * app's session), is never refreshed in the background, and is dropped with the client. It proves who's there and
 * carries a fresh sign-in for one call; AuthProvider signs it out when it isn't used.
 */
export function createReauthClient(url: string, publishableKey: string): SupabaseClient {
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      // Its own key, apart from the app's session (auth-js warns of two clients sharing one).
      storageKey: "sheltuh-reauth",
    },
  });
}
