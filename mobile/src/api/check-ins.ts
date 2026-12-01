import type { CheckInInput, CheckInResult, CheckInSummary, UndoCheckInInput, UndoCheckInResult } from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * Door check-in (docs/architecture.md, "Check-in"): the approved organiser who owns the event, or an admin for
 * a platform-managed organiser's event. ApiError 404 for anyone else's event, 403 without an approved organiser,
 * 409 for an event whose tickets are sold elsewhere, 401 signed out. The scan and undo (A2) are typed here now.
 */
export type { CheckInInput, CheckInResult, UndoCheckInInput, UndoCheckInResult };

/** The event's check-ins path; an event id that isn't a uuid is a 404 without a request (as the API answers it). */
export function checkInsPath(eventId: string): string {
  if (!isUuid(eventId)) throw new ApiError(404, "Event not found.");
  return `/organisers/me/events/${eventId}/check-ins`;
}

/** Live counters and the newest 20 log entries. */
export async function getCheckInSummary(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<CheckInSummary> {
  return api.request<CheckInSummary>(checkInsPath(eventId), { signal });
}
