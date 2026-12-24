import { containsEmailAddress, containsWebAddress } from "@/lib/contact-detail";

/**
 * "Before you go": the organiser's short rows for people going to their event,
 * a label and a value each ("Entry": "7:30 pm – 10:30 pm", "Age": "18+ · Photo
 * ID required"), shown on the event page and for the ticket email, the
 * reminder, the free-ticket confirmation and the buyer's ticket page
 * (docs/architecture.md, "Before you go"). Shared by the API
 * (lib/server/event-input.ts parseBeforeYouGo, the source of truth) and the
 * editor, so the limits and the cleaning can't drift. The database holds the
 * same limits (events_before_you_go_check, private.before_you_go_ok).
 */

/** One row: a short label (shown uppercase, stored as typed) and its value. Plain text, one line each. */
export interface BeforeYouGoItem {
  label: string;
  value: string;
}

/** The section's heading wherever the rows are shown. */
export const BEFORE_YOU_GO_TITLE = "Before you go";
/** Most rows, after blank ones are dropped. */
export const BEFORE_YOU_GO_MAX_ITEMS = 5;
/** Most characters in a label (code points after NFC, as the database's char_length counts them), once cleaned. */
export const BEFORE_YOU_GO_LABEL_MAX_LENGTH = 20;
/** Most characters in a value (code points after NFC), once cleaned. */
export const BEFORE_YOU_GO_VALUE_MAX_LENGTH = 80;
/**
 * The labels the editor offers (the owner's reference); any label is accepted. No "Age": an event's age
 * restriction is its own field (lib/age-restriction.ts), shown on the event page's facts.
 */
export const BEFORE_YOU_GO_SUGGESTED_LABELS = ["Entry", "Access", "Extras"] as const;

/**
 * Longer raw lists than this are refused before any row is looked at, and a
 * part's raw text longer than 4 × its limit (UTF-16 units) before any
 * cleaning or pattern runs on it: every check stays cheap however much is sent.
 */
export const BEFORE_YOU_GO_MAX_RAW_ITEMS = BEFORE_YOU_GO_MAX_ITEMS * 4;
const RAW_FACTOR = 4;

export const BEFORE_YOU_GO_TOO_MANY = `Keep it to ${BEFORE_YOU_GO_MAX_ITEMS} rows or fewer.`;

/** A row's part, as the messages name it. */
export type BeforeYouGoPart = "label" | "value";

const MAX_LENGTH: Record<BeforeYouGoPart, number> = {
  label: BEFORE_YOU_GO_LABEL_MAX_LENGTH,
  value: BEFORE_YOU_GO_VALUE_MAX_LENGTH,
};

// The messages. Rows are numbered from 1, in the order given (blank rows included, so "Row 2" is the second on screen).
export const beforeYouGoHalfFilled = (row: number) => `Row ${row} needs a label and a value.`;
export const beforeYouGoTooLong = (row: number, part: BeforeYouGoPart) =>
  `Row ${row}'s ${part} must be ${MAX_LENGTH[part]} characters or fewer.`;
export const beforeYouGoNoLinks = (row: number, part: BeforeYouGoPart) =>
  `Row ${row}'s ${part} can't include links or web addresses.`;
export const beforeYouGoNoEmails = (row: number, part: BeforeYouGoPart) =>
  `Row ${row}'s ${part} can't include email addresses.`;
export const beforeYouGoHidden = (row: number, part: BeforeYouGoPart) =>
  `Row ${row}'s ${part} can't contain control, invisible or text-direction characters.`;
export const beforeYouGoStackedMarks = (row: number, part: BeforeYouGoPart) =>
  `Row ${row}'s ${part} can't stack accents or other marks on one character.`;
export const beforeYouGoIllFormed = (row: number, part: BeforeYouGoPart) =>
  `Row ${row}'s ${part} can't contain incomplete characters. Type it again.`;

