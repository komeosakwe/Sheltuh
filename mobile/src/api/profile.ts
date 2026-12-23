import type { FollowedOrganiser, MemberProfile, Paginated, ProfileInput, ProfilePatchInput, ProfileRecord } from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { NotFoundError } from "./events";
import { isUuid } from "./ids";

/**
 * The account's own member profile (docs/architecture.md, "Member profiles"; the web's lib/api/profiles.ts), with its
 * token: the name other ticket holders see on Who's Going, a bio, an Instagram username, and whether other members may
 * open it, with their photo, cover, interests and links. Failures come back as the client's own ApiError (its `fieldErrors` go on the form's fields).
 */

/** The account's profile, or null when it hasn't made one (404). */
export async function getMyProfile(api: ApiClient, signal?: AbortSignal): Promise<ProfileRecord | null> {
  try {
    return await api.request<ProfileRecord>("/profiles/me", { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Makes the account's profile. `adultConfirmed` is the person's own tick (18 or over). 403: unconfirmed email. */
export function createMyProfile(api: ApiClient, displayName: string): Promise<ProfileRecord> {
  const body: ProfileInput = { displayName, adultConfirmed: true };
  return api.request<ProfileRecord>("/profiles/me", { method: "PUT", body });
}

/** Changes only the fields given (null clears the bio or the Instagram username). 404: no profile any more. */
export function updateMyProfile(api: ApiClient, changes: ProfilePatchInput): Promise<ProfileRecord> {
  return api.request<ProfileRecord>("/profiles/me", { method: "PATCH", body: changes });
}

/** The two images on a profile: the photo and the cover behind it. */
export type ProfileImage = "avatar" | "cover";

/** An upload on a slow connection takes longer than an answer. */
const UPLOAD_TIMEOUT_MS = 60_000;

/**
 * Sets the photo or the cover, a JPEG the phone has already cropped and shrunk (src/fan/account/pick-image.ts), and
 * answers with the profile. ApiError 400 for a file it can't read (`fieldErrors`), 429 past 20 a day, 503 for a cover
 * on a server without them yet.
 */
export function putProfileImage(api: ApiClient, image: ProfileImage, jpeg: Uint8Array<ArrayBuffer>): Promise<ProfileRecord> {
  return api.request<ProfileRecord>(`/profiles/me/${image}`, { method: "PUT", upload: { bytes: jpeg, type: "image/jpeg" }, timeoutMs: UPLOAD_TIMEOUT_MS });
}

/** Takes the photo or the cover off (204, also when there's none). */
export async function deleteProfileImage(api: ApiClient, image: ProfileImage): Promise<void> {
  await api.request<void>(`/profiles/me/${image}`, { method: "DELETE", noContent: true });
}

/** Another member's profile, or the account's own (`isYou`). NotFoundError for anything the account may not see. */
export async function getMemberProfile(api: ApiClient, profileId: string, signal?: AbortSignal): Promise<MemberProfile> {
  if (!isUuid(profileId)) throw new NotFoundError();
  try {
    return await api.request<MemberProfile>(`/profiles/${profileId}`, { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new NotFoundError(error.message);
    throw error;
  }
}

/** One page of a cursor list. */
export interface ListPage<T> {
  items: T[];
  /** Where the next page starts, or null at the end. */
  nextCursor: string | null;
}

export async function getPage<T>(api: ApiClient, path: string, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<T>> {
  const suffix = cursor ? `?${new URLSearchParams({ cursor }).toString()}` : "";
  const page = await api.request<Paginated<T>>(`${path}${suffix}`, { signal });
  return { items: page.items, nextCursor: page.nextCursor ?? null };
}

/** The hosts the account follows, most recent first, 50 a page. */
export function getFollowedHosts(api: ApiClient, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<FollowedOrganiser>> {
  return getPage<FollowedOrganiser>(api, "/me/following", cursor, signal);
}
