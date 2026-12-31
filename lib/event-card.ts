import type { TrendingSignal } from "./home-sections";
import { cardDateLabel, cardWhenParts, GOING_COUNT_MIN, type CardState } from "./event-labels";
import { eventZone } from "./format";
import { placeNameParts } from "./place";
import { isoInZone } from "./time-zones";
import { getSampleGoing } from "./sample-going";
import type { SheltuhEvent } from "./types";

/**
 * Every event card's helpers. The pure labels live in lib/event-labels.ts
 * (shared with the native app) and are re-exported here, so web callers keep
 * importing them from this module; what stays here reaches the demo's sample
 * going list or the home's trending signals.
 */
export {
  categoryLabel,
  placeLabel,
  placeParts,
  startLabel,
  startDateTimeLine,
  cardDateLabel,
  slideFacts,
  cardMetaParts,
  cardWhenParts,
  cardWhereLabel,
  hasEnded,
  cardCta,
  cardState,
  GOING_COUNT_MIN,
  type StartLabel,
  type CardDateLabel,
  type EventStartFields,
  type CardCta,
  type CardState,
} from "./event-labels";

/** Demo "N going": the fictional sample list's count (always labelled as a sample where it shows). */
export function demoGoing(eventId: string): { count: number } {
  return { count: getSampleGoing(eventId).count };
}

export interface CardGoing {
  count: number;
  /** A demo sample, never real attendance: the card says so. */
  sample: boolean;
}

/**
 * The attendance on a card (§6.2.5 and its Refinement, 22 Oct 2026): a
 * count only, or null for none (no reserved space). No live faces: list
 * payloads carry no names or profile photos, so a card has nothing real to
 * draw them from (the demo's samples have names: cardGoingFaces). An external event has no Who's Going. Demo cards show the
 * fictional sample's count, flagged `sample`. Live cards show only the
 * server's thresholded trending count. Below GOING_COUNT_MIN, nothing.
 */
export function cardGoing(event: SheltuhEvent, mode: "demo" | "live", signal?: TrendingSignal): CardGoing | null {
  if (event.ticketingMode === "external" || event.whosGoingShown === false) return null;
  const going =
    mode === "demo"
      ? { count: demoGoing(event.id).count, sample: true }
      : signal?.kind === "going"
        ? { count: signal.count, sample: false }
        : null;
  return going && going.count >= GOING_COUNT_MIN ? going : null;
}

/**
 * The count in a card's going row: cardGoing's, or, for an event ticketed elsewhere, how many tapped "I'm
 * going" on its page (the feed's `goingCount`; the demo's sample). Same threshold, and still a count only.
 */
export function cardRowGoing(event: SheltuhEvent, mode: "demo" | "live", signal?: TrendingSignal): CardGoing | null {
  if (event.ticketingMode !== "external") return cardGoing(event, mode, signal);
  if (event.whosGoingShown === false) return null;
  const count = mode === "demo" ? demoGoing(event.id).count : (event.goingCount ?? 0);
  return count >= GOING_COUNT_MIN ? { count, sample: mode === "demo" } : null;
}

/**
 * Whether a card has its going row: with a count (cardRowGoing), or "Who’s going?" while people could still be
 * going. Every upcoming event has it, those ticketed elsewhere too (owner, 25 Dec 2026). Never once it's
 * over, or when the host has switched Who's Going off (`whosGoingShown: false`).
 */
export function cardHasGoingRow(event: SheltuhEvent, state: CardState, going: CardGoing | null): boolean {
  if (event.whosGoingShown === false) return false;
  return going !== null || state !== "ended";
}

/** The This weekend card's going strip and the event page's Who's going? card show at most this many faces. */
export const CARD_FACES_MAX = 3;

/**
 * The faces beside a card's going count (the This weekend card's strip, owner's mockup, 8 Nov 2026):
 * the first few names of the demo's fictional sample list (the same people its event page shows, as
 * initials), or none live, where list payloads carry no names or photos. Only ever beside a count
 * (`going`, from cardGoing): never on their own.
 */
