/**
 * A promo code in the buyer's basket (docs/architecture.md, "Promo codes"):
 * the server's prices for it put on the event's ticket types, so every figure
 * worked out from them (fees, totals, limits) follows. The prices are always
 * the lookup's, never worked out here. No React, Next or server imports.
 */
import type { PromoCodeLookup } from "./api/types";
import { MAX_FREE_TICKETS_PER_ORDER } from "./checkout-window";
import type { Quantities } from "./ticket-limits";
import type { TicketType } from "./types";

/** `ticketTypes` at the prices the server gave for the code; as they are without one. */
export function withPromoPrices(ticketTypes: TicketType[], promo: PromoCodeLookup | null): TicketType[] {
  if (!promo) return ticketTypes;
  const prices = new Map(promo.prices.map((price) => [price.ticketTypeId, price.priceCents]));
  return ticketTypes.map((ticket) => {
    const priceCents = prices.get(ticket.id);
    // Only ever cheaper: a price that has dropped since the code was checked stays as it is.
    return priceCents !== undefined && priceCents < ticket.priceCents ? { ...ticket, priceCents } : ticket;
  });
}

/** What the code takes off this basket, before the booking fee: 0 when it covers none of the tickets chosen. */
export function promoDiscountCents(fullPrice: TicketType[], withPromo: TicketType[], quantities: Quantities): number {
  const subtotal = (tickets: TicketType[]) => tickets.reduce((sum, t) => sum + t.priceCents * (quantities[t.id] ?? 0), 0);
  return subtotal(fullPrice) - subtotal(withPromo);
}

/**
 * Whether the code makes some of the tickets chosen free while others still
 * cost money: the server refuses those together (a free booking is confirmed
 * by email, a paid one by paying). Tickets that are free anyway don't count.
 */
export function promoFreesOnlySome(fullPrice: TicketType[], withPromo: TicketType[], quantities: Quantities): boolean {
  const chosen = withPromo.filter((t) => (quantities[t.id] ?? 0) > 0);
  const madeFree = chosen.some((t) => t.priceCents === 0 && (fullPrice.find((full) => full.id === t.id)?.priceCents ?? 0) > 0);
  return madeFree && chosen.some((t) => t.priceCents > 0);
}

/**
 * `quantities` with at most MAX_FREE_TICKETS_PER_ORDER free tickets in all (a
 * code can make paid ones free): the ones past it come off from the last
 * ticket type up. The same object when nothing has to change.
 */
export function clampFreeTickets(ticketTypes: TicketType[], quantities: Quantities): Quantities {
  let room = MAX_FREE_TICKETS_PER_ORDER;
  let next = quantities;
  for (const ticket of ticketTypes) {
    if (ticket.priceCents !== 0) continue;
    const chosen = quantities[ticket.id] ?? 0;
    const kept = Math.min(chosen, room);
    room -= kept;
    if (kept !== chosen) next = { ...next, [ticket.id]: kept };
  }
  return next;
}
