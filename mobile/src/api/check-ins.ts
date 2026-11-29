import type { CheckInInput, CheckInResult, CheckInSummary, UndoCheckInInput, UndoCheckInResult } from "~/shared";
import type { ApiClient } from "./client";

/**
 * Door check-in (docs/architecture.md, "Check-in"): the approved organiser who owns the event, or an admin for
 * a platform-managed organiser's event. ApiError 404 for anyone else's event, 403 without an approved organiser,
 * 409 for an event whose tickets are sold elsewhere, 401 signed out.
 */
export type { CheckInInput, CheckInResult, UndoCheckInInput, UndoCheckInResult };

export const checkInsPath = (eventId: string) => `/organisers/me/events/${encodeURIComponent(eventId)}/check-ins`;

/** Live counters and the newest 20 log entries. */
export function getCheckInSummary(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<CheckInSummary> {
  return api.request<CheckInSummary>(checkInsPath(eventId), { signal });
}

/**
 * One scan: `requestId` is a fresh uuid per scan, reused for that scan's retries (and an offline let-in's sync),
 * so the server replays its first answer. Bodies stay far under the API's 1 KB.
 */
export function checkInTicket(api: ApiClient, eventId: string, input: CheckInInput, signal?: AbortSignal): Promise<CheckInResult> {
  return api.request<CheckInResult>(checkInsPath(eventId), { method: "POST", body: input, signal });
}

/** Reverses an admission (`checkInId`: the result's or a log entry's), with a reason of 3–200 characters. */
export function undoCheckIn(api: ApiClient, eventId: string, checkInId: string, input: UndoCheckInInput, signal?: AbortSignal): Promise<UndoCheckInResult> {
  return api.request<UndoCheckInResult>(`${checkInsPath(eventId)}/${encodeURIComponent(checkInId)}/undo`, {
    method: "POST",
    body: input,
    signal,
  });
}
