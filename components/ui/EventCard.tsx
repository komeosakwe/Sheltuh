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
import {
  cardGoingFaces,
  cardHasGoingRow,
  cardPlaceLine,
  cardPosterAlt,
  cardRowGoing,
  cardState,
  cardWhen,
  categoryLabel,
  signalLabel,
  type CardWhen,
} from "@/lib/event-card";
import { cardTitle, datesLabel } from "@/lib/event-group";
import { soonFields } from "@/lib/soon";
import type { TrendingSignal } from "@/lib/home-sections";
import type { SheltuhEvent } from "@/lib/types";
import { CARD_PHOTO_SIZES } from "@/lib/responsive-image";

/** The view transition type of a card's link: the event page slides in (docs/design/motion.md, "Card to page"). */
const PUSH = ["push"];

/** The image box: 2:1 at every width (Round 2 §1.5), radius 16 (the rules' card anatomy). */
const MEDIA = "aspect-[2/1]";

/** A meta line: black and regular (owner, 27 Dec 2026), three lines at most, so the whole time and venue show on a phone card (owner, 25 Dec 2026: the grey line, cut short, was hard to read). */
const META = "card-meta line-clamp-3 break-words text-balance text-foreground";

/**
 * The card's two meta lines (Round 2 §1.5), as written in Instrument Sans (owner decision, 13 Nov
 * 2026; card-meta is Instrument Sans with tabular figures): when (cardWhen: "Sat 14 Nov · 5pm",
 * kept by the owner's amendment, in a `<time>` with the start's ISO date and time) and where
 * (cardPlaceLine: "Northcote Theatre, Northcote, VIC", venue then suburb then city: search spec, 31 Dec 2026).
 * 13 on a narrow card and 14 from a 16rem card (the 264px cards at 1280–1439px and the 272px cream
 * cards on /community included); a long word breaks, so a narrow card never scrolls sideways.
 */
function MetaLines({ when, where }: { when: CardWhen; where: string }) {
  // One block, the two lines touching (the owner's spacing fix, 21 Dec 2026).
  return (
    <div className="min-w-0">
      <p data-card-meta="" className={META}>
        {when.lead}
        {when.dateTime ? <time dateTime={when.dateTime}>{when.text}</time> : when.text}
      </p>
      {where && (
        <p data-card-where="" className={META}>
          {where}
        </p>
      )}
    </div>
  );
}

/**
 * The card's look per background. `default`: no box of its own, and hover (or keyboard focus, or a
 * press on touch) fills a cream panel just outside it. `cream`, for a card on a cream panel (/community's
 * Local discovery), where a cream hover can't be seen: a white card with the 1.5px black stroke that
 * turns surface grey on hover, keyboard focus or a press, with its focus ring on the card itself.
 */
const SURFACES = {
  default: {
    root: "",
    link: "after:-inset-1.5 md:after:-inset-4",
    media: "rounded-card",
    pad: "",
    foot: "",
  },
  cream: {
    root: "rounded-card border-control border-foreground bg-card hover:bg-surface has-[[data-card-link]:active]:bg-surface has-[[data-card-link]:focus-visible]:bg-surface has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-3 has-[[data-card-link]:focus-visible]:outline-foreground motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out",
    link: "after:inset-0",
    // The image fills the card's top inside the stroke, so its corners follow the card's, less the stroke.
    media: "rounded-b-none rounded-t-[calc(var(--radius-card)-var(--stroke-control))]",
    pad: "px-4",
    foot: "px-4 pb-4",
  },
} as const;

