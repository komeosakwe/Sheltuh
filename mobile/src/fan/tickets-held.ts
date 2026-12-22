import type { TicketType } from "~/shared";

/**
 * General admission holds (server branch claude/ga-ticket-holds): a checkout holds its tickets for up to 20 minutes,
 * so a ticket type can have none to book right now without being sold out. The public event says so as `remaining: 0`
 * with `soldOut` false, and a checkout refused for it is a 409 `tickets_held`. Any tickets those checkouts don't buy
 * come back. The web's words are lib/ticket-limits.ts TICKETS_IN_BASKETS_TEXT on that branch.
 */
export const TICKETS_IN_BASKETS = "The rest are in other people’s baskets. Try again in a few minutes.";

/** None can be booked right now, but it isn't sold out: the rest are in other people's checkouts. */
export function ticketsHeld(ticket: Pick<TicketType, "remaining" | "soldOut">): boolean {
  return ticket.remaining === 0 && ticket.soldOut !== true;
}
