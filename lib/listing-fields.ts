import {
  checkLongText,
  checkShortText,
  cleanLongText,
  cleanShortText,
  isBlankShortText,
  type ShortTextCheckOptions,
  type ShortTextProblem,
} from "@/lib/before-you-go";
import { containsWebAddress } from "@/lib/contact-detail";

/**
 * An event's listing fields (docs/architecture.md, "Event listing fields";
 * supabase/migrations/20270105000000_event_listing_fields.sql): the one-line
 * summary, the access details and the venue's postcode. Shared by the API
 * (lib/server/event-input.ts, the source of truth) and the editor, so the
 * limits and the cleaning can't drift. The database holds the same shapes
 * (events_summary_check: private.before_you_go_text_ok with 100;
 * events_access_details_check: private.event_section_body_ok with 300;
 * events_postcode_check). Refusing web and email addresses is the API's
 * rule, as for the line on the ticket. Browser-safe: no server imports.
 */

/** Most characters in the summary (code points after NFC, as the database's char_length counts them), once cleaned. */
export const SUMMARY_MAX_LENGTH = 100;
/** Most characters in the access details, once cleaned (line breaks count). */
export const ACCESS_DETAILS_MAX_LENGTH = 300;
/** A postcode as stored: four digits (events_postcode_check). */
export const POSTCODE_PATTERN = /^[0-9]{4}$/;

export const SUMMARY_LABEL = "One-line summary";
export const ACCESS_DETAILS_LABEL = "Access";

export const POSTCODE_INVALID = "Enter the venue's four-digit postcode.";

function problemMessage(problem: Exclude<ShortTextProblem, "blank">, what: string, max: number): string {
  switch (problem) {
    case "too_long":
      return `${what} must be ${max} characters or fewer.`;
    case "ill_formed":
      return `${what} can't contain incomplete characters. Type it again.`;
    case "hidden":
      return `${what} can't contain control, invisible or text-direction characters.`;
    case "stacked_marks":
      return `${what} can't stack accents or other marks on one character.`;
    case "link":
      return `${what} can't include links or web addresses.`;
    case "email":
      return `${what} can't include email addresses.`;
  }
}

/**
 * The summary as the API stores it: NFC, every whitespace run (line breaks
 * too, so it's always one line) to one space, trimmed; null when nothing
 * visible is left (blank clears it). Doesn't check anything: validateSummary does.
 */
export function normaliseSummary(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  return isBlankShortText(text) ? null : cleanShortText(text);
}

/**
 * Checks the summary as typed: once cleaned (normaliseSummary), 1 to
 * SUMMARY_MAX_LENGTH characters, no control, invisible or text-direction
 * characters, no web or email addresses (and, with `options.tooManyMarks`,
 * the API's stacked-marks check). Blank is fine: it clears it. The message
 * to show, or null when the API will take it.
 */
export function validateSummary(raw: string, options: ShortTextCheckOptions = {}): string | null {
  const problem = checkShortText(raw, SUMMARY_MAX_LENGTH, options);
  return problem === null || problem === "blank" ? null : problemMessage(problem, "The summary", SUMMARY_MAX_LENGTH);
}

/**
 * The access details as the API stores them (lib/before-you-go.ts
 * cleanLongText, a custom section's body rules): NFC, lines joined by "\n",
 * each line's whitespace runs to one space and trimmed, at most one empty
 * line in a row, none first or last; null when nothing visible is left.
 */
export function normaliseAccessDetails(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const cleaned = cleanLongText(text);
  return isBlankShortText(cleaned) ? null : cleaned;
}

/**
 * Checks the access details as typed: once cleaned, 1 to
 * ACCESS_DETAILS_MAX_LENGTH characters over one or more lines, no control,
 * invisible or text-direction characters, no web or email addresses. Blank
 * is fine: it clears them. The message to show, or null.
 */
export function validateAccessDetails(raw: string, options: ShortTextCheckOptions = {}): string | null {
  const what = "The access details";
  const problem = checkLongText(raw, ACCESS_DETAILS_MAX_LENGTH, options);
  if (problem === "blank") return null;
  if (problem !== null) return problemMessage(problem, what, ACCESS_DETAILS_MAX_LENGTH);
  // checkLongText refuses only email addresses (a section's body may link); these may not.
  return containsWebAddress(cleanLongText(raw)) ? problemMessage("link", what, ACCESS_DETAILS_MAX_LENGTH) : null;
}

/** The postcode as stored: trimmed; null when blank. Doesn't check it: isValidPostcode does. */
export function normalisePostcode(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/** Whether `text` (trimmed) is blank or a four-digit postcode. */
export function isValidPostcode(text: string): boolean {
  const postcode = normalisePostcode(text);
  return postcode === null || POSTCODE_PATTERN.test(postcode);
}
