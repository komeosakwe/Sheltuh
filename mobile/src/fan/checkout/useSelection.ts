import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import type { Quantities, SheltuhEvent, TicketType } from "~/shared";
import { announceQueued } from "~/ui/announce";
import { checkoutSelections } from "./checkout-store";
import { clampQuantities, initialQuantities, loweredWords, stepTo } from "./selection";

/** The event, with its ticket types at the prices in use (a promo code's, when there is one). */
type SelectionEvent = Pick<SheltuhEvent, "id" | "ticketTypes">;

interface Held {
  eventId: string;
  ticketTypes: TicketType[];
  quantities: Quantities;
  /** Counts a reload lowered, said once (a new object each time, so the same words are said again). */
  notice: { text: string } | null;
}

/** The event's selection as last left (checkout-store), held to its limits now, or where the panel starts. */
function start(event: SelectionEvent): Held {
  const stored = checkoutSelections.get(event.id);
  if (!stored) return { eventId: event.id, ticketTypes: event.ticketTypes, quantities: initialQuantities(event.ticketTypes), notice: null };
  return clamped({ eventId: event.id, ticketTypes: event.ticketTypes, quantities: stored, notice: null }, event.ticketTypes);
}

function clamped(held: Held, ticketTypes: TicketType[]): Held {
  const { quantities, lowered } = clampQuantities(ticketTypes, held.quantities);
  return {
    eventId: held.eventId,
    ticketTypes,
    quantities,
    notice: lowered.length > 0 ? { text: lowered.map(loweredWords).join(" ") } : null,
  };
}

/**
 * The buy panel's selection for `event` (docs/design/app-fan-b4.md §5.2): kept in checkout-store for the run of the
 * app, held to the event's limits each time it's read again (a lowered count is said: "Early: now 3. Only 3 left."),
 * and stepped one at a time with the web selector's words (§7.1).
 */
export function useSelection(event: SelectionEvent) {
  const [held, setHeld] = useState<Held>(() => start(event));
  let current = held;
  if (held.eventId !== event.id) {
    current = start(event);
    setHeld(current);
  } else if (held.ticketTypes !== event.ticketTypes) {
    current = clamped(held, event.ticketTypes);
    setHeld(current);
  }

  // A clamp is kept and said once, after whatever is being said (queued): its notice is a new object each time one
  // happens, and a step clears it.
  const { notice, quantities } = current;
  const eventId = event.id;
  useEffect(() => {
    if (!notice) return;
    checkoutSelections.set(eventId, quantities);
    announceQueued(notice.text);
  }, [notice, eventId, quantities]);

  /** One more (+1) or one fewer (−1) of `ticket`, within its limit; says what changed, or why nothing did. */
  const step = (ticket: TicketType, delta: 1 | -1) => {
    const result = stepTo(ticket, event.ticketTypes, current.quantities, (current.quantities[ticket.id] ?? 0) + delta);
    if (result.quantities) {
      checkoutSelections.set(event.id, result.quantities);
      setHeld({ ...current, quantities: result.quantities, notice: null });
    }
    AccessibilityInfo.announceForAccessibility(result.announcement);
  };

  return { quantities, step };
}
