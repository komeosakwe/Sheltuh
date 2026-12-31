import { plainText } from "@/lib/formatted-text";

/**
 * What an organiser's event needs before it's published or sent for review
 * (docs/architecture.md, "Listing requirements"): a one-line summary, access
 * details, an About (the description) of at least ABOUT_MIN_WORDS words, and
 * an age limit. Shared by the API (lib/server/listing-refusal.ts, the source
 * of truth, in the organiser's publish and submit handlers) and the editor
 * (components/dashboard/EventEditor.tsx), so the two can't disagree.
 *
 * Only an organiser's publish or submit of a draft or rejected event is
 * checked: admins are never stopped, a live event is never touched (its live
 * edits aren't a publish), and saving a draft never needs them. Before the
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

/** Runs of letters and digits (with the marks on them), joined by an apostrophe or hyphen: "don't", "all-ages", "18". */
const WORD_PATTERN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['\u2019\u2010\u2011-][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;

/**
 * How many words `text` has, as read (its bold, italic and underline markers
 * removed: lib/formatted-text.ts plainText). A word is a run of letters or
 * digits, apostrophes and hyphens inside it included; punctuation, emoji and
 * symbols on their own don't count. A web address counts as its parts.
 */
export function wordCount(text: string): number {
  return plainText(text).match(WORD_PATTERN)?.length ?? 0;
}

function given(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * What's still missing for an organiser to publish or submit, by field key
 * (`summary`, `accessDetails`, `description`, `ageRestriction`), each with
 * the message to show by that field; empty when nothing is. Whether the
 * values themselves are valid is the save's check (lib/listing-fields.ts),
 * not this one. `listingFields: false`: the database can't store the summary
 * and access details yet, so they aren't asked for. Pure.
 */
export function listingRequirementErrors(
  input: ListingRequirementInput,
  { listingFields = true }: { listingFields?: boolean } = {},
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (listingFields && !given(input.summary)) errors.summary = SUMMARY_REQUIRED;
  const words = wordCount(input.description);
  if (words < ABOUT_MIN_WORDS) errors.description = aboutTooShortMessage(words);
  if (listingFields && !given(input.accessDetails)) errors.accessDetails = ACCESS_DETAILS_REQUIRED;
  if (!given(input.ageRestriction)) errors.ageRestriction = AGE_LIMIT_REQUIRED;
  return errors;
}