// Checked on the raw text, before cleaning (and so before the blank check:
// a part made only of these is refused, not dropped). Every control character
// (C0 and C1, U+0085 included) but tab, CR and LF, which are whitespace here
// and collapse to a space; every invisible "format" character (\p{Cf}:
// zero-width spaces, bidi overrides, isolates and marks, soft hyphens, BOM,
// word joiner); every other default-ignorable one (Unicode's
// Default_Ignorable_Code_Point: the Hangul fillers U+115F, U+1160, U+3164 and
// U+FFA0, which are letters, the combining grapheme joiner U+034F, the Khmer
// inherent vowels, the Mongolian and other variation selectors, the
// unassigned U+2065, U+FFF0-U+FFF8 and U+E0000-U+E0FFF); U+2800 BRAILLE
// PATTERN BLANK (a symbol, so "visible", that renders as nothing); and the
// line/paragraph separators (U+2028, U+2029). Allowed: the zero-width
// (non-)joiners U+200C and U+200D emoji and several scripts need; VS16
// (U+FE0F, emoji presentation) right after an emoji (a red heart, U+2764
// U+FE0F; a keycap, 1 U+FE0F U+20E3); and the tag characters in an emoji tag sequence (EMOJI_TAG_SEQUENCE, taken
// out first). The database refuses the same (private.before_you_go_text_ok).
const DISALLOWED =
  /(?![\n\r\t])\p{Cc}|(?![\u200C\u200D])\p{Cf}|(?![\u200C\u200D\uFE0F])\p{Default_Ignorable_Code_Point}|(?<!\p{Emoji})\uFE0F|[\u2028\u2029\u2800]/u;
// A lone (unpaired) surrogate: text JSON can carry ("\ud800") but no database text can hold (jsonb refuses it).
// With the u flag a pair is one code point, so only an unpaired half matches. (Not isWellFormed: the editor
// runs this in browsers that predate it.)
const LONE_SURROGATE = /\p{Cs}/u;
// Emoji tag sequences (the flags of England, Scotland and Wales): the one legitimate use of tag characters.
const EMOJI_TAG_SEQUENCE = /\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,8}\u{E007F}/gu;
// What a tag sequence becomes for the DISALLOWED check: a space, so a VS16 right after one isn't taken as an emoji's.
const TAG_SEQUENCE_STAND_IN = " ";
// Something visible: a letter, number, punctuation mark or symbol (emoji are symbols).
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/**
 * One label or value as the API stores it: Unicode NFC, every run of
 * whitespace (line breaks and tabs included) collapsed to one space, trimmed.
 * Linear in the length of `text`. (cleanShortText: the same for any short
 * one-line text, lib/ticket-note.ts's line on the ticket included.)
 */
export function cleanBeforeYouGoText(text: string): string {
  return cleanShortText(text);
}

