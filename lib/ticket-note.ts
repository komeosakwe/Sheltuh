import {
  checkShortText,
  cleanShortText,
  isBlankShortText,
  type ShortTextCheckOptions,
  type ShortTextProblem,
} from "@/lib/before-you-go";

/**
 * The line on the ticket (`ticketNote`; the editor's "Line on the ticket"):
 * one short line the organiser writes for every ticket of their event, shown
 * under the event's name on the buyer's ticket ("Be here. Be now. Phones stay
 * in the pouch."). Only ticket holders see it: the ticket page
 * (CustomerOrder), a ticket offer and a received ticket, never the public
 * event (docs/architecture.md, "Ticket note and last entry"). Shared by the
 * API (lib/server/event-input.ts parseTicketNote, the source of truth) and
 * the editor, so the limit and the cleaning can't drift. The database holds
 * the same rules (events_ticket_note_check: private.before_you_go_text_ok
 * with 60), so the text checks are lib/before-you-go.ts's checkShortText.
 */

/** Most characters (code points after NFC, as the database's char_length counts them), once cleaned. */
export const TICKET_NOTE_MAX_LENGTH = 60;

/** The field's name wherever a message or label names it. */
export const TICKET_NOTE_LABEL = "Line on the ticket";

export const TICKET_NOTE_TOO_LONG = `The line on the ticket must be ${TICKET_NOTE_MAX_LENGTH} characters or fewer.`;
export const TICKET_NOTE_NO_LINKS = "The line on the ticket can't include links or web addresses.";
export const TICKET_NOTE_NO_EMAILS = "The line on the ticket can't include email addresses.";
export const TICKET_NOTE_HIDDEN = "The line on the ticket can't contain control, invisible or text-direction characters.";
export const TICKET_NOTE_STACKED_MARKS = "The line on the ticket can't stack accents or other marks on one character.";
export const TICKET_NOTE_ILL_FORMED = "The line on the ticket can't contain incomplete characters. Type it again.";

const MESSAGES: Record<Exclude<ShortTextProblem, "blank">, string> = {
  too_long: TICKET_NOTE_TOO_LONG,
  ill_formed: TICKET_NOTE_ILL_FORMED,
  hidden: TICKET_NOTE_HIDDEN,
  stacked_marks: TICKET_NOTE_STACKED_MARKS,
  link: TICKET_NOTE_NO_LINKS,
  email: TICKET_NOTE_NO_EMAILS,
};

/** The line as the API stores it: NFC, every whitespace run (line breaks and tabs too) to one space, trimmed. */
export function cleanTicketNote(text: string): string {
  return cleanShortText(text);
}

/** The line's length as the limit counts it: code points of the cleaned text (cleanTicketNote), for the editor's counter. */
export function ticketNoteLength(text: string): number {
  return Array.from(cleanTicketNote(text)).length;
}

/**
 * The line as the API stores it: cleaned (cleanTicketNote), or null when
 * nothing visible is left (a blank line clears it). Doesn't check anything:
 * validateTicketNote does.
 */
export function normaliseTicketNote(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  return isBlankShortText(text) ? null : cleanTicketNote(text);
}

/**
 * Checks the line as typed: once cleaned, 1 to TICKET_NOTE_MAX_LENGTH
 * characters, no control, invisible or text-direction characters, no
 * incomplete characters, no web or email addresses (and, with
 * `options.tooManyMarks`, the API's check, no stacked marks). A blank line is
 * fine: it clears the line. The message to show, or null when the API will
 * take it.
 */
export function validateTicketNote(raw: string, options: ShortTextCheckOptions = {}): string | null {
  const problem = checkShortText(raw, TICKET_NOTE_MAX_LENGTH, options);
  return problem === null || problem === "blank" ? null : MESSAGES[problem];
}
