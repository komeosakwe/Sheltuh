import { calculateOrderSummary, formatAud, opensWhenText, type SheltuhEvent, type TicketType } from "~/shared";
import type { TicketTarget } from "./checkout-link";
import { ticketLine } from "./TicketList";

/** Under the panel's heading when the event has several ticket types: the choice is made on the web's checkout. */
export const CHOOSE_AT_CHECKOUT = "Choose yours at checkout";
/** Under the heading when every ticket type is sold out (the button is "Join waitlist"). */
export const ALL_SOLD_OUT = "Sold out";

/**
 * "Incl. A$1.88 booking fee": the booking fee inside a paid tier's all-inclusive price, from lib/fees.ts
 * (calculateOrderSummary, per ticket; a group ticket's is the whole group's). Null when the buyer pays no fee: a free
 * tier, or one whose host absorbs it. Never the price itself, and never "A$23 + fee" (ACL: no drip pricing).
 */
export function feeLine(ticket: TicketType): string | null {
  const { buyerFeeCents } = calculateOrderSummary(ticket.priceCents, 1, ticket.feePolicy);
  return buyerFeeCents > 0 ? `Incl. ${formatAud(buyerFeeCents)} booking fee` : null;
}

export interface PanelTier {
  id: string;
  name: string;
  /** The all-inclusive price ("A$24.88", "A$240 for 4", "Free"), or "Sold out". */
  price: string;
  /** The fee inside the price (feeLine), or when a waiting tier opens ("Opens after Early"); null for neither. */
  note: string | null;
  /** Sold out, or waiting for the tier above to sell out: shown muted, as not on sale. */
  unavailable: boolean;
}

/** One tier as the panel shows it: its price and dimming from the page's own ticket list (ticketLine). */
export function panelTier(ticket: TicketType, ticketTypes: readonly TicketType[]): PanelTier {
  const line = ticketLine(ticket, ticketTypes);
  const soldOut = ticket.soldOut === true;
  const waiting = soldOut ? null : opensWhenText(ticket);
  return {
    id: ticket.id,
    name: ticket.name,
    price: line.price,
    note: soldOut ? null : (waiting ?? feeLine(ticket)),
    unavailable: line.dimmed,
  };
}

/**
 * The buy panel's details above its button (docs/design/app-fan-b1.md §6.3, after Latte's B1): one ticket type is
 * the heading itself (its name, price and fee line); several are listed under "Tickets" and chosen at checkout,
 * since the web's checkout can't be opened with a ticket type or quantity chosen. Null for an external event (no
 * tiers of ours): its bar is the button alone.
 */
export type TicketPanel = { kind: "single"; tier: PanelTier } | { kind: "list"; note: string; tiers: PanelTier[] };

export function ticketPanel(event: SheltuhEvent, target: TicketTarget): TicketPanel | null {
  if (target.kind !== "checkout" || event.ticketTypes.length === 0) return null;
  const tiers = event.ticketTypes.map((ticket) => panelTier(ticket, event.ticketTypes));
  const [only] = tiers;
  if (tiers.length === 1 && only) return { kind: "single", tier: only };
  return { kind: "list", note: target.label === "Join waitlist" ? ALL_SOLD_OUT : CHOOSE_AT_CHECKOUT, tiers };
}
