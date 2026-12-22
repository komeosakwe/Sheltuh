import type { AustralianTimeZone, StateCode } from "@/lib/time-zones";
import { apiFetch, type GetToken } from "./client";
import type { EventStatus } from "./types";

/**
 * Dates of the same event (docs/architecture.md, "Dates of the same event"):
 * the organiser (or an admin) links events that are one event on several dates
 * or in several places. What the public sees is PublicEvent.group.
 */

/** The most other dates one event can have. */
export const MAX_GROUP_DATES = 50;

/** One of the organiser's other events, to tick as a date of this one. Private: drafts are here, whatever their status. */
export interface EventGroupOption {
  eventId: string;
  title: string;
  startsAt: string;
  timeZone: AustralianTimeZone;
  venueName: string;
  suburb: string;
  state: StateCode;
  status: EventStatus;
  /** Its title is this event's, ignoring case and spaces around it: worth suggesting. */
  sameTitle: boolean;
  /** Already a date of this event. */
  selected: boolean;
  /**
   * The other events of the group it's already in, when that isn't this event's group (else empty). Linking it
   * alone would take it out of that group, so tick them together.
   */
  otherGroup: string[];
}

export interface EventGroupOptions {
  eventId: string;
  /**
   * The same organiser's other events that haven't ended, any already selected
   * (ended ones too), and ended ones grouped with one that hasn't ended (so a
   * group can be moved whole): same titles first, then soonest first. At most
   * 200, never leaving out a selected one.
   */
  options: EventGroupOption[];
}

const groupPath = (eventId: string, admin: boolean) => `${admin ? "/admin" : ""}/events/${encodeURIComponent(eventId)}/group`;

/** ApiError 403 not an approved organiser, 404 not theirs, 503 not available yet (hide the control). */
export async function getEventGroup(eventId: string, getToken: GetToken, { admin = false }: { admin?: boolean } = {}) {
  return apiFetch<EventGroupOptions>(groupPath(eventId, admin), { token: await getToken() });
}

/**
 * Makes `eventIds` the whole set of this event's other dates (every selected
 * option's id, not only the new ones): one left out leaves the group, one in
 * another group moves here, and [] ungroups them all. Saved at once; it
 * doesn't move the event's `updatedAt`. ApiError 400 (fieldErrors.eventIds),
 * 403, 404, 429 (organisers), 503 as above.
 */
export async function setEventGroup(
  eventId: string,
  eventIds: string[],
  getToken: GetToken,
  { admin = false }: { admin?: boolean } = {},
) {
  return apiFetch<EventGroupOptions>(groupPath(eventId, admin), { method: "PUT", body: { eventIds }, token: await getToken() });
}
