import { isBlankShortText } from "@/lib/before-you-go";
import { plainText } from "@/lib/formatted-text";

/**
 * What an organiser's event needs before it's published or sent for review
 * (docs/architecture/event-listing-fields.md, "Listing requirements"): a one-line summary, access
 * details, an About (the description) of at least ABOUT_MIN_WORDS words, and
 * an age limit. Shared by the API (lib/server/listing-refusal.ts, the source
 * of truth, in the organiser's publish and submit handlers) and the editor
 * (components/dashboard/EventEditor.tsx), so the two can't disagree.
 *
 * Only an organiser's publish or submit of a draft or rejected event is
 * checked: admins are never stopped, a live event is never touched (its live
 * edits aren't a publish), saving a draft never needs them, and an event that
 * has been published before (publishedBefore) goes back up without them. Before the
 * listing fields' migration (20270105000000_event_listing_fields.sql) the
 * summary and access details can't be saved, so they aren't asked for then
 * (`listingFields: false`).
 *
 * Browser-safe and light: the publish route's module imports it
 * (tests/server/event-publish.test.ts checks its import graph).
 */

/** The fewest words in About (the description), as wordCount counts them. */
export const ABOUT_MIN_WORDS = 50;

/**
 * The narrowest event photo (poster) an organiser can choose in the editor, in pixels, as the browser shows it (EXIF
 * orientation applied). Checked before upload (lib/image.ts prepareEventImage); the API doesn't refuse narrower
 * photos (an admin's, the app's, or one saved before this), and photos already saved are never touched.
 */
export const MIN_POSTER_WIDTH = 720;

/** Said when an organiser picks an event photo narrower than MIN_POSTER_WIDTH. */
export const POSTER_TOO_NARROW = `This photo is too small. Choose one at least ${MIN_POSTER_WIDTH} pixels wide.`;

/** The API's 400 `code` when a publish or submit is refused for these (lib/api/types.ts ListingIncompleteCode). */
export const LISTING_INCOMPLETE_CODE = "listing_incomplete";

/** The API's message for that 400 (each field's own reason is in fieldErrors). */
export const LISTING_INCOMPLETE = "Add the missing details before you publish.";

export const SUMMARY_REQUIRED = "Add a one-line summary.";
export const ACCESS_DETAILS_REQUIRED = "Add the access details.";
export const AGE_LIMIT_REQUIRED = "Choose an age limit.";

/** What About says while it's too short: the words needed, and how many it has. */
export function aboutTooShortMessage(words: number): string {
  return `Write at least ${ABOUT_MIN_WORDS} words about the event (you have ${words}).`;
}

/** The fields checked, as the event (or the editor's form) holds them; absent, null or blank: not given. */
export interface ListingRequirementInput {
  summary?: string | null;
  accessDetails?: string | null;
  description: string;
  ageRestriction?: string | null;
}

/**
 * Whether the event has been published before: an approval in its log (`EventRecord.ticketingLocked`, which the API
 * sends with every organiser's and admin's record; lib/server/records.ts EVER_APPROVED_COLUMN). Such an event (taken
 * down by an admin, its organiser's suspension or the organiser themselves) goes back up without these requirements:
 * it was listed before them, and one with orders and no age limit couldn't choose a stricter one
 * (`age_restriction_tightened`). Absent (an older record or fixture): not published before.
 */
export function publishedBefore(event: { ticketingLocked?: boolean } | null | undefined): boolean {
  return event?.ticketingLocked === true;
}

/**
 * The fallback's words, where Intl.Segmenter isn't available: runs of letters and digits (with the marks on them),
 * joined by an apostrophe or hyphen ("don't", "all-ages", "18").
 */
const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['\u2019\u2010\u2011-][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;

/** A hyphen between two words without spaces: "all-ages" is one word, as the fallback counts it. */
const JOINING_HYPHENS = new Set(["-", "\u2010", "\u2011"]);

/** The browser's (or Node's) word breaker, made once; null where there's none. */
let segmenter: Intl.Segmenter | null | undefined;
function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
  }
  return segmenter;
}

/**
 * How many words `text` has, as read (its bold, italic and underline markers
 * removed: lib/formatted-text.ts plainText). Words are what Intl.Segmenter's
 * word breaker calls word-like, so text without spaces between its words
 * (Japanese, Chinese, Thai) is counted by its words, not as one; words joined
 * by a hyphen alone ("all-ages") count once, and an apostrophe inside one
 * ("don't") never splits it. Punctuation, emoji and symbols on their own
 * don't count. Without Intl.Segmenter: runs of letters or digits, apostrophes
 * and hyphens inside them included (WORD_PATTERN), which counts a web address
 * or "3.5" by its parts where the word breaker takes it as one. The browser's
 * and the server's word breakers (their ICU versions) can differ on a rare
 * word; the API's count is the one that decides.
 */
export function wordCount(text: string): number {
  const plain = plainText(text);
  const words = wordSegmenter();
  if (!words) return plain.match(WORD_PATTERN)?.length ?? 0;
  let count = 0;
  // What came just before: a word, a joining hyphen right after one, or anything else.
  let previous: "word" | "hyphen" | "other" = "other";
  for (const { segment, isWordLike } of words.segment(plain)) {
    if (isWordLike) {
      if (previous !== "hyphen") count++;
      previous = "word";
    } else {
      previous = previous === "word" && JOINING_HYPHENS.has(segment) ? "hyphen" : "other";
    }
  }
  return count;
}

/** Given: text with something visible in it, as the API normalises it (invisible characters alone are blank). */
function given(value: string | null | undefined): boolean {
  return typeof value === "string" && !isBlankShortText(value);
}

/**
 * What's still missing for an organiser to publish or submit, by field key
 * (`summary`, `accessDetails`, `description`, `ageRestriction`), each with
 * the message to show by that field; empty when nothing is. Whether the
 * values themselves are valid is the save's check (lib/listing-fields.ts),
 * not this one. `listingFields: false`: the database can't store the summary
 * and access details yet, so they aren't asked for. `publishedBefore: true`
 * (the function of that name): nothing is asked for. Pure.
 */
export function listingRequirementErrors(
  input: ListingRequirementInput,
  { listingFields = true, publishedBefore = false }: { listingFields?: boolean; publishedBefore?: boolean } = {},
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (publishedBefore) return errors;
  if (listingFields && !given(input.summary)) errors.summary = SUMMARY_REQUIRED;
  const words = wordCount(input.description);
  if (words < ABOUT_MIN_WORDS) errors.description = aboutTooShortMessage(words);
  if (listingFields && !given(input.accessDetails)) errors.accessDetails = ACCESS_DETAILS_REQUIRED;
  if (!given(input.ageRestriction)) errors.ageRestriction = AGE_LIMIT_REQUIRED;
  return errors;
}
