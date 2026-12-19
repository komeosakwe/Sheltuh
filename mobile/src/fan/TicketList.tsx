import {
  admitsOf,
  formatTicketHeadline,
  groupSavingLabel,
  groupTicketsLabel,
  hasEnded,
  isLow,
  opensWhenText,
  ownLimitHint,
  type SheltuhEvent,
  type TicketType,
} from "~/shared";
import { externalTicketsText } from "./checkout-link";

export const NOT_ON_SALE_TEXT = "Tickets aren’t on sale yet.";
export const ENDED_TEXT = "This event has ended.";

export interface TicketLine {
  ticket: TicketType;
  /**
   * The all-inclusive price, from the shared lib/pricing ("A$24.88", a group's "A$240 for 4", "Free"); "Sold out" for
   * a sold-out tier.
   */
  price: string;
  /** Sold out, or waiting for the tier above to sell out: shown, muted. */
  dimmed: boolean;
  /** The lines under the name, in order: what a group gets, the host's description, when it opens, how few are left. */
  notes: { text: string; tone: "foreground" | "muted" }[];
}

/** What lib/pricing's formatTicketHeadline ends a paid price with: the ticket sheet says it its own way. */
const INCL_FEE = " incl. booking fee";

/**
 * A tier's price as the web's ticket list headlines it (formatTicketHeadline: a group's is the whole group's, "A$240
 * for 4", never read as a price per person), without "incl. booking fee", which the ticket sheet says its own way.
 */
export function tierPrice(ticket: TicketType): string {
  const headline = formatTicketHeadline(ticket);
  return headline.endsWith(INCL_FEE) ? headline.slice(0, -INCL_FEE.length) : headline;
}

/** One tier as the list shows it, every word and number from the web's shared helpers. */
export function ticketLine(ticket: TicketType, ticketTypes: readonly TicketType[]): TicketLine {
  const soldOut = ticket.soldOut === true;
  // A tier that sold out before it was set to wait says "Sold out", not "Opens after…" (as the web).
  const waiting = soldOut ? null : opensWhenText(ticket);
  const dimmed = soldOut || waiting !== null;
  const price = soldOut ? "Sold out" : tierPrice(ticket);
  const notes: TicketLine["notes"] = [];
  if (admitsOf(ticket) > 1) {
    const saving = groupSavingLabel(ticket, ticketTypes);
    notes.push({ text: [groupTicketsLabel(admitsOf(ticket)), saving].filter(Boolean).join(" · "), tone: "foreground" });
  }
  if (ticket.description?.trim()) notes.push({ text: ticket.description.trim(), tone: "muted" });
  if (waiting) notes.push({ text: waiting, tone: "foreground" });
  if (!dimmed && isLow(ticket)) notes.push({ text: ownLimitHint(ticket), tone: "foreground" });
  return { ticket, price, dimmed, notes };
}

/**
 * What the event page says about its tickets when there's no ticket sheet to open (App v8 puts the tiers in the
 * action bar's sheet, E3): that the event has ended, where an external event's tickets are sold, or that none are
 * on sale yet. Null when the sheet has the tiers.
 */
export function ticketsNote(event: SheltuhEvent, now: Date): string | null {
  if (hasEnded(event, now)) return ENDED_TEXT;
  if (event.ticketingMode === "external") return externalTicketsText(event);
  if (event.ticketTypes.length === 0) return NOT_ON_SALE_TEXT;
  return null;
}
