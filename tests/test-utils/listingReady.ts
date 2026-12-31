import { fireEvent, screen } from "@testing-library/react";
import type { EventRecord } from "@/lib/api/types";

/**
 * About as an organiser's publish needs it (lib/listing-requirements.ts: at least 50 words), for editor tests that
 * publish. 102 words, well past it.
 */
export const ABOUT_ENOUGH_WORDS = [
  "Stalls and music.",
  "A night market with forty local makers, street food from six kitchens and live sets from three Melbourne bands.",
  "Gates open at six, the first band is on at seven, and the stalls stay open until the last set finishes at eleven.",
  "Bring a bag for your shopping and cash for the smaller stalls, though most of them take cards.",
  "It is all ages until nine, with a quiet corner for families near the gate and plenty of seats under cover.",
  "Come early for the best food and the shortest queues.",
  "The market runs every Friday night through summer.",
].join(" ");

/**
 * What an organiser's publish or submit needs besides the event itself (lib/listing-requirements.ts): spread into a
 * test's EventRecord so its publish isn't refused for them.
 */
export const LISTING_READY = {
  summary: "Forty makers, six kitchens and three bands.",
  accessDetails: "Step-free entry. Accessible toilet by the gate.",
  ageRestriction: "all_ages",
  description: ABOUT_ENOUGH_WORDS,
} as const satisfies Partial<EventRecord>;

/**
 * Fills in, through the steps' fields, what an organiser's publish needs: the summary, About (ABOUT_ENOUGH_WORDS unless
 * `description` is given), the age limit and the access details. Labels work whichever step shows.
 */
export function fillListingFields({ description = ABOUT_ENOUGH_WORDS }: { description?: string } = {}): void {
  fireEvent.change(screen.getByLabelText("Summary"), { target: { value: LISTING_READY.summary } });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: description } });
  fireEvent.change(screen.getByLabelText("Age limit"), { target: { value: LISTING_READY.ageRestriction } });
  fireEvent.change(screen.getByLabelText("Access details"), { target: { value: LISTING_READY.accessDetails } });
}
