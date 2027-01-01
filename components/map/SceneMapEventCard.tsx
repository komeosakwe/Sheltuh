import Link from "next/link";
import type { Ref } from "react";
import EventArt from "@/components/EventArt";
import QuickBuyLink from "@/components/QuickBuyLink";
import { assignRef } from "@/components/ui/assign-ref";
import { buttonClass } from "@/components/ui/Button";
import CardPrice from "@/components/ui/CardPrice";
import PlaceLines from "@/components/ui/PlaceLines";
import { categoryLabel, startLabel } from "@/lib/event-card";
import { datesLabel } from "@/lib/event-group";
import { resolveEventCoordinates, type SuburbLookup } from "@/lib/geo";
import type { SheltuhEvent } from "@/lib/types";

interface SceneMapEventCardProps {
  event: SheltuhEvent;
  detailsHref: string;
  onDismiss: () => void;
  /** `overlay`: over the desktop map, photo on top. `sheet`: the phone's bottom card, photo on the left. */
  variant: "overlay" | "sheet";
  /** Must position the card (`absolute`/`fixed`/`relative`): the dismiss button is placed against it. */
  className: string;
  ref?: Ref<HTMLElement>;
  /** Where an event without coordinates of its own goes: its suburb's centre (lib/geo.ts). */
  findSuburb?: SuburbLookup;
  /** The phone's sheet: a "List" button back to the list (the owner's 390 and 768 mocks). */
  onShowList?: () => void;
  /**
   * Where on the screen the event's pin is (or is about to be, once the map has moved to it), which the card grows
   * out of as it opens (SceneMap's pinLanding). Nothing: it grows from its own bottom middle.
   */
  growFrom?: () => ScreenPoint | undefined;
}

/** A point on the screen, in CSS pixels from its top left (as getBoundingClientRect measures). */
export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * Where the card grows from (docs/design/motion.md, "Map card": the chosen pin), as the card's own transform origin:
 * the point measured from the card's corner, once, as the card first lays out (each pin chosen is a new card).
 */
function growFromPoint(card: HTMLElement, from: ScreenPoint | undefined) {
  if (!from || card.style.getPropertyValue("--grow-origin")) return;
  // The card's own box, not its first (shrunk) frame.
  card.style.animation = "none";
  const box = card.getBoundingClientRect();
  card.style.removeProperty("animation");
  if (box.width === 0) return;
  card.style.setProperty("--grow-origin", `${Math.round(from.x - box.left)}px ${Math.round(from.y - box.top)}px`);
}

/**
 * The selected event's summary on the map (§6.15): a white card with a black
 * border; photo first, then category, date, title, venue, the all-inclusive
 * price, then the orange "Buy tickets" and "View event".
 *
 * The sheet takes focus (tabIndex -1) when Locate opens it on a phone, and
 * carries `data-map-sheet`, so globals.css keeps focused things on the page
 * clear of it while it's open (WCAG 2.4.11).
 */
export default function SceneMapEventCard({
  event,
  detailsHref,
  onDismiss,
  variant,
  className,
  ref,
  findSuburb,
  onShowList,
  growFrom,
}: SceneMapEventCardProps) {
  const start = startLabel(event);
  const pinned = resolveEventCoordinates(event, findSuburb);
  const locationNote = !pinned
    ? "Not on the map: no venue location."
    : !event.coordinates
      ? "Pinned at the suburb centre."
      : null;
  const sheet = variant === "sheet";

  const dismiss = (
    <button
      type="button"
      onClick={onDismiss}
      aria-label="Dismiss selected event"
      className={`flex size-11 shrink-0 items-center justify-center rounded-control border border-foreground bg-card text-foreground hover:bg-surface ${
        sheet ? "" : "absolute top-2 right-2"
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" className="h-4 w-4">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );

  return (
    <section
      ref={(node) => {
        assignRef(ref, node);
        if (node) growFromPoint(node, growFrom?.());
      }}
      aria-label="Selected event"
      tabIndex={sheet ? -1 : undefined}
      data-map-sheet={sheet ? "" : undefined}
      // Grows out of the chosen pin as it opens (map-card-grow, app/globals.css); with reduced motion it appears at once.
      className={`map-card-grow overflow-hidden rounded-card border border-foreground bg-card ${className}`}
    >
      <div className={sheet ? "flex gap-3 p-3" : "flex flex-col"}>
        <EventArt
          poster={event.poster}
          title={event.title}
          scene={categoryLabel(event)}
          imageUrl={event.imageUrl}
          imageFocus={event.imageFocus}
          sizes={sheet ? "80px" : "288px"}
          className={sheet ? "h-20 w-20 shrink-0 overflow-hidden rounded-control" : "aspect-[3/2] w-full"}
        />
        <div className={`min-w-0 ${sheet ? "flex-1 pr-1" : "px-4 pt-3"}`}>
          <p className="eyebrow text-muted">{[categoryLabel(event), datesLabel(event, new Date())].filter(Boolean).join(" · ")}</p>
          <p className="meta mt-1">
            <span className="whitespace-nowrap">{start.date},</span>{" "}
            <span className="whitespace-nowrap">{start.time}</span>
            {start.zone && (
              <>
                {" "}
                <span className="whitespace-nowrap">{start.zone}</span>
              </>
            )}
          </p>
          <p className="event-title-display mt-1 line-clamp-2 break-words text-foreground">
            {event.title}
          </p>
          <PlaceLines event={event} className="text-sm leading-5 text-muted" />
          <CardPrice event={event} className="mt-1 text-sm leading-5" />
          {locationNote && <p className="mt-1 text-xs leading-4 text-muted">{locationNote}</p>}
        </div>
        {sheet && dismiss}
      </div>
      {/* Stacked, full width: neither label is squeezed or wraps beside the other. */}
      <div className={`flex flex-col gap-2 ${sheet ? "px-3 pb-3" : "p-4 pt-3"}`}>
        <QuickBuyLink event={event} fill />
        <Link href={detailsHref} className={buttonClass("outline", "md", "min-h-11 w-full lg-fine:min-h-10")}>
          View event<span className="sr-only">: {event.title}</span>
        </Link>
        {sheet && onShowList && (
          <button type="button" onClick={onShowList} className={buttonClass("solid", "md", "min-h-12 w-full")}>
            List
          </button>
        )}
      </div>
      {!sheet && dismiss}
    </section>
  );
}
