import Link from "next/link";
import EventArt from "@/components/EventArt";
import ClipPlayButton from "@/components/events/ClipPlayButton";
import SaveButton from "@/components/favourites/SaveButton";
import CardPrice from "@/components/ui/CardPrice";
import CategoryTag from "@/components/ui/CategoryTag";
import GoingRow from "@/components/ui/GoingRow";
import { goingFillerSource } from "@/lib/going-display";
import SoonTag from "@/components/ui/SoonTag";
import { isApiConfigured } from "@/lib/api/client";
import { cardGoingFaces, cardHasGoingRow, cardRowGoing, cardState, cardWhenParts, cardWhereLabel, categoryLabel, signalLabel } from "@/lib/event-card";
import { cardTitle, datesLabel } from "@/lib/event-group";
import { soonFields } from "@/lib/soon";
import type { TrendingSignal } from "@/lib/home-sections";
import type { SheltuhEvent } from "@/lib/types";
import { CARD_PHOTO_SIZES } from "@/lib/responsive-image";

/** The image box, the owner's card (25 Dec 2026): 335 by 185 at every width. */
const MEDIA = "aspect-[335/185]";

/** The card itself: white (grey-900 in Dark), radius 24 around the photo's 16, a soft shadow (the owner's choice for this card, 25 Dec 2026); in Dark, where a shadow can't be seen, a 1px edge. */
const CARD = "rounded-[1.5rem] border border-transparent bg-card p-2 shadow-[0_2px_14px_rgb(0_0_0/0.12)] dark:border-surface-border dark:shadow-none";

/** A meta line: at most two lines (three on a narrow card, so its venue is readable in full), then an ellipsis (the whole line is still the text read). */
const META = "card-meta line-clamp-3 min-w-0 break-words @min-[13rem]:line-clamp-2";

const META_ICON = "mt-0.5 size-3.5 shrink-0 text-foreground @min-[13rem]:size-4";

/**
 * The card's two meta lines, as written in Instrument Sans: when (cardWhenParts: "Sat 14 Nov · 5pm")
 * beside a calendar, and where (cardWhereLabel: "Northcote, VIC · Northcote Theatre") beside a pin.
 */
function MetaLines({ when, where }: { when: string[]; where: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-start gap-1.5 @min-[13rem]:gap-2">
        <CalendarIcon className={META_ICON} />
        <p data-card-meta="" className={META}>
          {when.join(" · ")}
        </p>
      </div>
      {where && (
        <div className="flex min-w-0 items-start gap-1.5 @min-[13rem]:gap-2">
          <PinIcon className={META_ICON} />
          <p data-card-where="" className={META}>
            {/* The dot stays with the place, so a second line never starts with it. */}
            {where.replaceAll(" · ", "\u00a0· ")}
          </p>
        </div>
      )}
    </div>
  );
}

