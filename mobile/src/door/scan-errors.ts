import { ApiError } from "~/api/client";
import type { UnverifiedReason } from "~/shared";

/**
 * A thrown scan error, read for the Not-verified panel: the web's `unverifiedReason` (lib/check-in/door-copy.ts)
 * for the app's own ApiError. Aborts, the 8-second timeout and anything unexpected count as "couldn't reach
 * Sheltüh".
 */
export function unverifiedReasonOf(error: unknown): UnverifiedReason {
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
