import { space } from "~/theme/tokens";

/**
 * The album grid's look (docs/design/event-chat.md §4.2, §9 proposal 4): `bleed`, square tiles touching each other and
 * the screen's edges with no rounding (a contact sheet); `inset`, the same grid inside the 16 margins with radius-8 tiles.
 */
export const ALBUM_GRID: "bleed" | "inset" = "bleed";

/** The gap between tiles. */
export const TILE_GAP = space(0.5);

/** Columns for the window's width (§3.1): 3 on a phone, 4 from 600 wide, 5 from 900. */
export function albumColumns(width: number): number {
  if (width >= 900) return 5;
  if (width >= 600) return 4;
  return 3;
}

/** A tile's side: 127.33 at 390 (bleed), 104 at 320. */
export function tileSide(width: number, grid: "bleed" | "inset" = ALBUM_GRID): number {
  const columns = albumColumns(width);
  const room = grid === "inset" ? width - space(4) : width;
  return (room - (columns - 1) * TILE_GAP) / columns;
}
