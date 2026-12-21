import type { ImageFocus, SheltuhEvent } from "@/lib/types";

/**
 * What fills a going row's squares when there are no faces to show (nobody going, a hidden count, or
 * fewer faces than squares), so the row never looks empty (owner, 21 Dec 2026). Three options are built
 * for the owner to pick from; switching is this one line:
 * - `brand`: cream, orange and black squares with the two-dot and Ü marks, and "Who’s going?";
 * - `photo`: the event's own photo, cropped across the squares in an orange duotone, and "Be the first"
 *   (no photo: the brand squares);
 * - `host`: the host's logo (or initials) in the first square and two outlined squares, and "Who’s going?".
 */
export type GoingFiller = "brand" | "photo" | "host";

export const GOING_FILLER: GoingFiller = "brand";

/** A going row always draws this many squares (the app's Avatar stack): faces first, then the filler. */
export const GOING_TILES = 3;

/** The row's words with no count to show: never "0 going". */
export const GOING_EMPTY_LABEL = "Who’s going?";
/** With no count to show and the viewer among those going (as the app's rows say it). */
export const GOING_YOU_LABEL = "You’re going";
/** `photo`'s words, only when the viewer can see nobody going (see goingEmptyLabel). */
export const GOING_FIRST_LABEL = "Be the first";

/**
 * The words beside the squares with no count to show. `photo` says "Be the first" only when this viewer
 * is shown nobody at all; once a face is on the row it's "Who’s going?", like the others.
 */
export function goingEmptyLabel(filler: GoingFiller, someoneShown: boolean): string {
  return filler === "photo" && !someoneShown ? GOING_FIRST_LABEL : GOING_EMPTY_LABEL;
}

/** What the filler draws from: the event's own photo and host, nothing else (no invented faces). */
export interface GoingFillerSource {
  imageUrl?: string;
  imageFocus?: ImageFocus;
  organiserName: string;
  organiserLogoThumbUrl?: string;
}

export function goingFillerSource(
  event: Pick<SheltuhEvent, "imageUrl" | "imageFocus" | "organiserName" | "organiserLogoThumbUrl">,
): GoingFillerSource {
  return {
    imageUrl: event.imageUrl,
    imageFocus: event.imageFocus,
    organiserName: event.organiserName,
    organiserLogoThumbUrl: event.organiserLogoThumbUrl,
  };
}
