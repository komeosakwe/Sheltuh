import { ApiError, type ApiClient } from "~/api/client";
import { getGoingCount } from "~/api/events";
import { getWhosGoingStatus } from "~/api/going";

/**
 * Whether E4's "Show me as going" can work, read before Pay. Once the tickets are issued the app joins Who's Going
 * (PUT /events/{id}/going/me), which private.set_going refuses when Who's Going isn't open for the event (404: the
 * host switched it off) or the account has no Who's Going profile (409 `no_profile`). Both can be known before Pay:
 * the public summary's `closed`, and GET /going/me's `hasProfile`. A suspended profile can't be (403, told on E5).
 * `unknown`: not read (signed out, offline, an answer that isn't one), so the toggle stays as it is.
 */
export type ShowGoingCheck = "unknown" | "ok" | "no_profile" | "closed" | "hidden";

export async function readShowGoing(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<ShowGoingCheck> {
  const [summary, status] = await Promise.allSettled([
    getGoingCount(api, { id: eventId, ticketingMode: "sheltuh" }, signal),
    getWhosGoingStatus(api, eventId, signal),
  ]);
  if (summary.status === "fulfilled" && summary.value?.closed === true) return "closed";
  if (status.status === "fulfilled" && typeof status.value?.hasProfile === "boolean") {
    if (!status.value.hasProfile) return "no_profile";
    // The account-wide "Show me as going" is off: joining would count them and show them to nobody.
    return status.value.goingHidden ? "hidden" : "ok";
  }
  return "unknown";
}

/** Why the toggle is off and can't be turned on (one line under it), or null when it can work. */
export function showGoingUnavailable(check: ShowGoingCheck): string | null {
  switch (check) {
    case "no_profile":
      return "You’ll need a profile first. Make one in Me, under Edit profile.";
    case "hidden":
      return "You’ve turned this off for every event. Turn it on in Me, under Privacy.";
    case "closed":
      return "Who’s going is off for this event.";
    default:
      return null;
  }
}

/** E5's line when the buyer wasn't shown as going: no profile (a link to make one), or anything else that failed. */
export type GoingNote = "profile" | "failed";

export const GOING_PROFILE_LINK = "Set up your profile to appear in Who’s going";
export const GOING_NOT_SHOWN = "Couldn’t add you to Who’s going. Try again from the event page.";

/** What a refused join means on E5: 409 is `no_profile`; anything else (403, 404, offline) just didn't work. */
export function goingNoteFor(failure: unknown): GoingNote {
  return failure instanceof ApiError && failure.status === 409 ? "profile" : "failed";
}
