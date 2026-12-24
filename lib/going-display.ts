import type { ImageFocus, SheltuhEvent } from "@/lib/types";

/**
 * What fills a going row's squares when there are no faces to show (nobody going, a hidden count, or
 * fewer faces than squares), so the row never looks empty (owner, 21 Dec 2026). Three options are built
 * for the owner to pick from; switching is this one line:
 * - `brand`: cream, orange and black squares with the two-dot and Ü marks, and "Who’s going?";
 * - `photo`: the event's own photo, cropped across the squares in an orange duotone, and "Who’s going?"
 *   (no photo: the brand squares). Not "Be the first": the count is hidden under three, so people may
 *   already be going;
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

/**
 * The going row's squares (the app's Avatar stack: rounded squares, each over the last, edged in the
 * surface's colour). `card`: an event card's 24px, radius 6, each 8px over the last, as the app draws
 * them (plain squares there: no initials at that size). `row`: the event page's Who's going row, 32px
 * with the logo radius (8), so a photo stays readable and a linked face is a 32px target, each only 4px
 * over the last so two-letter initials aren't cut (as the panel's faces). Kept here, in a plain module,
 * so server components (GoingRow on an event card) can use them.
 */
export type GoingTileSize = "card" | "row";

export const GOING_TILE_BOX: Record<GoingTileSize, string> = {
  card: "size-6 rounded-md",
  row: "size-8 rounded-dot",
};

/** Each square after the first sits over the one before: the app's 8px on a card, 4px in the row (initials). */
export const GOING_TILE_OVERLAP: Record<GoingTileSize, string> = { card: "-ml-2", row: "-ml-1" };

/** A filler square's box: its size, the edge between squares, and the overlap after the first place. */
export function goingTileBox(size: GoingTileSize, place: number, ring: string): string {
  return `relative flex shrink-0 items-center justify-center overflow-hidden ${GOING_TILE_BOX[size]} ${ring} ${
    place > 0 ? GOING_TILE_OVERLAP[size] : ""
  }`;
}

/** Collapses a class list's runs of spaces (from the empty optional parts). */
export function tidyClasses(classes: string): string {
  return classes.replace(/\s+/g, " ").trim();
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
