"use client";

import { useId, useState } from "react";
import BrandSvg from "@/components/brand/BrandSvg";
import { DOTS_MARK } from "@/components/brand/marks";
import EventLocationMap from "@/components/events/EventLocationMap";
import { ticketCardClass, ticketCardTitleClass } from "@/components/tickets/TicketCalendarCard";
import { DirectionsSheet } from "@/components/tickets/TicketSheets";
import type { TicketVenue } from "@/lib/ticket-venue";
import type { SheltuhEvent } from "@/lib/types";

const mapLinkClass = "inline-flex min-h-11 items-center underline-offset-4 hover:underline";

/**
 * The ticket pages' "Getting there" card (the buyer's My ticket page and a received ticket; Latte's 1201 frames):
 * the event page's map with the venue pinned once the event has loaded (decorative and out of the tab order; the
 * button over it opens the directions sheet: Apple / Google Maps, Copy address), until then a placeholder with the two-dot pin;
 * the venue's name, its address in Mono, and Google Maps · Apple Maps.
 */
export default function TicketGettingThere({ venue, event }: { venue: TicketVenue; /** The event's public page, when loaded: the map. */ event: SheltuhEvent | null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const map = Boolean(event && venue.googleHref);
  return (
    <section aria-labelledby={`${id}-title`} className={ticketCardClass}>
      <h2 id={`${id}-title`} className={ticketCardTitleClass}>
        Getting there
      </h2>
      <div className={map ? "relative min-h-50 overflow-hidden rounded-card bg-surface print:hidden" : "relative print:hidden"}>
        {event && venue.googleHref && <EventLocationMap event={event} directions={venue.googleHref} />}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Directions to ${venue.first}`}
          className={map ? "absolute inset-0 z-10 rounded-card" : "flex h-50 w-full items-center justify-center rounded-control bg-surface"}
        >
          {/* The frames' "Map pin · two dots": the orange two-dot mark, 40 wide. */}
          {!map && <BrandSvg mark={DOTS_MARK} data-map-pin="" className="h-auto w-10 shrink-0 text-signal" />}
        </button>
      </div>
      <div className="flex flex-col gap-1">
        <p className="font-mono text-sm leading-5 break-words text-foreground">{venue.first}</p>
        {venue.address && <p className="font-mono text-sm leading-5 break-words text-muted">{venue.address}</p>}
      </div>
      {(venue.googleHref || venue.appleHref) && (
        <p className="body-s -my-3 flex flex-wrap items-center gap-x-3 font-semibold text-foreground print:hidden">
          {venue.googleHref && (
            <a href={venue.googleHref} target="_blank" rel="noopener noreferrer" className={mapLinkClass}>
              Google Maps <span aria-hidden="true">&nbsp;↗</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          {venue.googleHref && venue.appleHref && <span aria-hidden="true">·</span>}
          {venue.appleHref && (
            <a href={venue.appleHref} target="_blank" rel="noopener noreferrer" className={mapLinkClass}>
              Apple Maps <span aria-hidden="true">&nbsp;↗</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
        </p>
      )}
      <DirectionsSheet
        open={open}
        onClose={() => setOpen(false)}
        venueName={venue.first}
        address={venue.address}
        copyText={venue.copyText}
        appleHref={venue.appleHref}
        googleHref={venue.googleHref}
      />
    </section>
  );
}
