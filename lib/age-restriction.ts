/**
 * An event's age restriction (docs/architecture.md, "Age restriction and
 * sections"): one of a short list, or none. Shared by the API
 * (lib/server/event-input.ts parseAgeRestriction), the editor, the event page
 * (lib/live/adapt.ts turns the code into the label the page shows) and the
 * native app, so it imports nothing. The database holds the same list
 * (events_age_restriction_check) and the same order
 * (private.age_restriction_rank).
 */

/** The codes, from the least to the most restrictive. */
export const AGE_RESTRICTIONS = ["all_ages", "15_plus", "16_plus", "18_plus"] as const;

export type AgeRestriction = (typeof AGE_RESTRICTIONS)[number];

/** What each code is shown as (lib/age-tag.ts ageTagLabel reads these too). */
export const AGE_RESTRICTION_LABELS: Readonly<Record<AgeRestriction, string>> = {
  all_ages: "All ages",
  "15_plus": "15+",
  "16_plus": "16+",
  "18_plus": "18+",
};

/** The 409's `code` when an edit would make the age restriction of an event with orders stricter. */
export const AGE_RESTRICTION_TIGHTENED_CODE = "age_restriction_tightened";

/** The message (and fieldErrors.ageRestriction) of that 409. */
export const AGE_RESTRICTION_TIGHTENED =
  "This event already has orders, so its age restriction can only be relaxed: people who bought tickets keep the entry they were offered.";

export function isAgeRestriction(value: unknown): value is AgeRestriction {
  return typeof value === "string" && (AGE_RESTRICTIONS as readonly string[]).includes(value);
}

/** The label for a code ("18+"), or undefined for none (or a value that isn't a code). */
export function ageRestrictionLabel(code: string | null | undefined): string | undefined {
  return isAgeRestriction(code) ? AGE_RESTRICTION_LABELS[code] : undefined;
}

/** The minimum age a code sets: 0 for none or all ages. private.age_restriction_rank is the same rule. */
export function ageRestrictionRank(code: string | null | undefined): number {
  switch (code) {
    case "15_plus":
      return 15;
    case "16_plus":
      return 16;
    case "18_plus":
      return 18;
    default:
      return 0;
  }
}

/**
 * Whether changing from `before` to `after` shuts someone out who could come
 * before: a higher minimum age. Clearing it, or "All ages", never does. Once an
 * event has orders that are paid or can still be paid, only a change that
 * doesn't tighten is accepted (409 AGE_RESTRICTION_TIGHTENED_CODE).
 */
export function ageRestrictionTightens(before: string | null | undefined, after: string | null | undefined): boolean {
  return ageRestrictionRank(after) > ageRestrictionRank(before);
}
