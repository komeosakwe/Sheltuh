import type { JoinWaitlistResult, WaitlistStatus } from "~/shared";
import { ApiError, INCOMPLETE_MESSAGE, RequestAbortedError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * A signed-in fan's waitlist calls for a sold-out event (lib/server/handlers/waitlist.ts; docs/design/app-fan-b4.md
 * §5.4), with the account's token (the client's default `auth`):
 * - GET /events/{id}/waitlist/status: whether the account is on the list, and the address masked;
 * - POST /events/{id}/waitlist: joins. The app never sends `email`: a member with a verified email is on the list at
 *   once ("joined", `alreadyJoined` when they were). The 202 "confirmation_sent" is kept for completeness: the server
 *   gives it to anyone else, but without an `email` an unconfirmed account gets a 400 for the field instead, which
 *   comes back here as "unconfirmed";
 * - DELETE /events/{id}/waitlist: leaves (204, idempotent).
 *
 * An id that isn't a uuid never goes into a path. Every failure but the caller's own cancel (RequestAbortedError)
 * comes back as a WaitlistError whose `kind` says what to tell the fan.
 */

/**
 * What went wrong: the session's over (401), the account's email isn't confirmed (a 400 for `email`), the waitlist is
 * closed or not open (409: ended, still on sale, ticketed elsewhere), the event isn't published (404), the waitlist is
 * busy (503), or anything else (no answer: status 0).
 */
export type WaitlistErrorKind = "signed-out" | "unconfirmed" | "closed" | "not-found" | "busy" | "failed";

export class WaitlistError extends Error {
  constructor(
    public kind: WaitlistErrorKind,
    message: string,
    /** The HTTP status (0: no answer); undefined when no request was made. */
    public status?: number,
    /** How long the server asked us to wait (a 503), in milliseconds; null when it didn't say. */
    public retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "WaitlistError";
  }
}

const EVENT_NOT_FOUND = "Event not found.";

/** The kind of an API error. A 400 is only ever the missing `email` (the app sends no other field). */
export function waitlistErrorKind(error: ApiError): WaitlistErrorKind {
  switch (error.status) {
    case 401:
      return "signed-out";
    case 400:
      return error.fieldErrors?.email ? "unconfirmed" : "failed";
    case 409:
      return "closed";
    case 404:
      return "not-found";
    case 503:
      return "busy";
    default:
      return "failed";
  }
}

/** Any failure as a WaitlistError; the caller's own cancel goes on as it came. */
export function toWaitlistError(error: unknown): WaitlistError | RequestAbortedError {
  if (error instanceof WaitlistError || error instanceof RequestAbortedError) return error;
  if (error instanceof ApiError) return new WaitlistError(waitlistErrorKind(error), error.message, error.status, error.retryAfterMs);
  return new WaitlistError("failed", error instanceof Error ? error.message : "Something went wrong.");
}

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toWaitlistError(error);
  }
}

function waitlistPath(eventId: string, suffix = ""): string {
  if (!isUuid(eventId)) throw new WaitlistError("not-found", EVENT_NOT_FOUND);
  return `/events/${eventId}/waitlist${suffix}`;
}

/** An answer that isn't the route's shape didn't really come from it (a captive portal's JSON, a cut-off body). */
function incomplete(): WaitlistError {
  return new WaitlistError("failed", INCOMPLETE_MESSAGE, 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether the account is on the event's waitlist (`maskedEmail`, the address on it, only when it is). */
export function getWaitlistStatus(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<WaitlistStatus> {
  return call(async () => {
    const data: unknown = await api.request<WaitlistStatus>(waitlistPath(eventId, "/status"), { signal });
    if (!isRecord(data) || typeof data.joined !== "boolean") throw incomplete();
    if (!data.joined) return { joined: false };
    if (typeof data.maskedEmail !== "string") throw incomplete();
    return { joined: true, maskedEmail: data.maskedEmail };
  });
}

/**
 * Joins the event's waitlist with the account's own verified email (idempotent: `alreadyJoined`). An empty body, never
 * `email`: an address typed into the app would get a confirmation link rather than joining.
 */
export function joinWaitlist(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<JoinWaitlistResult> {
  return call(async () => {
    const data: unknown = await api.request<JoinWaitlistResult>(waitlistPath(eventId), { method: "POST", body: {}, signal });
    if (!isRecord(data)) throw incomplete();
    if (data.status === "joined" && typeof data.maskedEmail === "string") {
      return { status: "joined", maskedEmail: data.maskedEmail, alreadyJoined: data.alreadyJoined === true };
    }
    if (data.status === "confirmation_sent" && typeof data.expiresInHours === "number") {
      return { status: "confirmation_sent", expiresInHours: data.expiresInHours };
    }
    throw incomplete();
  });
}

/**
 * Takes the account off the event's waitlist (its own entry and its verified email's; 204, idempotent). An id that
 * isn't a uuid can't have an entry, so it resolves with no request, as the API would answer.
 */
export function leaveWaitlist(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<void> {
  if (!isUuid(eventId)) return Promise.resolve();
  return call(() => api.request<void>(waitlistPath(eventId), { method: "DELETE", noContent: true, signal }));
}
