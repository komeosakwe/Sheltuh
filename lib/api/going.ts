import { apiFetch, type GetToken } from "./client";
import type {
  ExternalGoingSummary,
  GoingAttendee,
  GoingSummary,
  MyEventInterest,
  MyExternalGoing,
  MyGoingStatus,
  Paginated,
} from "./types";

const base = (eventId: string) => `/events/${encodeURIComponent(eventId)}/going`;

/** GET /going and /external-going are shared at the CDN for at most this long (lib/server/handlers/going.ts). */
const SHARED_FOR_MS = 60_000;
/** When this browser last changed its own going on an event, by event id. */
const changedAt = new Map<string, number>();

/** Runs a change to the viewer's own going, noting when: after a failure too, since it may have gone through. */
async function ownChange<T>(eventId: string, change: () => Promise<T>): Promise<T> {
  try {
    return await change();
  } finally {
    changedAt.set(eventId, Date.now());
  }
}

/**
 * A count's path. For a minute after the viewer's own change it carries when that was, so the CDN reads it fresh
 * instead of answering with the count from before (the server ignores it).
 */
function countPath(path: string, eventId: string): string {
  const at = changedAt.get(eventId);
  return at !== undefined && Date.now() - at < SHARED_FOR_MS ? `${path}?changed=${at}` : path;
}

/**
 * Public count of members going, and `interestedCount` (every ticketless "I'm
 * going" tap, null below three): two separate numbers, never added together.
 * Shared at the CDN for up to about a minute, so it can lag other people's changes, but not the viewer's own made on
 * this page or one before it.
 */
export function getGoingSummary(eventId: string) {
  return apiFetch<GoingSummary>(countPath(base(eventId), eventId));
}

/** Display names of members going (verified members only; ApiError 403 otherwise). Up to 50 per page. */
export async function listGoingAttendees(eventId: string, getToken: GetToken, cursor?: string) {
  const token = await getToken();
  const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiFetch<Paginated<GoingAttendee>>(`${base(eventId)}/attendees${suffix}`, { token });
}

export async function getMyGoingStatus(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<MyGoingStatus>(`${base(eventId)}/me`, { token });
}

/**
 * Opts the caller in to being shown as going. ApiError 403 if they aren't
 * eligible (no matching ticket, unverified email, suspended), 409 if they
 * need to create a profile first, 404 if Who's Going isn't open for the event.
 */
export async function setGoing(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return ownChange(eventId, () => apiFetch<MyGoingStatus>(`${base(eventId)}/me`, { method: "PUT", token }));
}

/** Opts the caller back out. Idempotent. */
export async function unsetGoing(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return ownChange(eventId, () => apiFetch<MyGoingStatus>(`${base(eventId)}/me`, { method: "DELETE", token }));
}

// Count-only "going" for external-ticket events (docs/architecture.md, "External ticketing").
const externalBase = (eventId: string) => `/events/${encodeURIComponent(eventId)}/external-going`;

/** Public count; `countHidden` below three, `closed` if the event isn't external or has ended. */
export function getExternalGoingSummary(eventId: string) {
  return apiFetch<ExternalGoingSummary>(countPath(externalBase(eventId), eventId));
}

export async function getMyExternalGoing(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<MyExternalGoing>(`${externalBase(eventId)}/me`, { token });
}

/** "I'm going". ApiError 403 (unverified email), 409 (not external, or ended), 429 (rate limit). Idempotent. */
export async function setExternalGoing(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return ownChange(eventId, () => apiFetch<MyExternalGoing>(`${externalBase(eventId)}/me`, { method: "PUT", token }));
}

/** Undo. Idempotent. */
export async function unsetExternalGoing(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return ownChange(eventId, () => apiFetch<MyExternalGoing>(`${externalBase(eventId)}/me`, { method: "DELETE", token }));
}

// Ticketless "I'm going" on Sheltüh-ticketed events (docs/architecture.md, "Interested (going without a ticket)").
// Count only: the total is getGoingSummary's `interestedCount`.
const interestBase = (eventId: string) => `/events/${encodeURIComponent(eventId)}/interested/me`;

/** `open` false (the button hides) for an external or ended event, and before the server's migration is applied. */
export async function getMyInterest(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<MyEventInterest>(interestBase(eventId), { token });
}

/** "I'm going" without a ticket. ApiError 403 (unverified email), 404 (not published), 409 (external or ended), 429 (rate limit), 503 (not available yet). Idempotent. */
export async function setInterested(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return ownChange(eventId, () => apiFetch<MyEventInterest>(interestBase(eventId), { method: "PUT", token }));
}

/** Undo. Idempotent, in any event state. */
export async function unsetInterested(eventId: string, getToken: GetToken) {
  const token = await getToken();
  return ownChange(eventId, () => apiFetch<MyEventInterest>(interestBase(eventId), { method: "DELETE", token }));
}
