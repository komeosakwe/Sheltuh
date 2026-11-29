import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { ApiError, OFFLINE_MESSAGE, SignedOutError } from "~/api/client";

export { SignedOutError };

/** What Supabase's `auth.getSession()` resolves to (the part read here). */
export interface SessionRead {
  data: { session: { access_token: string } | null };
  error: unknown;
}

/**
 * "A currently valid access token", read fresh for every request: `getSession` reads the stored session and
 * refreshes it first if it's expired. Concurrent callers share one read, so a burst of requests never turns into
 * a burst of refreshes.
 *
 * A refresh that couldn't reach Supabase (AuthRetryableFetchError), or a read that threw, is ApiError 0: the
 * session is still stored and may well be good, so the phone is offline, not signed out. Only no session with no
 * retryable failure behind it is SignedOutError. (The web's lib/auth/session-token.ts reads every failure as an
 * expired session, which is why the app doesn't share it.)
 */
export function createAccessTokenReader(getSession: () => Promise<SessionRead>): () => Promise<string> {
  let inFlight: Promise<string> | null = null;
  return () => {
    inFlight ??= getSession()
      .then(
        ({ data, error }) => {
          if (data.session?.access_token) return data.session.access_token;
          if (error && isAuthRetryableFetchError(error)) throw new ApiError(0, OFFLINE_MESSAGE);
          throw new SignedOutError();
        },
        () => {
          throw new ApiError(0, OFFLINE_MESSAGE);
        },
      )
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