/**
 * The one event card (the redesign rules' Cards board), on every listing:
 * the home, /events, /search, /saved and profiles.
 *
 * Anatomy, in reading order: the 2:1 photo or poster (radius 16) with the
 * Save heart on its top-right (no date chip on the photo: the owner asked for it gone, 13 Nov; the
 * meta line says the date); the tags (the category in its tint, the
 * "soon" tag when it's close, "🔥 Tonight" (components/ui/SoonTag.tsx), then
 * any state: "Sold out", "Ended", "Reserved seating", or a trending
 * qualifier, then "5 dates" or "2 cities" for an event with other dates; no "Free" tag, since the price label says it); the title
 * (Bootzy, as entered, at most two lines: owner, 27 Dec 2026); two meta lines, "Sat 14 Nov · 5pm" (a `<time>`)
 * and "The Depot Theatre, Coburg, VIC" (cardWhen and cardPlaceLine, shown
 * as written, never in capitals, each cut short if it doesn't fit); then the
 * foot, with who's going on the left and the orange price label on the right. No ticket button and no "By
 * {organiser}": the card opens the event, where both are.
 *
 * The whole card opens the event: the title's link stretches over the card
 * and its hover margin (`::after`), and only Save and a clip's Play sit above
 * it (z-10) as siblings, so nothing interactive is nested in a link. The
 * price label is plain text under the link's stretch: a tap on it opens the
 * event, and it's never a tab stop. The link is named by the title alone;
 * the tags, date, place, going and price are read as the text around it.
 * Tab order: the card's link, Play (with a clip), then Save.
 *
 * Hover (and keyboard focus) fills a cream panel just outside the card (dark:
 * #1a1a1a; 6px out on phones, and 16px
 * from 768px), underlines the title and turns the price label black with an
 * orange label (as Buy tickets' hover), over 200ms; no lift and no scale. A
 * press on touch shows the panel too. The panel is absolutely placed, so it
 * never moves the layout. Keyboard focus also rings that panel (the link's own
 * ring is dropped in globals.css, only where `:has()` works). `surface="cream"`
 * swaps the panel for an outlined white card (SURFACES, above). Sold out: the "Sold out" tag and the image at 60%.
 * Ended: the "Ended" tag and a greyed image.
 *
 * Attendance is a count, with colour-dot faces only in the demo (list
 * payloads carry no names live); the demo banner says it's sample data, so
 * the card doesn't repeat it. Below three, "Who’s going?" with the filler squares, never a number. `mode` decides it (default: the app's
 * mode). `signal` (Popular right now) adds one qualifier tag, or the going
 * count it carries.
 *
 * Sibling cards line up: the card is a flex column and its foot is pushed to
 * the bottom with `mt-auto`, keeping a price label's height even when there's
 * no label, so the feet share a line whatever the titles' lengths. The card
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
  surface = "default",
  className = "",
}: {
  event: SheltuhEvent;
  mode?: "demo" | "live";
  signal?: TrendingSignal;
  showSave?: boolean;
  /** The image loads eagerly (a card in the page's first row); by default it is lazy. */
  priority?: boolean;
  now?: Date;
  /** What the card sits on: `cream` for a cream panel (an outlined white card, Round 2 §1.5). */
  surface?: "default" | "cream";
  className?: string;
}) {
  const look = SURFACES[surface];
  // The seam for the event's city (search spec: "Venue, Suburb, City" and the poster's alt): pass it here once the
  // API carries it. Until then the place line ends with the suburb's state.
  const city: string | null = null;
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
      data-card-surface={surface}
      className={`group/card @container relative isolate flex w-full min-w-0 flex-col ${look.root} ${className}`.replace(/\s+/g, " ").trim()}
    >
      {/* The hover, focus and press panel: cream just outside the card, behind everything in it. */}
      {surface === "default" && (
        <span
          aria-hidden="true"
          data-card-hover=""
          className="pointer-events-none absolute -inset-1.5 -z-10 md:-inset-4 rounded-card bg-hover opacity-0 outline-foreground group-hover/card:opacity-100 group-has-[[data-card-link]:focus-visible]/card:opacity-100 group-has-[[data-card-link]:focus-visible]/card:outline-2 group-has-[[data-card-link]:active]/card:opacity-100 motion-safe:transition-opacity motion-safe:duration-200 motion-safe:ease-out"
        />
      )}
      <div data-card-media="" className={`relative overflow-hidden ${look.media}`}>
        <EventArt
          poster={event.poster}
          imageUrl={event.imageUrl}
          imageFocus={event.imageFocus}
          title={event.title}
          scene={categoryLabel(event)}
          // For image search; the box is aria-hidden, so a screen reader hears the title once, from the link.
          alt={cardPosterAlt(cardTitle(event), event.venueName, city)}
          fit="poster"
          priority={priority}
          sizes={CARD_PHOTO_SIZES}
          // Sold out: the image at 60%. Ended: greyed; it's still there to look at, but nothing's on.
          className={`${MEDIA} w-full ${state === "ended" ? "grayscale" : state === "sold-out" ? "opacity-60" : ""}`.trim()}
        />
      </div>
      {/* The tags, the title and the meta lines close together: 4px apart (the owner's spacing fix, 21 Dec 2026). */}
      <div className={`flex min-w-0 flex-col gap-1 pt-4 ${look.pad}`.trim()}>
        <p data-card-tags="" className="flex min-w-0 flex-wrap gap-2">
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
        <h3 className="event-title-display line-clamp-2 break-words">
          <Link
            href={href}
            // The event page is pushed in from the right (components/events/EventPageTransition.tsx).
            transitionTypes={PUSH}
            data-card-link=""
            className={`underline decoration-transparent underline-offset-4 group-hover/card:decoration-current focus-visible:decoration-current after:absolute after:z-0 ${look.link} after:content-[''] motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out`}
          >
            {cardTitle(event)}
          </Link>
        </h3>
        <MetaLines when={cardWhen(event, now)} where={cardPlaceLine(event, city)} />
      </div>
      {event.clip && (
        // The clip's Play (docs/design/event-clips.md §5.1): after the card's link and before Save in
        // the DOM (tab order: link, Play, Save), at the image's bottom-right on screen. The frame repeats
        // the image's own box (its aspect class), so nothing is measured; only the button in it takes
        // pointer events, so a tap anywhere else on the image still opens the event.
        <div data-clip-frame="" className={`pointer-events-none absolute inset-x-0 top-0 z-10 ${MEDIA}`}>
          <ClipPlayButton event={event} className="pointer-events-auto absolute right-2 bottom-2" />
        </div>
      )}
      {showSave && (
        // After the text in the DOM (so it follows the card's link in tab order), over the photo's corner on screen.
        <SaveButton
          event={{ id: event.id, title: event.title, slug: event.slug }}
          variant="overlay"
          className="absolute top-0 right-0 z-10 lg-fine:top-1 lg-fine:right-1"
        />
      )}
      {/* The foot: mt-auto pins it to the bottom of an equal-height card. Not z-10: the price label
          is text under the card's link, so a tap on it opens the event. min-h-14 keeps a label's
          room when there's none (sold out, ended), so the feet still line up. One line from a 16rem
          card (who's going on the left, the price on the right); on a narrower one (the phone grid)
          the price sits under who's going, on the right, the same on every card in the row. */}
      <div
        data-card-foot=""
        className={`mt-auto flex min-h-14 flex-col justify-end gap-2 pt-4 @3xs:flex-row @3xs:items-center @3xs:justify-between ${look.foot}`.trim()}
      >
        {/* Who's going, always (never empty: the filler squares and "Who’s going?"), but no question once it's
            over, or when the host switched Who's Going off (cardHasGoingRow). */}
        {cardHasGoingRow(event, state, going) && <GoingRow going={going} faces={faces} source={goingFillerSource(event)} />}
        <CardPrice event={event} now={now} variant="tag" className="shrink-0 self-end @3xs:ml-auto @3xs:self-auto" />
      </div>
    </div>
  );
}