const ICON = { "aria-hidden": true, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function CalendarIcon({ className }: { className: string }) {
  return (
    <svg {...ICON} className={className}>
      <rect x="2.5" y="3.5" width="15" height="14" rx="2" />
      <path d="M2.5 8h15M6.5 1.5v4M13.5 1.5v4" />
    </svg>
  );
}

function PinIcon({ className }: { className: string }) {
  return (
    <svg {...ICON} className={className}>
      <path d="M10 18.5s6.5-5.4 6.5-10.2a6.5 6.5 0 1 0-13 0c0 4.8 6.5 10.2 6.5 10.2Z" />
      <circle cx="10" cy="8.3" r="2.2" />
    </svg>
  );
}

/**
 * The one event card (the redesign rules' Cards board), on every listing:
 * the home, /events, /search, /saved and profiles.
 *
 * The owner's card (25 Dec 2026, from their mock-up): a white rounded card. In
 * reading order: the photo or poster, inset 8px, with the Save heart on its top-right; the tags (the
 * category in its tint, the "soon" tag when it's close, "🔥 Tonight" (components/ui/SoonTag.tsx), then
 * any state: "Sold out", "Ended", "Reserved seating", or a trending qualifier, then "5 dates" or
 * "2 cities" for an event with other dates; no "Free" tag, since the price says it); the title (Instrument
 * Sans Bold, as entered, at most two lines); when, beside a calendar, and where, beside a pin (each at most two
 * lines); who's going, a full-width row with an arrow; and the price, a full-width orange bar. The
 * type steps up with the card's own width, so a narrow card on the phone grid is the same card,
 * smaller. No ticket button and no "By {organiser}": the card opens the event, where both are.
 *
 * The whole card opens the event: the title's link stretches over the card
 * (`::after`), and only Save and a clip's Play sit above
 * it (z-10) as siblings, so nothing interactive is nested in a link. The
 * price and the who's going row are plain content under the link's stretch: a tap on
 * either opens the event, and neither is a tab stop. The link is named by the title alone;
 * the tags, date, place, going and price are read as the text around it.
 * Tab order: the card's link, Play (with a clip), then Save.
 *
 * Hover (and keyboard focus, or a press on touch) underlines the title and turns the price black with
 * an orange label (as Buy tickets' hover), over 200ms; no lift and no scale. Keyboard focus also rings
 * the card (the link's own ring is dropped in globals.css, only where `:has()` works). Sold out: the
 * "Sold out" tag and the image at 60%. Ended: the "Ended" tag and a greyed image.
 *
 * Attendance is a count, with colour-dot faces only in the demo (list
 * payloads carry no names live); the demo banner says it's sample data, so
 * the card doesn't repeat it. Below three, "Who’s going?" with the filler squares, never a number. `mode` decides it (default: the app's
 * mode). `signal` (Popular right now) adds one qualifier tag, or the going
 * count it carries.
 *
 * Sibling cards line up: the card is a flex column and its foot is pushed to
 * the bottom with `mt-auto`, so the feet share a line whatever the titles' lengths. The card
 * fills its column. A photo that's a portrait poster is shown whole on a
 * blurred copy of itself.
 */
export default function EventCard({
  event,
  mode = isApiConfigured ? "live" : "demo",
  signal,
  showSave = true,
  priority = false,
  now = new Date(),
  className = "",
}: {
  event: SheltuhEvent;
  mode?: "demo" | "live";
  signal?: TrendingSignal;
  showSave?: boolean;
  /** The image loads eagerly (a card in the page's first row); by default it is lazy. */
  priority?: boolean;
  now?: Date;
  className?: string;
}) {
  const href = `/events/${event.slug}`;
  const external = event.ticketingMode === "external";
  const state = cardState(event, now);
  const qualifier = signal ? signalLabel(signal, external) : null;
  const going = cardRowGoing(event, mode, signal);
  const faces = cardGoingFaces(event, going).map((name) => ({ name }));
  // No "Free" tag: the price label says "Free" already.
  const stateTag =
    state === "ended" ? "Ended" : state === "sold-out" ? "Sold out" : state === "seated" ? "Reserved seating" : null;
  // One card for an event with several dates (lib/event-group.ts): the others are on its page.
  const tags = [stateTag, qualifier, datesLabel(event, now)].filter((tag): tag is string => tag !== null);

  return (
    <div
      data-event-card=""
      data-card-state={state}
      className={`group/card relative isolate flex w-full min-w-0 flex-col ${CARD} has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-3 has-[[data-card-link]:focus-visible]:outline-foreground ${className}`.trim()}
    >
      <div data-card-media="" className="relative overflow-hidden rounded-card">
        <EventArt
          poster={event.poster}
          imageUrl={event.imageUrl}
          imageFocus={event.imageFocus}
          title={event.title}
          fit="poster"
          priority={priority}
          sizes={CARD_PHOTO_SIZES}
          // Sold out: the image at 60%. Ended: greyed; it's still there to look at, but nothing's on.
          className={`${MEDIA} w-full ${state === "ended" ? "grayscale" : state === "sold-out" ? "opacity-60" : ""}`.trim()}
        />
      </div>
      {/* The container the type and the foot size themselves by: everything under the photo. */}
      <div className="@container flex min-w-0 grow flex-col px-1 pt-3 pb-1 md:px-2 md:pb-2">
        <div className="flex min-w-0 flex-col gap-2">
          <p data-card-tags="" className="flex min-w-0 flex-wrap gap-2 [&_[data-tag]]:font-semibold!">
            <CategoryTag tone={event.category}>{categoryLabel(event)}</CategoryTag>
            {/* "🔥 Tomorrow" when it's close (lib/soon.ts), from the browser's clock once it has hydrated. */}
            <SoonTag event={soonFields(event)} />
            {tags.map((tag) => (
              <CategoryTag key={tag} tone="neutral">
                {tag}
              </CategoryTag>
            ))}
          </p>
          {/* The card's one link, named by the title alone (the rest is read as the text around it). */}
          <h3 data-card-title="" className="card-title line-clamp-2 break-words">
            <Link
              href={href}
              data-card-link=""
              className="underline decoration-transparent underline-offset-4 group-hover/card:decoration-current focus-visible:decoration-current after:absolute after:inset-0 after:z-0 after:content-[''] motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out"
            >
              {cardTitle(event)}
            </Link>
          </h3>
          <MetaLines when={cardWhenParts(event, now)} where={cardWhereLabel(event)} />
        </div>
        {/* The foot: mt-auto pins it to the bottom of an equal-height card. Not z-10: it's under the card's
            link, so a tap on it opens the event. */}
        <div data-card-foot="" className="mt-auto flex flex-col gap-2 pt-3 @min-[13rem]:gap-3 @min-[13rem]:pt-4">
          {/* Who's going, always (never empty: the filler squares and "Who’s going?"), but no question once it's
              over, or when the host switched Who's Going off (cardHasGoingRow). */}
          {cardHasGoingRow(event, state, going) && <GoingRow going={going} faces={faces} source={goingFillerSource(event)} boxed />}
          <CardPrice event={event} now={now} variant="tag" fullWidth />
        </div>
      </div>
      {event.clip && (
        // The clip's Play (docs/design/event-clips.md §5.1): after the card's link and before Save in
        // the DOM (tab order: link, Play, Save), at the image's bottom-right on screen. The frame repeats
        // the image's own box (its aspect class), so nothing is measured; only the button in it takes
        // pointer events, so a tap anywhere else on the image still opens the event.
        <div data-clip-frame="" className={`pointer-events-none absolute inset-x-2 top-2 z-10 ${MEDIA}`}>
          <ClipPlayButton event={event} className="pointer-events-auto absolute right-2 bottom-2" />
        </div>
      )}
      {showSave && (
        // After the text in the DOM (so it follows the card's link in tab order), over the photo's corner on screen.
        <SaveButton
          event={{ id: event.id, title: event.title, slug: event.slug }}
          variant="overlay"
          className="absolute top-2 right-2 z-10 lg-fine:top-3 lg-fine:right-3"
        />
      )}
    </div>
  );
}

/** A card's shape while events load: the card, its image and three bars. No shimmer. */
export function EventCardPlaceholder({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`flex w-full flex-col ${CARD} ${className}`.trim()}>
      <div className={`${MEDIA} rounded-card bg-surface`} />
      <div className="flex flex-col gap-2 px-1 pt-3 pb-1 md:px-2 md:pb-2">
        <div className="h-6 w-20 max-w-full rounded-badge bg-surface" />
        <div className="h-7 w-full rounded-badge bg-surface" />
        <div className="h-4 w-32 max-w-full rounded-badge bg-surface" />
      </div>
    </div>
  );
}
