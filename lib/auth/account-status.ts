"use client";

import { isAuthApiError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { loadSupabaseBrowserClient } from "@/lib/supabase/lazy-browser";

/**
 * Whether the account an access token belongs to still exists, asked of Supabase Auth itself (GET /user with that
 * token): for when our API refuses a token (a 401) and that may be because the account was deleted, e.g. by a
 * DELETE /api/me whose answer never arrived. `gone`: Supabase Auth answered `user_not_found` (it looks the user up
 * before the session, so a deleted account says so even though its sessions went with it). `exists`: anything else
 * it answered (the user, or a refusal for another reason: an ended session, an expired token). `unknown`: it
 * couldn't be asked, or failed (offline, a timeout, a 5xx, or accounts aren't configured here).
 */
export type AccountStatus = "gone" | "exists" | "unknown";

export async function accountStatusForToken(token: string): Promise<AccountStatus> {
  let client: Awaited<ReturnType<typeof loadSupabaseBrowserClient>>;
  try {
    client = await loadSupabaseBrowserClient();
  } catch {
    // The SDK couldn't be loaded (offline): no answer about the account.
    return "unknown";
  }
  if (!client) return "unknown";
  try {
    const { data, error } = await client.auth.getUser(token);
    if (!error) return data.user ? "exists" : "unknown";
    if (isAuthApiError(error) && error.code === "user_not_found") return "gone";
    if (isAuthRetryableFetchError(error)) return "unknown";
    // A refusal (4xx) means it answered for this token; a 5xx is no answer about the account.
    return isAuthApiError(error) && error.status < 500 ? "exists" : "unknown";
  } catch {
    // auth-js reports failures in `error`; anything thrown is a request that never got an answer.
    return "unknown";
  }
}