/** One line of a placeholder: a grey bar in a line box of the real text's own height (its class: its line-height). */
function PlaceholderLine({ text, bar, className = "" }: { text: string; bar: string; className?: string }) {
  return (
    <p className={`${text} ${className}`.trim()}>
      <span className={`inline-block h-3 rounded-badge bg-surface align-middle ${bar}`} />
    </p>
  );
}

/**
 * A card's shape while events load: flat grey, no shimmer (docs/design/motion.md, "Waiting"). The real card's parts
 * at their real heights, so the results land where the shapes were: the photo, the scene tag, the title (two lines on
 * a phone's narrow card, one from 768px, as most are), the date and place (three lines, then two), and the foot (who's
 * going and the 40px price, stacked on a narrow card, side by side from 16rem).
 */
export function EventCardPlaceholder({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`@container flex w-full flex-col ${className}`.trim()}>
      <div className={`${MEDIA} rounded-card bg-surface`} />
      <div className="flex flex-col gap-1 pt-4">
        <div className="h-6 w-20 max-w-full rounded-badge bg-surface" />
        <div>
          <PlaceholderLine text="event-title-display" bar="w-full" />
          <PlaceholderLine text="event-title-display" bar="w-2/3" className="md:hidden" />
        </div>
        <div>
          <PlaceholderLine text="card-meta" bar="w-28 max-w-full" />
          <PlaceholderLine text="card-meta" bar="w-full" />
          <PlaceholderLine text="card-meta" bar="w-1/2" className="md:hidden" />
        </div>
      </div>
      <div className="mt-auto flex min-h-14 flex-col justify-end gap-2 pt-4 @3xs:flex-row @3xs:items-center @3xs:justify-between">
        <div className="h-6 w-28 max-w-full rounded-badge bg-surface" />
        <div className="h-10 w-16 shrink-0 self-end rounded-badge bg-surface @3xs:self-auto" />
      </div>
    </div>
  );
}
