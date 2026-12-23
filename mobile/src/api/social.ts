import type { BeenToItem, FollowMember, MemberFollow, MemberSocialCounts, PublicEvent } from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { NotFoundError } from "./events";
import { isUuid } from "./ids";
import { getPage, type ListPage } from "./profile";

/**
 * Members following members, and Been to (docs/architecture.md, "Following members" and "Been to"), with the account's
 * token. Members are told apart by `profileId` only; failures are the client's ApiError.
 */

const checked = (profileId: string): string => {
  if (!isUuid(profileId)) throw new NotFoundError();
  return profileId;
};

/** The API's own word for what went wrong (`no_profile`, `profile_hidden`, `follow_limit`, `requests_full`, `member_social_unavailable`). */
export function errorCode(error: unknown): string | null {
  return error instanceof ApiError && typeof error.body?.code === "string" ? error.body.code : null;
}

/** The server has the code but not its tables yet (503): follows, Been to and the privacy switches aren't there. */
export const isSocialUnavailable = (error: unknown): boolean => errorCode(error) === "member_social_unavailable";

/** Me's numbers. */
export function getSocialCounts(api: ApiClient, signal?: AbortSignal): Promise<MemberSocialCounts> {
  return api.request<MemberSocialCounts>("/me/social", { signal });
}

/** Follows, or asks to (`requested`, when they approve their followers). 409: `no_profile`, `profile_hidden`, `follow_limit`. 429 `requests_full`: too many people already wait for them, and no wait lifts it. */
export async function followMember(api: ApiClient, profileId: string): Promise<MemberFollow> {
  return api.request<MemberFollow>(`/profiles/${checked(profileId)}/follow`, { method: "POST" });
}

/** Unfollows, or takes a request back (idempotent). */
export async function unfollowMember(api: ApiClient, profileId: string): Promise<void> {
  await api.request<void>(`/profiles/${checked(profileId)}/follow`, { method: "DELETE", noContent: true });
}

/** The account's own lists, newest first. Only the account ever sees who's on them. */
export type MemberList = "followers" | "following" | "requests";
const LIST_PATHS = { followers: "/me/followers", following: "/me/following/members", requests: "/me/follow-requests" } as const;

export function getMemberList(api: ApiClient, list: MemberList, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<FollowMember>> {
  return getPage<FollowMember>(api, LIST_PATHS[list], cursor, signal);
}

/** Lets someone who asked follow the account. NotFoundError-like 404 when they've taken it back. */
export async function approveRequest(api: ApiClient, profileId: string): Promise<MemberFollow> {
  return api.request<MemberFollow>(`/me/follow-requests/${checked(profileId)}`, { method: "PUT" });
}

/** Declines (they aren't told). */
export async function declineRequest(api: ApiClient, profileId: string): Promise<void> {
  await api.request<void>(`/me/follow-requests/${checked(profileId)}`, { method: "DELETE", noContent: true });
}

/** Declines everyone waiting (they aren't told; idempotent). */
export function declineAllRequests(api: ApiClient): Promise<void> {
  return api.request<void>("/me/follow-requests", { method: "DELETE", noContent: true });
}

/** Takes a follower off the account's list (they aren't told). */
export async function removeFollower(api: ApiClient, profileId: string): Promise<void> {
  await api.request<void>(`/me/followers/${checked(profileId)}`, { method: "DELETE", noContent: true });
}

/** The past events the account was scanned into, latest first. */
export function getMyBeenTo(api: ApiClient, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<BeenToItem>> {
  return getPage<BeenToItem>(api, "/me/been-to", cursor, signal);
}

/** Another member's, while they show it. NotFoundError when they don't (or can't be seen). */
export async function getMemberBeenTo(api: ApiClient, profileId: string, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<PublicEvent>> {
  try {
    return await getPage<PublicEvent>(api, `/profiles/${checked(profileId)}/been-to`, cursor, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new NotFoundError(error.message);
    throw error;
  }
}
