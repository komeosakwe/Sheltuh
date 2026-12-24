import type { StateCode } from "@/lib/time-zones";
import { appleMapsHref, directionsHref, type VenueLinkTarget } from "@/lib/maps";
import { addressNamesPlace, placeNameParts, venueLines } from "@/lib/place";

/** Where a ticket's event is, as the ticket pages show it (the ticket's address line and the Getting there card). */
export interface TicketVenue {
  /** The venue as the map links read it: the event's own fields when loaded, else the ticket's name and suburb. */
  target: VenueLinkTarget;
  /** The card's first line: the venue's name, or its street (or place) when it has no name. */
  first: string;
  /** Under it: the street address with the suburb and state ("16 Catherine St, Coburg North VIC"), or the place. */
  address: string;
  /** What Directions' Copy address copies, when the lines shown aren't it on their own (a venue with no name). */
  copyText?: string;
  /** The ticket's address line, commas between: "Interconnect Studio, 16 Catherine St, Coburg North VIC" (the 1201 ticket). */
  ticketLine: string;
  googleHref: string | null;
  appleHref: string | null;
}

/**
 * A ticket's venue (the My ticket page, a received ticket): from the event's public page when it's loaded (street
 * address, the organiser's pin or place), else the name and suburb the ticket itself carries. Null for an event
 * that's no longer listed, or with nothing to say where.
 */
export function ticketVenue({
  unlisted,
  event,
  venueName,
  suburb,
  state,
}: {
  unlisted: boolean;
  event: VenueLinkTarget | null;
  venueName?: string;
  suburb?: string;
  state?: StateCode;
}): TicketVenue | null {
  if (unlisted) return null;
  const target: VenueLinkTarget | null = event ?? (venueName || suburb ? { venueName: venueName ?? "", venueAddress: "", suburb: suburb ?? "", state } : null);
  if (!target) return null;
  const lines = venueLines({ venueName: target.venueName, venueAddress: target.venueAddress, suburb: target.suburb, state: target.state });
  // Under the venue's name: its street address with the suburb and state, as the frames and the ticket email write
  // it, unless the address already names them; without a street address, venueLines' own second line (the place).
  const street = target.venueAddress.trim();
  const place = placeNameParts(target.suburb, target.state);
  const address =
    lines.named && street && place && !addressNamesPlace(street, target.suburb, target.state) ? `${street}, ${place.suburb} ${place.state}` : lines.second;
  // A venue with no name has its street as the first line and the place as the second: copy both, not the place alone.
  const copyText = lines.named ? undefined : [lines.first, lines.second].filter(Boolean).join(", ");
  return {
    target,
    first: lines.first,
    address,
    copyText,
    ticketLine: [lines.first, address].filter(Boolean).join(", "),
    googleHref: directionsHref(target),
    appleHref: appleMapsHref(target),
  };
}
