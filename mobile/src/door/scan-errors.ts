import { ApiError, RequestAbortedError, SignInNotRenewedError } from "~/api/client";
import type { AppUnverifiedReason } from "./door-result";

/**
 * The account's sign-in had expired and couldn't be renewed (or not in time), so Sheltüh was never asked. Whether the
 * phone has signal or not, that's what has to be put right.
 */
export function isSignInExpired(error: unknown): boolean {
  return error instanceof SignInNotRenewedError || (error instanceof RequestAbortedError && error.duringSignIn);
}

/**
 * A thrown scan error, read for the Not-verified panel: the web's `unverifiedReason` (lib/check-in/door-copy.ts)
 * for the app's own ApiError. Aborts, the 8-second timeout and anything unexpected count as "couldn't reach
 * Sheltüh", unless the request was still waiting for the sign-in to be renewed.
 */
export function unverifiedReasonOf(error: unknown): AppUnverifiedReason {
  if (isSignInExpired(error)) return "sign-in-expired";
  if (!(error instanceof ApiError) || error.status === 0) return "network";
  if (error.status === 429) return "rate-limited";
  if (error.status === 401) return "signed-out";
  if (error.status === 403 || error.status === 404) return "no-access";
  if (error.status === 400 || error.status === 413) return "unsendable";
  return "server";
}

/**
 * Whether the server couldn't be reached at all: no answer (no connection, the timeout, an abort) or a 5xx. Only
 * then may the Offline door offer staff the choice; a 4xx is an answer (signed out, no access, too many scans).
 */
export function isUnreachable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === 0 || error.status >= 500;
}
