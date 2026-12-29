import { isAuthError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { AuthConnectionError } from "./connection-error";
import { oauthErrorKind, type OAuthErrorKind } from "./oauth";

/**
 * The kind for a failed code exchange (what `completeOAuthSignIn` rejects
 * with). Apart from lib/auth/oauth.ts because it needs Supabase's error
 * checks, which only /auth/callback should load with its page.
 */
export function oauthExchangeErrorKind(err: unknown): OAuthErrorKind {
  // Sign-in's code (Supabase's SDK) didn't download: a connection problem too.
  if (err instanceof AuthConnectionError || isAuthRetryableFetchError(err)) return "network";
  if (isAuthError(err) && err.code) return oauthErrorKind(err.code, null);
  return "unknown";
}
