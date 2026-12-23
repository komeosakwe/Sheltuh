import type { AccountSummary } from "~/shared";
import type { ApiClient } from "./client";

/** The account's own summary and username (docs/architecture.md, "Usernames"; the web's lib/api/me.ts), with its token. */

/** GET /me. ApiError 401 (signed out), 403 (email not confirmed). */
export function getMe(api: ApiClient, signal?: AbortSignal): Promise<AccountSummary> {
  return api.request<AccountSummary>("/me", { signal });
}

/**
 * Sets or changes the username (a leading "@" is dropped). ApiError 400 (fieldErrors.username), 409 `username_taken`,
 * 429 `username_change_too_soon` (`body.changeableAt`).
 */
export function setMyUsername(api: ApiClient, username: string): Promise<AccountSummary> {
  return api.request<AccountSummary>("/me/username", { method: "PUT", body: { username } });
}

/** Clears it: it's held for 30 days. Idempotent. */
export async function clearMyUsername(api: ApiClient): Promise<void> {
  await api.request<void>("/me/username", { method: "DELETE", noContent: true });
}
