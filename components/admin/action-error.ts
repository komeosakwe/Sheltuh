import { ApiError } from "@/lib/api/client";
import { SessionExpiredError } from "@/lib/auth/session-token";

/** A failed action's message: the API's for a 4xx, an expired session's, otherwise `fallback`. */
export function actionErrorText(err: unknown, fallback: string): string {
  if (err instanceof SessionExpiredError) return "Your session has expired. Sign in again to continue.";
  return err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : fallback;
}
