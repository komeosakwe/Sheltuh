import type { MemberPrivacy, MemberPrivacyInput } from "~/shared";
import type { ApiClient } from "./client";
import { getBlocks } from "./people";

/** GET and PUT /me/privacy: the account's privacy choices (App v8 F6), with its token. */
export function getPrivacy(api: ApiClient, signal?: AbortSignal): Promise<MemberPrivacy> {
  return api.request<MemberPrivacy>("/me/privacy", { signal });
}

/** Changes only the ones given; answers all three as the server has them now. */
export function savePrivacy(api: ApiClient, changes: MemberPrivacyInput): Promise<MemberPrivacy> {
  return api.request<MemberPrivacy>("/me/privacy", { method: "PUT", body: changes });
}

/** How many people the account has blocked, from the first page of its blocks: "3", or "50+" when there are more pages. */
export async function getBlockedCount(api: ApiClient, signal?: AbortSignal): Promise<string> {
  const { items, nextCursor } = await getBlocks(api, null, signal);
  return nextCursor ? `${items.length}+` : String(items.length);
}
