import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SessionStorage } from "./encrypted-storage";

/**
 * The app's Supabase client, for auth only (as the web's lib/supabase/browser.ts): the session is sent to
 * Sheltüh's own API as a Bearer token, never to Supabase's Data API. The session is kept encrypted
 * (src/auth/device-storage.ts); its refresh runs only while the app is in the foreground (AuthProvider).
 */
export function createAuthClient(url: string, publishableKey: string, storage: SessionStorage): SupabaseClient {
  return createClient(url, publishableKey, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
    },
  });
}