/** A short one-line text as the API stores it: NFC, whitespace runs collapsed to one space, trimmed. */
export function cleanShortText(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/** Blank once cleaned: nothing visible (only spaces, joiners or lone marks). */
function isBlank(cleaned: string): boolean {
  return !VISIBLE.test(cleaned);
}

/** Whether `text` is blank once cleaned (cleanShortText): nothing visible, only spaces, joiners or lone marks. */
export function isBlankShortText(text: string): boolean {
  return isBlank(cleanShortText(text));
}

/**
 * The rows as the API stores them: each label and value cleaned
 * (cleanBeforeYouGoText), rows with both blank dropped, in order; null when
 * none is left (no rows is stored as null). Doesn't check anything:
 * validateBeforeYouGo does.
 */
export function normaliseBeforeYouGo(items: readonly BeforeYouGoItem[] | null | undefined): BeforeYouGoItem[] | null {
  if (!items) return null;
  const kept = items
    .map((item) => ({ label: cleanBeforeYouGoText(item.label), value: cleanBeforeYouGoText(item.value) }))
    .filter((item) => !(isBlank(item.label) && isBlank(item.value)));
  return kept.length > 0 ? kept : null;
}

/** A row's errors, by part. */
export interface BeforeYouGoRowError {
  label?: string;
  value?: string;
}

/** What validateBeforeYouGo finds. */
export interface BeforeYouGoErrors {
  /** One entry per row given, at the same index: null for a row that's fine (a blank one included: it's dropped). */
  rows: (BeforeYouGoRowError | null)[];
  /** The list's own error: more than BEFORE_YOU_GO_MAX_ITEMS rows once blank ones are dropped. */
  list: string | null;
  /** The first error, the list's before any row's: what the API's fieldErrors.beforeYouGo says. */
  message: string;
}

/** Extra checks only the API runs (lib/server/event-input.ts passes its stacked-marks check). */
export interface BeforeYouGoCheckOptions {
  tooManyMarks?: (text: string) => boolean;
}

/** Extra checks only the API runs, for checkShortText (the same as BeforeYouGoCheckOptions). */
export type ShortTextCheckOptions = BeforeYouGoCheckOptions;

/**
 * What checkShortText finds wrong with a text, first problem only:
 * - `too_long`: more than `max` code points once cleaned (or a raw text
 *   longer than 4 × `max` UTF-16 units, refused before anything else runs);
 * - `ill_formed`: a lone surrogate;
 * - `hidden`: a control, invisible or text-direction character (DISALLOWED);
 * - `blank`: nothing visible once cleaned (the caller decides: a blank
 *   "Before you go" part is half a row, a blank line on the ticket a clear);
 * - `stacked_marks`: options.tooManyMarks said so (the API's check);
 * - `link`, `email`: a web or email address (lib/contact-detail.ts).
 */
export type ShortTextProblem = "too_long" | "ill_formed" | "hidden" | "blank" | "stacked_marks" | "link" | "email";

/**
 * Checks one short, one-line plain text as typed (a "Before you go" label
 * or value, the line on the ticket), in this order: the raw length cap,
 * ill-formed text, hidden characters (all on the raw text, so a text made
 * only of them is refused, not blank), blank, the length after cleaning
 * (code points after NFC, as the database's char_length counts the stored
 * text), stacked marks (API only), web addresses, email addresses. Null
 * when it's fine. The database holds the same (private.before_you_go_text_ok
 * with the same `max`).
 */
export function checkShortText(raw: string, max: number, options: ShortTextCheckOptions = {}): ShortTextProblem | null {
  // Before any cleaning or pattern runs on it.
  if (raw.length > max * RAW_FACTOR) return "too_long";
  // Ill-formed text: refused before anything else looks at it (and before the blank check).
  if (LONE_SURROGATE.test(raw)) return "ill_formed";
  // Refused even in a text that would otherwise be blank ("\u200B").
  if (DISALLOWED.test(raw.replace(EMOJI_TAG_SEQUENCE, TAG_SEQUENCE_STAND_IN))) return "hidden";
  const text = cleanShortText(raw);
  if (isBlank(text)) return "blank";
  // Code points after NFC, as char_length counts the stored text (NFC can lengthen it: U+0958 is two).
  if (Array.from(text).length > max) return "too_long";
  if (options.tooManyMarks?.(text)) return "stacked_marks";
  // lib/contact-detail.ts folds the text itself (NFKC: fullwidth letters and dots, ideographic full stops,
  // invisible characters) and undoes the usual disguises ("[.]", " dot ", "(at)"); only for checking.
  if (containsWebAddress(text)) return "link";
  if (containsEmailAddress(text)) return "email";
  return null;
}

/**
 * A longer text that may run over several lines (an event section's body,
 * lib/event-sections.ts) as the API stores it: NFC; line breaks as "\n";
 * within each line, every run of other whitespace one space, the line
 * trimmed; at most one empty line in a row; no empty line first or last.
 */
export function cleanLongText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

/**
 * checkShortText for a text that may run over several lines (cleanLongText):
 * the same checks and order (line breaks, tabs and carriage returns are
 * whitespace here, not refused), except that only email addresses are
 * refused, not web addresses (like an event's description). The database
 * checks each line with private.before_you_go_text_ok
 * (private.event_section_body_ok).
 */
export function checkLongText(raw: string, max: number, options: ShortTextCheckOptions = {}): ShortTextProblem | null {
  if (raw.length > max * RAW_FACTOR) return "too_long";
  if (LONE_SURROGATE.test(raw)) return "ill_formed";
  if (DISALLOWED.test(raw.replace(EMOJI_TAG_SEQUENCE, TAG_SEQUENCE_STAND_IN))) return "hidden";
  const text = cleanLongText(raw);
  if (isBlank(text)) return "blank";
  if (Array.from(text).length > max) return "too_long";
  if (options.tooManyMarks?.(text)) return "stacked_marks";
  if (containsEmailAddress(text)) return "email";
  return null;
}

/** A row's part's message for each problem but `blank` (a half-filled row has its own). */
const PART_MESSAGE: Record<Exclude<ShortTextProblem, "blank">, (row: number, part: BeforeYouGoPart) => string> = {
  too_long: (row, part) => beforeYouGoTooLong(row, part),
  ill_formed: (row, part) => beforeYouGoIllFormed(row, part),
  hidden: (row, part) => beforeYouGoHidden(row, part),
  stacked_marks: (row, part) => beforeYouGoStackedMarks(row, part),
  link: (row, part) => beforeYouGoNoLinks(row, part),
  email: (row, part) => beforeYouGoNoEmails(row, part),
};

/** One part as checked: whether it's blank, and its error. */
function checkPart(
  raw: string,
  row: number,
  part: BeforeYouGoPart,
  options: BeforeYouGoCheckOptions,
): { blank: boolean; error: string | null } {
  const problem = checkShortText(raw, MAX_LENGTH[part], options);
  if (problem === null) return { blank: false, error: null };
  if (problem === "blank") return { blank: true, error: null };
  return { blank: false, error: PART_MESSAGE[problem](row, part) };
}

/**
 * Checks the rows as typed: each label and value (1 to
 * BEFORE_YOU_GO_LABEL_MAX_LENGTH / BEFORE_YOU_GO_VALUE_MAX_LENGTH characters
 * once cleaned; no control, invisible or text-direction characters; no links,
 * web or email addresses), a row with only one of the two refused
 * (beforeYouGoHalfFilled), at most BEFORE_YOU_GO_MAX_ITEMS rows that aren't
 * blank. Null when the API will take them (no rows included: that clears
 * them). The API checks everything again (stacked marks too) and its field
 * error is always shown.
 */
export function validateBeforeYouGo(
  items: readonly BeforeYouGoItem[],
  options: BeforeYouGoCheckOptions = {},
): BeforeYouGoErrors | null {
  if (items.length > BEFORE_YOU_GO_MAX_RAW_ITEMS) {
    return { rows: items.map(() => null), list: BEFORE_YOU_GO_TOO_MANY, message: BEFORE_YOU_GO_TOO_MANY };
  }
  let filled = 0;
  let first: string | null = null;
  const rows = items.map((item, index): BeforeYouGoRowError | null => {
    const row = index + 1;
    const label = checkPart(item.label, row, "label", options);
    const value = checkPart(item.value, row, "value", options);
    if (label.blank && value.blank) return null;
    filled++;
    const errors: BeforeYouGoRowError = {};
    if (label.error) errors.label = label.error;
    if (value.error) errors.value = value.error;
    if (label.blank) errors.label = beforeYouGoHalfFilled(row);
    if (value.blank) errors.value = beforeYouGoHalfFilled(row);
    const rowFirst = errors.label ?? errors.value;
    if (!rowFirst) return null;
    first ??= rowFirst;
    return errors;
  });
  const list = filled > BEFORE_YOU_GO_MAX_ITEMS ? BEFORE_YOU_GO_TOO_MANY : null;
  const message = list ?? first;
  return message ? { rows, list, message } : null;
}
