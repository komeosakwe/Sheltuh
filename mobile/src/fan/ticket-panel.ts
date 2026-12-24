import {
  admitsOf,
  calculateOrderSummary,
  formatAud,
  groupSavingLabel,
  isLow,
  opensWhenText,
  ownLimitHint,
  type SheltuhEvent,
  type TicketType,
} from "~/shared";
import type { TicketTarget } from "./checkout-link";
import { tierPrice, ticketLine } from "./TicketList";
import { TICKETS_IN_BASKETS, ticketsHeld } from "./tickets-held";

/** Under a seated event's panel heading when it has several ticket types: they're chosen on the seat page. */
export const CHOOSE_AT_CHECKOUT = "Choose yours at checkout";
/** A sold-out type's tag in the panel. */
export const SOLD_OUT = "Sold out";

/**
 * "Incl. A$1.88 booking fee": the booking fee inside a paid tier's all-inclusive price, from lib/fees.ts
 * (calculateOrderSummary, per ticket; a group ticket's is the whole group's). Null when the buyer pays no fee: a free
 * tier, or one whose host absorbs it. Never the price itself, and never "A$23 + fee" (ACL: no drip pricing). Only a
 * seated event's panel says it (the general admission panel states the fee once, above Checkout).
 */
export function feeLine(ticket: TicketType): string | null {
  const { buyerFeeCents } = calculateOrderSummary(ticket.priceCents, 1, ticket.feePolicy);
  return buyerFeeCents > 0 ? `Incl. ${formatAud(buyerFeeCents)} booking fee` : null;
}

/** A seated event's tier, as B1's read-only panel shows it (docs/design/app-fan-b1.md §6.3). */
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

/** A seated event's B1 panel: one tier heads it; several are listed under "Tickets" and chosen on the seat page. */
export type SeatedPanel = { kind: "single"; tier: PanelTier } | { kind: "list"; note: string; tiers: PanelTier[] };

/** A general admission row's words (docs/design/app-fan-b4.md §5.3): each from the web's shared helpers. */
export interface PanelRow {
  ticket: TicketType;
  /** The all-inclusive price per ticket ("A$24.88", "A$85.30 for 4", "Free"), shown even when not on sale. */
  price: string;
  /** "Admits 4 · save A$22.70" for a group ticket, else null. */
  group: string | null;
  /** The host's description (2 lines, 4 at large text; the page has it in full). */
  description: string | null;
  /** "Only 3 left.", "Opens after Early" or the rest being in other people's baskets (in the foreground), or null. */
  status: string | null;
  /**
   * On sale (a stepper), sold out (the tag), waiting for the tier above (its "Opens after …" says so), or held: none
   * left right now but not sold out, the rest in other people's checkouts (TICKETS_IN_BASKETS says so; no stepper).
   */
  availability: "on-sale" | "sold-out" | "waiting" | "held";
  /** The row's text as one element: "Early, A$24.88, Only 3 left." */
  label: string;
}

export function panelRow(ticket: TicketType, ticketTypes: readonly TicketType[]): PanelRow {
  const soldOut = ticket.soldOut === true;
  const waiting = soldOut ? null : opensWhenText(ticket);
  const held = !soldOut && !waiting && ticketsHeld(ticket);
  const availability = soldOut ? "sold-out" : waiting ? "waiting" : held ? "held" : "on-sale";
  const admits = admitsOf(ticket);
  const group = admits > 1 ? [`Admits ${admits}`, groupSavingLabel(ticket, ticketTypes)].filter(Boolean).join(" · ") : null;
  const description = ticket.description?.trim() || null;
  const status = waiting ?? (held ? TICKETS_IN_BASKETS : availability === "on-sale" && isLow(ticket) ? ownLimitHint(ticket) : null);
  const price = tierPrice(ticket);
  const label = [ticket.name, price, group, description, status, soldOut ? SOLD_OUT : null].filter(Boolean).join(", ");
  return { ticket, price, group, description, status, availability, label };
}

/**
 * What the event page's buy panel holds (docs/design/app-fan-b4.md §5.3), chosen by the button's label and the
 * tiers: null for an external event (the button alone, to its host's site) or no tiers of ours; a seated event keeps
 * B1's read-only panel until the seat page comes to the app (D3); every type sold out lists them over the waitlist;
 * otherwise the rows to choose from, with steppers.
 */
export type TicketPanel = { kind: "seated"; seated: SeatedPanel } | { kind: "waitlist"; rows: PanelRow[] } | { kind: "select"; rows: PanelRow[] };

export function ticketPanel(event: SheltuhEvent, target: TicketTarget): TicketPanel | null {
  if (target.kind !== "checkout" || event.ticketTypes.length === 0) return null;
  const rows = () => event.ticketTypes.map((ticket) => panelRow(ticket, event.ticketTypes));
  if (target.label === "Join waitlist") return { kind: "waitlist", rows: rows() };
  if (target.label === "Choose seats" || event.ticketTypes.some((ticket) => ticket.seated)) {
    const tiers = event.ticketTypes.map((ticket) => panelTier(ticket, event.ticketTypes));
    const [only] = tiers;
    return {
      kind: "seated",
      seated: tiers.length === 1 && only ? { kind: "single", tier: only } : { kind: "list", note: CHOOSE_AT_CHECKOUT, tiers },
    };
  }
  return { kind: "select", rows: rows() };
}
