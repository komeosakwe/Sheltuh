import type { SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured, SUPABASE_URL } from "./config";

/**
 * Supabase's browser SDK (about 60 KB of compressed JavaScript) is loaded only
 * when it's needed: at once when this browser may have a session stored (so a
 * signed-in visit restores it as before), otherwise on the first account action
 * (signing in, signing up, a reset code, the OAuth callback) or when another
 * tab stores a session. Signed-out visitors browsing the site never download it.
 *
 * Nothing here imports the SDK itself (types only), so this module can sit in
 * every page's bundle; lib/supabase/browser.ts, which does, is imported only
 * from `loadSupabaseBrowserClient`.
 */

/**
 * The localStorage key Supabase keeps this browser's session under: supabase-js's
 * own default (`sb-<first label of the project's host>-auth-token`), which
 * lib/supabase/browser.ts also passes as `storageKey`, so the two can't drift.
 * Undefined in the demo (no Supabase env) or if the URL can't be read.
 */
export function supabaseStorageKey(): string | undefined {
  if (!SUPABASE_URL) return undefined;
  try {
    return `sb-${new URL(SUPABASE_URL.trim()).hostname.split(".")[0]}-auth-token`;
  } catch {
    return undefined;
  }
}

/**
 * Whether this browser may have a Supabase session stored, read without the SDK.
 * True whenever it can't be told (no storage key, localStorage unavailable or
 * refusing), so then the SDK loads at once, as it always did.
 */
export function mayHaveStoredSession(): boolean {
  if (!isSupabaseConfigured) return false;
  const key = supabaseStorageKey();
  if (!key) return true;
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    return true;
  }
}

let pending: Promise<SupabaseClient | undefined> | undefined;
let loaded: SupabaseClient | undefined;
const listeners = new Set<(client: SupabaseClient) => void>();

/**
 * The browser's Supabase client (lib/supabase/browser.ts), loading the SDK the
 * first time. Undefined in the demo. Rejects if the SDK's code can't be
 * downloaded (offline); the next call tries again.
 */
export function loadSupabaseBrowserClient(): Promise<SupabaseClient | undefined> {
  if (!isSupabaseConfigured) return Promise.resolve(undefined);
  pending ??= import("./browser")
    .then(({ getSupabaseBrowserClient }) => {
      const client = getSupabaseBrowserClient();
      if (client && !loaded) {
        loaded = client;
        // Before anyone awaiting this goes on, so an account action's events reach AuthProvider's subscription.
        for (const listener of listeners) listener(client);
      }
      return client;
    })
    .catch((err: unknown) => {
      pending = undefined;
      throw err;
    });
  return pending;
}

/** The client if the SDK has already been loaded in this tab, else undefined (nothing is loaded). Never in the demo. */
export function loadedSupabaseBrowserClient(): SupabaseClient | undefined {
  return isSupabaseConfigured ? loaded : undefined;
}

/**
 * Calls `listener` with the client once the SDK has loaded (at once if it
 * already has). Returns the function that stops it.
 */
export function onSupabaseBrowserClient(listener: (client: SupabaseClient) => void): () => void {
  listeners.add(listener);
  if (loaded) listener(loaded);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Starts loading the SDK ahead of an account action (a sign-in form on show),
 * so submitting it doesn't wait for the download. A failure here is left to
 * that action, which loads it again and reports what goes wrong.
 */
export function preloadSupabaseBrowserClient(): void {
  loadSupabaseBrowserClient().catch(() => {
    // Reported by the action that needs the client (it tries the download again).
  });
}