export function cardGoingFaces(event: SheltuhEvent, going: CardGoing | null): string[] {
  // An event ticketed elsewhere has a count only, never who.
  if (!going?.sample || event.ticketingMode === "external") return [];
  return getSampleGoing(event.id)
    .attendees.slice(0, CARD_FACES_MAX)
    .map((attendee) => attendee.displayName);
}

/**
 * The trending qualifier on a card's category line: "Just announced", or
 * "Popular" for a "popular" label or an external event's going
 * signal (it has no Who's Going to count). A going signal on a Sheltüh event
 * returns null: its count shows in the going row instead.
 */
export function signalLabel(signal: TrendingSignal, external: boolean): string | null {
  if (signal.kind === "going") return external ? "Popular" : null;
  return signal.kind === "just-announced" ? "Just announced" : "Popular";
}

/**
 * The card's when line, split around its machine-readable part for a `<time dateTime>` (search spec, 31 Dec
 * 2026): `{ lead: "", text: "Sat 23 Jan · 5:30pm", dateTime: "2027-01-23T17:30:00+11:00" }`, the start in the
 * event's own zone. An event under way reads "Now on · until Sun 1 Nov": the lead stays outside the `<time>`,
 * whose dateTime is the end. The visible text is cardWhenParts' as ever (lead + text). dateTime null: no `<time>`.
 */
export interface CardWhen {
  lead: string;
  text: string;
  dateTime: string | null;
}

const RUNNING_LEAD = "Now on · until ";

export function cardWhen(event: SheltuhEvent, now: Date): CardWhen {
  const zone = eventZone(event.timeZone);
  const text = cardWhenParts(event, now).join(" · ");
  const label = cardDateLabel(event, now);
  if (!("running" in label)) return { lead: "", text, dateTime: isoInZone(event.startsAt, zone) };
  if (!event.endsAt || !label.running.startsWith(RUNNING_LEAD)) return { lead: "", text, dateTime: null };
  return { lead: RUNNING_LEAD, text: label.running.slice(RUNNING_LEAD.length), dateTime: isoInZone(event.endsAt, zone) };
}

/**
 * The web card's place line (search spec, 31 Dec 2026): venue, suburb, then the city, "Little Homey, Brunswick,
 * Melbourne". `city` is the seam for the event's city once the API carries it (passed by components/ui/EventCard);
 * until then the suburb's state stands in its place ("Little Homey, Brunswick, VIC"), as the spec has for a town
 * outside the main cities. Parts that don't exist are left out ("Little Homey", "Brunswick, VIC"), and a city that
 * is the suburb's own name isn't said twice. "" when there's no venue, suburb or city.
 */
export function cardPlaceLine(event: Pick<SheltuhEvent, "venueName" | "suburb" | "state">, city?: string | null): string {
  const venue = event.venueName.trim();
  const place = placeNameParts(event.suburb, event.state);
  const cityName = city?.trim() ?? "";
  const area = cityName || place?.state || "";
  const suburb = place && place.suburb.toLowerCase() !== cityName.toLowerCase() ? place.suburb : "";
  return [venue, suburb, area].filter(Boolean).join(", ");
}

/**
 * The card photo's alt (search spec, 31 Dec 2026): "Poster for THREAD IV at Little Homey", with ", Melbourne"
 * once the card has the city (cardPlaceLine's seam). No venue: "Poster for THREAD IV" (" in Melbourne" with a city).
 */
export function cardPosterAlt(title: string, venueName: string, city?: string | null): string {
  const venue = venueName.trim();
  const cityName = city?.trim() ?? "";
  if (venue) return `Poster for ${title} at ${venue}${cityName ? `, ${cityName}` : ""}`;
  return `Poster for ${title}${cityName ? ` in ${cityName}` : ""}`;
}
