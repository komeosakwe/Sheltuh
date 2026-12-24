import {
  cardState,
  cardTitle,
  cardWhenParts,
  cardWhereLabel,
  categoryLabel,
  datesLabel,
  EXTERNAL_NO_PRICE_LABEL,
  formatCardPriceLabel,
  type SheltuhEvent,
} from "~/shared";
import { stateTags } from "./CategoryTag";

/**
 * What a card or row says, all from the web's shared helpers (lib/event-labels.ts, lib/pricing.ts): the app never
 * works out a price. The price is the all-inclusive one ("From A$24.88"), or none: no tickets yet, an external
 * event without its host's price, sold out (the tag says it) or ended.
 */
export function cardPrice(event: SheltuhEvent, now: Date): string | null {
  const state = cardState(event, now);
  if (state === "sold-out" || state === "ended") return null;
  const label = formatCardPriceLabel(event);
  return label && label !== EXTERNAL_NO_PRICE_LABEL ? label : null;
}

/** "Sat 14 Nov · 5pm". */
export function cardWhen(event: SheltuhEvent, now: Date): string {
  return cardWhenParts(event, now).join(" · ");
}

/** The server sends a feed event's going count only at this many or more (privacy): never shown below it. */
export const GOING_COUNT_MIN = 3;

/** A feed event's going count, when the API sent one (GET /events only, 3 or more); null otherwise. */
export function feedGoingCount(event: Pick<SheltuhEvent, "goingCount">): number | null {
  const count = event.goingCount;
  return typeof count === "number" && Number.isInteger(count) && count >= GOING_COUNT_MIN ? count : null;
}

/**
 * What the going row says with no count to show (none sent: fewer than 3 going, or the host turned Who's going off):
 * true for each of those, never "0 going".
 */
export const GOING_EMPTY_LABEL = "Who’s going?";

/**
 * The event page's going row with no count to show when this account says it's going (as the web's
 * lib/going-display.ts GOING_YOU_LABEL). Never "Be the first to go": below 3 the API reports none, one and two alike.
 */
export const GOING_YOU_LABEL = "You’re going";

/** "113 going", "1,204 going". */
export function goingLabel(count: number): string {
  return `${count.toLocaleString("en-AU")} going`;
}

/** With both counts to show, whose the first one is: Who's Going is ticket holders. "113 ticket holders going". */
export function holdersGoingLabel(count: number): string {
  return `${count.toLocaleString("en-AU")} ticket holders going`;
}

/** The ticketless count, in its own words so it never reads as part of the other: "5 say they’re going". */
export function sayingGoingLabel(count: number): string {
  return `${count.toLocaleString("en-AU")} say they’re going`;
}

/**
 * A card's one label: "{title}, {when}, {where}, {price}, {state tags}, {"3 cities"}, {category}", leaving out what's absent, then
 * "{n} going" when the feed item's action row shows a count (said here: the row's own count is hidden).
 */
export function cardAccessibilityLabel(event: SheltuhEvent, now: Date): string {
  const going = feedGoingCount(event);
  return [
    cardTitle(event),
    cardWhen(event, now),
    cardWhereLabel(event),
    cardPrice(event, now),
    ...stateTags(event, now),
    datesLabel(event, now),
    categoryLabel(event),
    going === null ? null : goingLabel(going),
  ]
    .filter(Boolean)
    .join(", ");
}

/** A row's label: "{title}, {when}, {where}, {price or status}, {"3 cities"}". */
export function rowAccessibilityLabel(event: SheltuhEvent, now: Date): string {
  const status = cardPrice(event, now) ?? stateTags(event, now).filter((tag) => tag !== "Reserved seating")[0] ?? null;
  return [cardTitle(event), cardWhen(event, now), cardWhereLabel(event), status, datesLabel(event, now)].filter(Boolean).join(", ");
}
