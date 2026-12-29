import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthConnectionError } from "@/lib/auth/connection-error";
import type { endEverySession } from "@/lib/auth/end-every-session";
import { isSupabaseConfigured, SUPABASE_URL } from "./config";

/**
 * Supabase's browser SDK (about 60 KB of compressed JavaScript) is loaded only
 * when it's needed: at once when this browser may have a session stored (so a
 * signed-in visit restores it as before), otherwise on the first account action
 * (signing in, signing up, a reset code, the OAuth callback) or when another
 * tab stores a session. Signed-out visitors browsing the site never download it.
 *
 * Nothing here imports the SDK itself (types only), so this module can sit in
 * every page's bundle; lib/supabase/browser.ts and lib/auth/end-every-session.ts,
 * which do, are imported only from `loadSupabaseBrowserClient`, together, so
 * signing out everywhere never waits on a download of its own (eslint.config.mjs
 * keeps browser.ts's getter to this module).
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

/** The client, and the code that signs out every session of an account (it needs the SDK's error checks). */
export interface SupabaseBrowserKit {
  client: SupabaseClient;
  endEverySession: typeof endEverySession;
}

let pending: Promise<SupabaseBrowserKit | undefined> | undefined;
let loaded: SupabaseBrowserKit | undefined;
const listeners = new Set<(client: SupabaseClient) => void>();

/**
 * The client and lib/auth/end-every-session.ts, downloading both the first
 * time. Undefined in the demo. Rejects with AuthConnectionError if they can't
 * be downloaded (offline); the next call tries again.
 */
export function loadSupabaseBrowserKit(): Promise<SupabaseBrowserKit | undefined> {
  if (!isSupabaseConfigured) return Promise.resolve(undefined);
  pending ??= Promise.all([import("./browser"), import("@/lib/auth/end-every-session")])
    .catch((err: unknown) => {
      throw new AuthConnectionError(err);
    })
    .then(([browser, ending]) => {
      const client = browser.getSupabaseBrowserClient();
      if (!client) return undefined;
      if (!loaded) {
        loaded = { client, endEverySession: ending.endEverySession };
        // Before anyone awaiting this goes on, so an account action's events reach AuthProvider's subscription.
        for (const listener of listeners) listener(client);
      }
      return loaded;
    })
    .catch((err: unknown) => {
      pending = undefined;
      throw err;
    });
  return pending;
}

/** The browser's Supabase client: loadSupabaseBrowserKit's. */
export async function loadSupabaseBrowserClient(): Promise<SupabaseClient | undefined> {
  return (await loadSupabaseBrowserKit())?.client;
}

/** The client if the SDK has already been loaded in this tab, else undefined (nothing is loaded). Never in the demo. */
export function loadedSupabaseBrowserClient(): SupabaseClient | undefined {
  return isSupabaseConfigured ? loaded?.client : undefined;
}

/**
 * Calls `listener` with the client once the SDK has loaded (at once if it
 * already has). Returns the function that stops it.
 */
export function onSupabaseBrowserClient(listener: (client: SupabaseClient) => void): () => void {
  listeners.add(listener);
  if (loaded) listener(loaded.client);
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
