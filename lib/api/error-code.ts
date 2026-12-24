import { ApiError } from "./client";

/** The `code` an ApiError's body carries ("has_account", "recent_sign_in_required"), if the error is one with a code. */
export function apiErrorCode(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const code = err.body?.code;
  return typeof code === "string" ? code : null;
}
