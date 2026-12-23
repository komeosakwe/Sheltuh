import type { ApiClient } from "./client";
import { getBlocks } from "./people";

/**
 * GET and PUT /me/privacy: the account's privacy choices (App v8 F6), with its token. Kept here until the type reaches
 * the shared modules (server branch: the privacy settings API).
 */
export interface PrivacySettings {
  /** On Who's going lists. Off: counted, never shown. */
  showAsGoing: boolean;
  /** Been to on the account's profile, for other people. Off: only the account sees it. */
  showBeenTo: boolean;
  /** Anyone can follow. Off: each new follower is approved first. */
  openFollows: boolean;
}

export function getPrivacy(api: ApiClient, signal?: AbortSignal): Promise<PrivacySettings> {
  return api.request<PrivacySettings>("/me/privacy", { signal });
}

/** Saves all three (PUT); answers them as the server has them now. */
export function savePrivacy(api: ApiClient, settings: PrivacySettings): Promise<PrivacySettings> {
  return api.request<PrivacySettings>("/me/privacy", { method: "PUT", body: settings });
}

/** How many people the account has blocked, from the first page of its blocks: "3", or "50+" when there are more pages. */
export async function getBlockedCount(api: ApiClient, signal?: AbortSignal): Promise<string> {
  const { items, nextCursor } = await getBlocks(api, null, signal);
  return nextCursor ? `${items.length}+` : String(items.length);
}
