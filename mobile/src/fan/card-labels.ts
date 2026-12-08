import {
  cardState,
  cardWhenParts,
  cardWhereLabel,
  categoryLabel,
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

/** A card's one label: "{title}, {when}, {where}, {price}, {state tags}, {category}", leaving out what's absent. */
export function cardAccessibilityLabel(event: SheltuhEvent, now: Date): string {
  return [event.title, cardWhen(event, now), cardWhereLabel(event), cardPrice(event, now), ...stateTags(event, now), categoryLabel(event)]
    .filter(Boolean)
    .join(", ");
}

/** A row's label: "{title}, {when}, {where}, {price or status}". */
export function rowAccessibilityLabel(event: SheltuhEvent, now: Date): string {
  const status = cardPrice(event, now) ?? stateTags(event, now).filter((tag) => tag !== "Reserved seating")[0] ?? null;
  return [event.title, cardWhen(event, now), cardWhereLabel(event), status].filter(Boolean).join(", ");
}
