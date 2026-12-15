/**
 * When a host's own words may be set in Bootzy (docs/design/brand-supplement.md §1.2). Bootzy is for short display
 * lines: 7 words at most, no numbers or prices, and never under its size floor (28px below 1024px, 40px from 1024px).
 * A title that breaks any of these is set in Instrument Sans Bold instead, at the same size, line height and colour,
 * with -1.5% tracking (the `data-face="sans"` variant of `event-title`, `ticket-title` and `.qr-sign-title` in
 * app/globals.css). Fixed brand copy is checked by eye, not here.
 */

/** The most words a Bootzy line may have. */
export const DISPLAY_MAX_WORDS = 7;

/** Bootzy's size floor in px: below 1024px (`phone`) and from 1024px (`desktop`). */
export const DISPLAY_MIN_PX = { phone: 28, desktop: 40 } as const;

/** Which face a title is set in. */
export type TitleFace = "display" | "sans";

/** A title's rendered size in px, below 1024px and from 1024px. Leave one out where the title doesn't show there. */
export interface TitleSizePx {
  phone?: number;
  desktop?: number;
}

/** The event page's title (`event-title` in app/globals.css): 32px below 1024px, 40px from 1024px. */
export const EVENT_TITLE_PX: TitleSizePx = { phone: 32, desktop: 40 };

/**
 * Numbers of any kind (digits in any script, fractions like ½, numerals like Ⅻ) and currency signs ($, €, £, …):
 * Bootzy never sets numbers, prices or dates.
 */
const NUMBERISH = /[\p{N}\p{Sc}]/u;
/** A word has at least one letter or digit ("&" or "–" on its own isn't one). */
const WORDISH = /[\p{L}\p{N}]/u;

/** The number of words in `text`: runs between spaces that hold a letter or a digit. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter((part) => WORDISH.test(part)).length;
}

/**
 * "display" when `title` may be set in Bootzy at `size` (7 words or fewer, no numbers or currency signs, and at or
 * above the floor at each width given), otherwise "sans". An empty title is "display": there's nothing to break the rules.
 */
export function titleFace(title: string, size: TitleSizePx = {}): TitleFace {
  if (countWords(title) > DISPLAY_MAX_WORDS) return "sans";
  if (NUMBERISH.test(title)) return "sans";
  if (size.phone !== undefined && size.phone < DISPLAY_MIN_PX.phone) return "sans";
  if (size.desktop !== undefined && size.desktop < DISPLAY_MIN_PX.desktop) return "sans";
  return "display";
}
