import { ApiError } from "@/lib/api/client";
import { EXTRA_PHOTOS_INPUT_ID } from "@/components/dashboard/EventExtraPhotosField";
import { VENUE_LOCATION_ID } from "@/components/dashboard/VenueLocationField";
import { VENUE_SUBURB_ID, VENUE_TIME_ZONE_ID, type VenuePlaceState } from "@/components/dashboard/VenueSuburbField";
import { stepOfControlId } from "@/components/dashboard/editor/draft";
import { EVENT_EDIT_CONFLICT_CODE } from "@/lib/api/types";
import type { AdminEventRecord, EventRecord, TicketTypeInput } from "@/lib/api/types";
import { LAST_ENTRY_DATE_MESSAGE } from "@/lib/last-entry";
import { placeQuery } from "@/lib/place";
import { localToUtcIso } from "@/lib/time-zones";
import { type Coordinates, type FeePolicy } from "@/lib/types";
import { AGE_SELECT_ID, LAST_ENTRY_DATE_ID } from "./editor-ids";
import type { ManagePanel } from "./editor-types";

// "live-tickets": a live event's line on the ticket is there (its own Tickets panel isn't drawn then).
export const MANAGE_PANELS: readonly ManagePanel[] = ["cover", "when", "venue", "tickets", "refunds", "publish", "live-tickets"];

/** The panel a control is in, for a control that isn't on the page yet (the last entry's date, only for a long event). */
export function panelOfControlId(id: string): ManagePanel | null {
  if (id.startsWith("start-") || id.startsWith("end-") || id.startsWith("lastEntry")) return "when";
  if (id.startsWith("refund")) return "refunds";
  if (id.startsWith("publish")) return "publish";
  if (id.startsWith("event-image") || id.startsWith("event-clip")) return "cover";
  if (stepOfControlId(id) === 2) return "tickets";
  return null;
}

/** The newest note-bearing decision in the event's log (rejected, or taken off), for the date by Sheltüh's note. */
export function moderationNoteAt(record: EventRecord): string | undefined {
  let newest: string | undefined;
  for (const entry of record.moderationLog ?? []) {
    if ((entry.action === "rejected" || entry.action === "unpublished") && (!newest || Date.parse(entry.at) > Date.parse(newest)))
      newest = entry.at;
  }
  return newest;
}

export function isPlatformManaged(record: EventRecord | AdminEventRecord | undefined): boolean {
  return Boolean(record && "organiserPlatformManaged" in record && record.organiserPlatformManaged);
}

/** A new ticket type, with the event's Booking fee choice (who pays it on this ticket once it has a price). */
export function newTicketType(feePolicy: FeePolicy): TicketTypeInput {
  return {
    id: crypto.randomUUID(),
    name: "",
    priceCents: 0,
    feePolicy,
    quantityAvailable: 20,
  };
}

/** A 409 for an edit made to a version that's changed since: a live edit's `event_changed`, a draft's `event_edit_conflict`. */
export function isStaleEditError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && (err.body?.code === "event_changed" || err.body?.code === EVENT_EDIT_CONFLICT_CODE);
}

/**
 * The control to focus for each error (this form's, or the API's
 * fieldErrors), in the form's order: the first one present is focused when
 * a save doesn't validate or is refused. A zone error goes to the zone
 * choice while it's shown (`zoneChoice`), else to the suburb it comes from;
 * a "Before you go" error to its first input with one (`beforeYouGoId`).
 */
