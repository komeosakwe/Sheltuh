/**
 * Per-booking ticket limits for general admission tiers, shared by the
 * ticket selector and the seat page's general admission steppers (a mixed
 * event). The checkout API enforces the same numbers.
 */
import { CHECKOUT_HOLD_MINUTES, MAX_FREE_TICKETS_PER_ORDER } from "./checkout-window";
import { admitsOf, groupsIn } from "./ticket-groups";
import type { TicketType } from "./types";

/** At most this many of one ticket type per booking. */
export const MAX_QUANTITY_PER_TYPE = 8;

/**
 * At most this many PEOPLE of one ticket type per order (groups count as the
 * people they admit): the API's rule (lib/server/order-input.ts). The
 * selector's own limit, MAX_QUANTITY_PER_TYPE, is lower for singles.
 */
export const MAX_PEOPLE_PER_TYPE = 20;

export type Quantities = Record<string, number>;

/** How many free tickets `quantities` holds across `ticketTypes`. */
export function freeTicketsIn(ticketTypes: TicketType[], quantities: Quantities): number {
  return ticketTypes.reduce((n, t) => n + (t.priceCents === 0 ? (quantities[t.id] ?? 0) : 0), 0);
}

/**
 * What's left of a ticket type in tickets as a buyer orders them: people for
 * a single ticket, whole groups for a group ticket (`remaining` counts people).
 * Undefined when the server didn't say (more than 10 people are left, or for a
 * group ticket more than MAX_PEOPLE_PER_TYPE).
 */
export function remainingUnits(ticket: TicketType): number | undefined {
  return ticket.remaining === undefined ? undefined : groupsIn(ticket, ticket.remaining);
}

/**
 * A ticket type's own limit per booking, in tickets (groups, for a group
 * ticket): its capacity, what's left when the server says (`remaining`, only
 * sent at 10 or fewer people, or 20 for a group ticket), and at most MAX_QUANTITY_PER_TYPE, or for a
 * group MAX_PEOPLE_PER_TYPE people. `quantityAvailable` is the capacity, not
 * what's still unsold, so "Only N left" comes from `remaining` alone.
 */
export function ownLimit(ticket: TicketType): number {
  const cap = Math.min(MAX_QUANTITY_PER_TYPE, groupsIn({ admits: admitsOf(ticket) }, MAX_PEOPLE_PER_TYPE));
  return Math.min(groupsIn(ticket, ticket.quantityAvailable), remainingUnits(ticket) ?? Infinity, cap);
}

/**
 * The words for a ticket type nothing of which can be booked right now although it isn't sold out: the server
 * says none are left (`remaining: 0`) without `soldOut`, because the rest are in other people's checkouts
 * (general admission holds, at most 20 minutes each). Any they don't buy come back.
 */
export const TICKETS_IN_BASKETS_TEXT = "The rest are in other people's baskets. Try again in a few minutes.";

/** `tickets_held` while the buyer's own last checkout couldn't be released: theirs, not "other people's". */
export const TICKETS_STILL_HELD = `Your last checkout is still holding its tickets, and there aren’t enough others left. Try Checkout again in a moment; they’re released within ${CHECKOUT_HOLD_MINUTES} minutes anyway. You weren’t charged.`;

export function ownLimitHint(ticket: TicketType): string {
  const group = admitsOf(ticket) > 1;
  if (ticket.remaining === 0 && ticket.soldOut !== true) return TICKETS_IN_BASKETS_TEXT;
  const perBooking = `Up to ${ownLimit(ticket)} per booking.`;
  const left = remainingUnits(ticket);
  if (left === undefined || left <= 0) return perBooking;
  // "Only 3 left." says the limit on its own; "Only 9 left. Up to 8 per booking." when both bite.
  const noun = group ? (left === 1 ? " group" : " groups") : "";
  const only = `Only ${left}${noun} left.`;
  return ownLimit(ticket) < left ? `${only} ${perBooking}` : only;
}

/** The server said 10 or fewer people are left (and some whole tickets are). */
export const isLow = (ticket: TicketType) => (remainingUnits(ticket) ?? 0) > 0;

/** A tier that can't be bought yet (sequential release: it opens when the tier above sells out): the words that stand in for its stepper. */
export function opensWhenText(ticket: TicketType): string | null {
  return ticket.opensAfter ? `Opens after ${ticket.opensAfter.name}` : null;
}

/**
 * `selection` without the ticket types that can't be booked any more (sold out, or waiting for the one above): their
 * rows have words in place of a stepper, so a buyer couldn't take them out. The same object when there are none; `gone`
 * is what left, by name. For when what's on sale is read again under a buyer's choice.
 */
export function stillBookable(ticketTypes: TicketType[], selection: Quantities): { selection: Quantities; gone: string[] } {
  const lost = ticketTypes.filter((t) => (selection[t.id] ?? 0) > 0 && (t.soldOut === true || opensWhenText(t) !== null));
  if (lost.length === 0) return { selection, gone: [] };
  const kept = { ...selection };
  for (const t of lost) delete kept[t.id];
  return { selection: kept, gone: lost.map((t) => t.name) };
}

/** What a buyer is told (in the page's status) about tickets stillBookable took out. */
export const takenOutText = (gone: string[]): string =>
  `${gone.join(", ")}: no longer on sale, so ${gone.length === 1 ? "it was" : "they were"} taken out of your order.`;

/** Why a free ticket's stepper stops: the per-booking cap on free tickets, across every free type. */
export const FREE_TICKETS_LIMIT_TEXT = `Up to ${MAX_FREE_TICKETS_PER_ORDER} free tickets per booking.`;

/** How many of a ticket type a selection can hold (`cap`), and the words for why no more (`reason`). */
export interface StepperLimit {
  cap: number;
  reason: string;
}

/**
 * A general admission stepper's limit for `ticket` in `selection` (the web's ticket selector and the app's): a paid
 * type's own limit (ownLimit, worded by ownLimitHint); a free type's is the lower of that and the room left under
 * MAX_FREE_TICKETS_PER_ORDER across every free type in `ticketTypes` (this one's own count aside), worded
 * FREE_TICKETS_LIMIT_TEXT when that's what bites. The checkout API enforces the same numbers.
 */
export function stepperLimit(ticket: TicketType, ticketTypes: TicketType[], selection: Quantities): StepperLimit {
  const own = ownLimit(ticket);
  if (ticket.priceCents > 0) return { cap: own, reason: ownLimitHint(ticket) };
  const freeRoom = MAX_FREE_TICKETS_PER_ORDER - (freeTicketsIn(ticketTypes, selection) - (selection[ticket.id] ?? 0));
  return freeRoom < own ? { cap: freeRoom, reason: FREE_TICKETS_LIMIT_TEXT } : { cap: own, reason: ownLimitHint(ticket) };
}
