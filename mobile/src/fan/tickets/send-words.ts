import { ApiError } from "~/api/client";
import { PERSON_NAME_MAX_LENGTH, SUPPORT_EMAIL, TICKET_TRANSFER_RULES, type CustomerOrder, type CustomerTicket, type TicketTransferErrorCode } from "~/shared";


/** What sending does (App v8 H11), with the server's own times (lib/ticket-transfer-rules.ts). */
export const SEND_BODY = `They get an email to accept it. Once they accept, the ticket moves to their account and your copy of it stops working. If they don’t accept within ${TICKET_TRANSFER_RULES.pendingFor}, it comes back to you.`;
export const SENDING_CLOSED = `Tickets can be sent until ${TICKET_TRANSFER_RULES.cutoffBeforeStart} before the event starts.`;

/** What each refusal says (the web's SEND_ERROR_MESSAGES). */
const REFUSALS: Partial<Record<TicketTransferErrorCode, string>> = {
  transfer_pending: "This ticket is already waiting for someone to accept it.",
  ticket_already_sent: "This ticket has already been sent.",
  ticket_checked_in: "This ticket has been checked in, so it can’t be sent.",
  transfers_closed: SENDING_CLOSED,
  event_unlisted: "This event is no longer listed.",
  ticket_type_not_transferable: "This ticket can’t be sent.",
  order_not_paid: "This order isn’t paid, so its tickets can’t be sent.",
  transfer_attempts_used: `This ticket has been offered too many times. Contact ${SUPPORT_EMAIL}.`,
  transfer_pending_cap: "You have too many tickets waiting to be accepted.",
  rate_limited: "You’ve sent a lot of tickets. Try again later.",
  transfer_not_pending: "It’s too late to take this one back.",
};

/** The refusal's words, or `fallback` for a failure that isn't one (the server's own error, a cut-off answer). */
export function refusalText(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  const code = error.body?.code;
  const known = typeof code === "string" ? REFUSALS[code as TicketTransferErrorCode] : undefined;
  return known ?? (error.status < 500 && error.message ? error.message : fallback);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** What the phone can check before asking (the server has the rest). */
export const emailError = (email: string): string | undefined => (EMAIL.test(email.trim()) ? undefined : "Enter a valid email");

/**
 * A name for someone known only by their email: "sam.lee@gmail.com" is "Sam Lee". App v8's H11 asks for the email
 * alone, but the API needs a name to greet them by; they give their own as they accept, and that one goes on the ticket.
 */
export function nameFromEmail(email: string): string {
  const local = email.trim().split("@")[0] ?? "";
  const words = (local.split("+")[0] ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const name = words.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join(" ");
  return Array.from(name || local).slice(0, PERSON_NAME_MAX_LENGTH).join("").trim();
}

/** H12's words: the sender is told by email when it's accepted (lib/server/ticket-transfer-email.ts). */
export const sentBody = (first: string) => `We’ll tell you when ${first} accepts. Until then it shows “Waiting” in your wallet, and you can cancel the send.`;

/** The order's ticket behind a pass, by its code (null: the order isn't read yet, or hasn't got it any more). */
export function liveTicket(order: CustomerOrder | null, ticketCode: string | undefined): CustomerTicket | null {
  return order?.tickets.find((ticket) => ticket.ticketCode === ticketCode) ?? null;
}
