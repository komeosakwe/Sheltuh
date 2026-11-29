/** No session, or its refresh failed: the person has to sign in again. */
export class SignedOutError extends Error {
  constructor() {
    super("You’ve been signed out. Sign in again.");
    this.name = "SignedOutError";
  }
}

/**
 * "A currently valid access token", read fresh for every request (as the web's lib/auth/session-token.ts):
 * `getSession` reads the stored session and refreshes it first if it's expired. Concurrent callers share one
 * read, so a burst of requests never turns into a burst of refreshes.
 */
export function createAccessTokenReader(getSession: () => Promise<{ access_token: string } | null>): () => Promise<string> {
  let inFlight: Promise<string> | null = null;
  return () => {
    inFlight ??= getSession()
      .catch(() => null)
      .then((session) => {
        if (!session?.access_token) throw new SignedOutError();
        return session.access_token;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
