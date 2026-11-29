import type { CheckInInput, CheckInResult, CheckInSummary, UndoCheckInInput, UndoCheckInResult } from "~/shared";
import type { ApiClient } from "./client";

/**
 * Door check-in (docs/architecture.md, "Check-in"): the approved organiser who owns the event, or an admin for
 * a platform-managed organiser's event. ApiError 404 for anyone else's event, 403 without an approved organiser,
 * 409 for an event whose tickets are sold elsewhere, 401 signed out. The scan and undo (A2) are typed here now.
 */
export type { CheckInInput, CheckInResult, UndoCheckInInput, UndoCheckInResult };

export const checkInsPath = (eventId: string) => `/organisers/me/events/${encodeURIComponent(eventId)}/check-ins`;

/** Live counters and the newest 20 log entries. */
export function getCheckInSummary(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<CheckInSummary> {
  return api.request<CheckInSummary>(checkInsPath(eventId), { signal });
}