export function invalidControlIds(
  errors: Record<string, string>,
  ticketCount: number,
  start: { date: string },
  end: { date: string },
  zoneChoice: boolean,
  beforeYouGoId: string,
  sectionsId: string = "",
): string[] {
  const order: [string, string][] = [
    ["organiserId", "organiserId"],
    ["title", "title"],
    ["description", "description"],
    ["beforeYouGo", beforeYouGoId],
    ["venueName", "venueName"],
    ["venueAddress", "venueAddress"],
    ["suburb", VENUE_SUBURB_ID],
    ["state", VENUE_SUBURB_ID],
    ["timeZone", zoneChoice ? VENUE_TIME_ZONE_ID : VENUE_SUBURB_ID],
    ["location", VENUE_LOCATION_ID],
    ["start", start.date ? "start-time" : "start-date"],
    ["end", end.date ? "end-time" : "end-date"],
    ["lastEntry", errors.lastEntry === LAST_ENTRY_DATE_MESSAGE ? LAST_ENTRY_DATE_ID : "lastEntry"],
    ["externalTicketUrl", "externalTicketUrl"],
    ["externalPriceFromCents", "externalPriceFromCents"],
    ["ticketTypes", "add-ticket-type"],
  ];
  for (let i = 0; i < ticketCount; i++) {
    for (const field of ["name", "price", "admits", "qty", "lock"]) order.push([`ticket-${i}-${field}`, `ticket-${i}-${field}`]);
  }
  order.push(["ticketNote", "ticketNote"], ["refundDays", "refundDays"], ["ageRestriction", AGE_SELECT_ID], ["sections", sectionsId], ["extraPhotos", EXTRA_PHOTOS_INPUT_ID]);
  return order.filter(([key, id]) => errors[key] && id).map(([, id]) => id);
}

/** The event's start as an instant, once both parts are filled in and real (in the event's zone); undefined otherwise. */
export function startInstant(start: { date: string; time: string }, timeZone: string): string | undefined {
  if (!start.date || !start.time) return undefined;
  try {
    return localToUtcIso(start.date, start.time, timeZone);
  } catch {
    // Not a real local time yet (half-typed, or in the daylight-saving gap): no preview date.
    return undefined;
  }
}

/** A request that may have been carried out though no answer (or no usable one) came back. */
export function isUnanswered(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 0 || err.status >= 500);
}

/** Two records of one event with the same details: everything but its photos, clip, sales, log and the settings saved on their own. */
export function sameDetails(a: AdminEventRecord, b: AdminEventRecord): boolean {
  const details = (record: AdminEventRecord) =>
    JSON.stringify({
      ...record,
      imageUrl: undefined,
      imageFocus: undefined,
      bannerFit: undefined,
      extraPhotos: undefined,
      clip: undefined,
      ticketsSold: undefined,
      moderationLog: undefined,
      curation: undefined,
      whosGoingShown: undefined,
      whosGoingLocked: undefined,
      updatedAt: undefined,
    });
  return details(a) === details(b);
}

/** Orders the keys of an error record as the form is laid out: step 1's fields, then tickets, then the note; the rest last. */
export function orderedErrorKeys(keys: string[], ticketCount: number): string[] {
  const order = ["organiserId", "title", "description", "beforeYouGo", "venueName", "venueAddress", "suburb", "state", "timeZone", "location", "start", "end", "lastEntry", "image", "extraPhotos", "externalTicketUrl", "externalPriceFromCents", "ticketTypes"];
  for (let i = 0; i < ticketCount; i++) order.push(`ticket-${i}-name`, `ticket-${i}-price`, `ticket-${i}-admits`, `ticket-${i}-qty`, `ticket-${i}-lock`);
  order.push("ticketNote", "refundPolicy", "refundDays", "reason");
  const known = order.filter((key) => keys.includes(key));
  return [...known, ...keys.filter((key) => !order.includes(key))];
}

/** The suburb's centre in the ABS table (where the pin map starts without a pin), once the table and the suburb are known. */
export function suburbCentre(venue: VenuePlaceState): Coordinates | null {
  if (!venue.location || !venue.place) return null;
  const locality = venue.location.findLocality(placeQuery({ suburb: venue.place.name, state: venue.place.state }));
  return locality ? { lat: locality.lat, lng: locality.lng } : null;
}

/**
 * The save button's words. Saving a new event with reserved seating goes on to
 * its seat map, and says so.
 */
export function saveLabel(isAdmin: boolean, existing: boolean, created: boolean, reserved: boolean): string {
  const toSeats = reserved && !existing;
  if (isAdmin) {
    if (existing) return "Save changes";
    if (toSeats) return created ? "Save and set up seats" : "Create event and set up seats";
    return created ? "Save changes" : "Create event";
  }
  return toSeats ? "Save draft and set up seats" : "Save draft";
}
