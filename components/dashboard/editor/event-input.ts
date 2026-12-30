import { locationChange } from "@/components/dashboard/VenueLocationField";
import { type VenueResolution } from "@/components/dashboard/VenueSuburbField";
import { sectionInputs, type SectionDraft } from "@/components/dashboard/editor/manage/SectionsEditor";
import { cleanTicketType, parseExternalPriceFrom } from "@/components/dashboard/editor/draft";
import { type EventInput } from "@/lib/api/events";
import type { EventRecord, TicketTypeInput } from "@/lib/api/types";
import { normaliseBeforeYouGo } from "@/lib/before-you-go";
import { type AgeRestriction } from "@/lib/age-restriction";
import { resolveLastEntry, type LastEntryTyped } from "@/lib/last-entry";
import { normaliseTicketNote } from "@/lib/ticket-note";
import { type RefundPolicy } from "@/lib/refund-policy";
import { type TicketingMode } from "@/lib/ticketing";
import type { VenueLocationState } from "@/components/dashboard/VenueLocationField";
import type { BeforeYouGoItem } from "@/lib/before-you-go";

/**
 * The form, once it's been checked (draftErrors), as the API takes it. `place`: the suburb resolved (a known one
 * sends its state and zone with it). What isn't the form's to say is left out, so it stays as stored: an external
 * event's refund policy and ticket line, the Manage page's age restriction and sections on the steps, a location
 * that hasn't changed, and ticketing for an organiser's Sheltüh-ticketed event.
 */
export function eventInputFromForm({
  title,
  description,
  category,
  venueName,
  venueAddress,
  place,
  venue,
  start,
  end,
  external,
  ticketTypes,
  beforeYouGo,
  lastEntryTime,
  lastEntryTyped,
  manage,
  ageRestriction,
  sections,
  venueLocation,
  current,
  refundPolicy,
  refundDaysNumber,
  ticketNote,
  isAdmin,
  ticketingMode,
  externalTicketUrl,
  initial,
  externalFree,
  externalPrice,
}: {
  title: string;
  description: string;
  category: EventInput["category"];
  venueName: string;
  venueAddress: string;
  place: VenueResolution;
  /** The suburb as typed, sent when the table doesn't know it. */
  venue: { suburb: string };
  start: { date: string; time: string };
  end: { date: string; time: string };
  external: boolean;
  ticketTypes: TicketTypeInput[];
  beforeYouGo: BeforeYouGoItem[];
  lastEntryTime: string;
  lastEntryTyped: LastEntryTyped;
  /** The Manage event page: the age restriction and the sections are sent from there only. */
  manage: boolean;
  ageRestriction: AgeRestriction | null;
  sections: SectionDraft[];
  venueLocation: Pick<VenueLocationState, "input">;
  /** The event as last saved (its location is what the form's is compared with). */
  current: Pick<EventRecord, "location"> | undefined;
  refundPolicy: RefundPolicy;
  refundDaysNumber: () => number;
  ticketNote: string;
  isAdmin: boolean;
  ticketingMode: TicketingMode;
  externalTicketUrl: string;
  initial: Pick<EventRecord, "externalTicketUrl"> | undefined;
  externalFree: boolean;
  externalPrice: string;
}): EventInput {
  const input: EventInput = {
    title: title.trim(),
    description: description.trim(),
    category,
    venueName: venueName.trim(),
    venueAddress: venueAddress.trim(),
    ...(place.kind === "found"
      ? {
          suburb: place.place.name,
          state: place.place.state,
          timeZone: place.place.timeZone,
        }
      : { suburb: venue.suburb.trim() }),
    start,
    end,
    ticketTypes: external ? [] : ticketTypes.map(cleanTicketType),
    // Always sent, so clearing every row clears them (null). Otherwise the rows as on screen, blank ones
    // included: the API cleans them and drops the blank ones itself, and its "Row N" is then the row shown.
    beforeYouGo: normaliseBeforeYouGo(beforeYouGo) ? beforeYouGo : null,
    // Always sent, so clearing it clears it (null). draftErrors checked it's complete and in range, so a typed
    // time always resolves here: its date as typed (24 hours or more), else from the start.
    lastEntry: lastEntryTime ? resolveLastEntry(start, end, lastEntryTyped) : null,
  };
  // The Manage page's age restriction and sections, always sent from there (null clears them). The steps don't have
  // them, so they're left as stored (absent).
  if (manage) {
    input.ageRestriction = ageRestriction;
    input.sections = sections.length > 0 ? sectionInputs(sections) : null;
  }
  // The venue's location: only when it differs from what's saved (absent keeps it; null removes it).
  const location = locationChange(venueLocation.input, current?.location);
  if (location !== undefined) input.location = location;
  // The refund policy is for tickets sold here: an external event's is left as stored (not sent).
  // As is the line on the ticket: there's no Sheltüh ticket to put it on. Cleaned, and null when blank (cleared).
  if (!external) {
    input.refundPolicy = refundPolicy;
    if (refundPolicy === "days_before") input.refundDays = refundDaysNumber();
    input.ticketNote = normaliseTicketNote(ticketNote);
  }
  // Ticketing is sent by an admin, and for an organiser's external event
  // (unchanged, so saving never turns it back into a Sheltüh-ticketed one).
  if (isAdmin || external) {
    input.ticketingMode = ticketingMode;
    input.externalTicketUrl = external ? (isAdmin ? externalTicketUrl.trim() : (initial?.externalTicketUrl ?? null)) : null;
    input.externalFree = external && externalFree;
    // The organiser's own price, for a paid external event; null clears a stored one.
    input.externalPriceFromCents = external && !externalFree ? parseExternalPriceFrom(externalPrice) : null;
  }
  return input;
}
