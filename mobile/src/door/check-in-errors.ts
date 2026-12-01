import { ApiError } from "~/api/client";

/** Why an event's door can't open, as the placeholder screen (and A2's console) says it. */
export interface DoorProblem {
  title: string;
  body: string;
  /**
   * What the one action does: try the request again, re-check the session (never a sign-out: Supabase says
   * whether it's over), or go back to the list.
   */
  action: "retry" | "recheck" | "back";
}

/** The check-in summary's failure, in words (docs/architecture.md, "Check-in", "Who" and "External events"). */
export function doorProblemOf(error: unknown): DoorProblem {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 401:
        return {
          title: "Sheltüh didn’t accept this sign-in",
          body: "Check again: if the session has ended (say, after a sign-out or a new password on the website), you’ll be asked to sign in.",
          action: "recheck",
        };
      case 403:
        return {
          title: "For approved organisers",
          body: "Door check-in is for organisers Sheltüh has approved. Check your application on sheltuh.com.au.",
          action: "back",
        };
      case 404:
        return {
          title: "Event not found",
          body: "It may have been deleted, or it belongs to another organiser account. Only the organiser who owns an event can check people in.",
          action: "back",
        };
      case 409:
        return {
          title: "Tickets are sold elsewhere",
          body: "This event’s tickets are sold on another site, so there are no Sheltüh tickets to check at its door.",
          action: "back",
        };
      case 429:
        return { title: "Too many requests", body: "Wait a moment, then try again.", action: "retry" };
    }
  }
  // Status 0 carries the client's own words (offline, timed out, cut off); anything else gets fixed copy.
  return {
    title: "Couldn’t load check-in",
    body: error instanceof ApiError && error.status === 0 ? error.message : "Check your connection, then try again.",
    action: "retry",
  };
}
