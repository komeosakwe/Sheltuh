/** The words for AuthConnectionError: short, and something the person can do. */
export const AUTH_CONNECTION_FAILED = "Couldn’t connect. Check your connection and try again.";

/**
 * Supabase's SDK, loaded only when it's needed (lib/supabase/lazy-browser.ts),
 * couldn't be downloaded: offline, or the download failed. Nothing was sent to
 * Supabase Auth; trying again downloads it again. `cause` is what the
 * download threw.
 */
export class AuthConnectionError extends Error {
  constructor(cause: unknown) {
    super(AUTH_CONNECTION_FAILED, { cause });
    this.name = "AuthConnectionError";
  }
}
