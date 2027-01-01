/**
 * The album grid's look (docs/design/event-chat.md §4.2, §9 proposal 4): "bleed", a contact sheet of radius-0 tiles
 * touching each other and, below 768, the screen's edges; or "inset", inside the page's margins with radius-8 tiles.
 */
export const ALBUM_GRID: "bleed" | "inset" = "bleed";

/**
 * A tile's button: square. Keyboard focus is the photos' two-tone ring (as photoMarkClass), drawn inside the tile so
 * its neighbours never cover it: the global 2px outline turned white and pulled 2px in, over a 4px black inset ring,
 * so it shows on any photo (never orange).
 */
export const TILE_CLASS =
  "group/tile relative block aspect-square w-full overflow-hidden bg-surface focus-visible:-outline-offset-2! focus-visible:outline-paper! focus-visible:ring-4 focus-visible:ring-ink focus-visible:ring-inset";
