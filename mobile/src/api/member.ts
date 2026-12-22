import {
  adaptPublicEvent,
  type FavouriteEvent,
  type FavouriteIds,
  type FavouriteState,
  type FollowingIds,
  type FollowStatus,
  type OrganiserRecord,
  type Paginated,
  type SheltuhEvent,
} from "~/shared";
import { ApiError, RequestAbortedError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * A signed-in fan's own calls (the web's lib/api/favourites.ts and lib/api/follows.ts): saved events and followed
 * hosts, with the account's token (the client's default `auth`). An id that isn't a uuid never goes into a path:
 * it's a MemberError "not-found" with no request, as the API would answer it. Every failure but the caller's own
 * cancel (RequestAbortedError) comes back as a MemberError whose `kind` says what to tell the person.
 *
 * A follow never sends `notifyNewEvents`: the API leaves a new follow's emails off when it's left out, and turning
 * them on needs the person's own choice (Spam Act), which the app doesn't ask for yet.
 */

/** What went wrong, for the words: the session's over, the email isn't confirmed, a limit, too many tries, gone. */
export type MemberErrorKind = "signed-out" | "unverified" | "limit" | "rate-limited" | "not-found" | "refused" | "failed";

export class MemberError extends Error {
  constructor(
    public kind: MemberErrorKind,
    message: string,
    /** The HTTP status (0: no answer); undefined when no request was made. */
    public status?: number,
    /** How long the server asked us to wait (a 429), in milliseconds; null when it didn't say. */
    public retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "MemberError";
  }
}

/** The kind of an API error: 401 the session, 403 an unconfirmed email, 409 a limit, 429 too many, 404 gone. */
export function memberErrorKind(status: number): MemberErrorKind {
  switch (status) {
    case 401:
      return "signed-out";
    case 403:
      return "unverified";
    case 409:
      return "limit";
    case 429:
      return "rate-limited";
    case 404:
      return "not-found";
    case 400:
      // Following your own host page, the one 400 a well-formed call gets.
      return "refused";
    default:
      return "failed";
  }
}

/** Any failure as a MemberError; the caller's own cancel goes on as it came. */
export function toMemberError(error: unknown): MemberError | RequestAbortedError {
  if (error instanceof MemberError || error instanceof RequestAbortedError) return error;
  if (error instanceof ApiError) return new MemberError(memberErrorKind(error.status), error.message, error.status, error.retryAfterMs);
  return new MemberError("failed", error instanceof Error ? error.message : "Something went wrong.");
}

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toMemberError(error);
  }
}

function idPath(id: string, what: "Event" | "Host", path: (id: string) => string): string {
  if (!isUuid(id)) throw new MemberError("not-found", `${what} not found.`);
  return path(id);
}

const favouritePath = (eventId: string) => idPath(eventId, "Event", (id) => `/events/${id}/favourite`);
const followPath = (organiserId: string) => idPath(organiserId, "Host", (id) => `/organisers/${id}/follow`);

/** Saves an event (idempotent): resolves to whether it's saved. "limit" at 500 saved, "not-found" if unpublished. */
export function saveEvent(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<boolean> {
  return call(async () => (await api.request<FavouriteState>(favouritePath(eventId), { method: "PUT", signal })).favourited);
}

/** Removes a saved event (idempotent, an unpublished one's too): resolves to whether it's still saved. */
export function unsaveEvent(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<boolean> {
  return call(async () => (await api.request<FavouriteState>(favouritePath(eventId), { method: "DELETE", signal })).favourited);
}

/** Ids of every saved published event (at most 500), newest first. */
export function getSavedIds(api: ApiClient, signal?: AbortSignal): Promise<string[]> {
  return call(async () => (await api.request<FavouriteIds>("/favourites/ids", { signal })).eventIds);
}

/** A saved event, in the web's shape (as the feed's), with when it was saved. */
export interface SavedEvent {
  event: SheltuhEvent;
  savedAt: string;
}

export interface SavedEventPage {
  items: SavedEvent[];
  /** Where the next page starts, or null at the end. */
  nextCursor: string | null;
}

/** One page of saved published events, newest saved first (the server's default page of 20). */
export function getSavedEvents(api: ApiClient, cursor?: string | null, signal?: AbortSignal): Promise<SavedEventPage> {
  return call(async () => {
    const suffix = cursor ? `?${new URLSearchParams({ cursor }).toString()}` : "";
    const page = await api.request<Paginated<FavouriteEvent>>(`/favourites${suffix}`, { signal });
    return {
      items: page.items.map(({ favouritedAt, ...event }) => ({ event: adaptPublicEvent(event), savedAt: favouritedAt })),
      nextCursor: page.nextCursor ?? null,
    };
  });
}

/**
 * Follows a host (idempotent): resolves to whether they're followed. Needs a confirmed email ("unverified");
 * "refused" for one's own host page, "limit" at 500, "rate-limited" past 60 new follows an hour.
 */
export function followOrganiser(api: ApiClient, organiserId: string, signal?: AbortSignal): Promise<boolean> {
  // An empty body, never notifyNewEvents: a new follow's emails stay off.
  return call(async () => (await api.request<FollowStatus>(followPath(organiserId), { method: "POST", body: {}, signal })).following);
}

/** Unfollows (idempotent; 204). */
export function unfollowOrganiser(api: ApiClient, organiserId: string, signal?: AbortSignal): Promise<void> {
  return call(() => api.request<void>(followPath(organiserId), { method: "DELETE", noContent: true, signal }));
}

/** Ids of the approved hosts the account follows (at most 500), newest follow first. */
export function getFollowingIds(api: ApiClient, signal?: AbortSignal): Promise<string[]> {
  return call(async () => (await api.request<FollowingIds>("/me/following/ids", { signal })).organiserIds);
}

/** The account's own host (any status: pending, approved, rejected), or null when it has none. */
export function getMyOrganiser(api: ApiClient, signal?: AbortSignal): Promise<OrganiserRecord | null> {
  return call(async () => {
    try {
      return await api.request<OrganiserRecord>("/organisers/me", { signal });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  });
}
