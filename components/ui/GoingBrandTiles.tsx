import DotsMark from "@/components/brand/DotsMark";
import UMark from "@/components/brand/UMark";
import { goingTileBox, tidyClasses, type GoingTileSize } from "@/lib/going-display";

/**
 * The brand squares, in turn: cream with the orange dots (a black edge, so it shows on white and on the
 * row's cream), orange with a black Ü, black (white in Dark) with the dots.
 */
const BRAND_TILES = [
  { fill: "bg-brand-cream text-signal border border-foreground", mark: "dots" },
  { fill: "bg-signal text-ink", mark: "u" },
  { fill: "bg-foreground text-background", mark: "dots" },
] as const;

/**
 * The default filler (GOING_FILLER `brand`): static squares with no state, so they render on the server
 * and a card's going row needs no client JavaScript. Also the photo filler's fallback (no photo, or it failed).
 */
export default function GoingBrandTiles({
  from,
  count,
  size,
  ring,
}: {
  /** The first square's place in the row (the faces before it). */
  from: number;
  count: number;
  size: GoingTileSize;
  ring: string;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const place = from + i;
        // A card's square under the next one shows only its left 16px: its mark is centred there.
        const covered = size === "card" && i < count - 1 ? "pr-2" : "";
        const tile = BRAND_TILES[i % BRAND_TILES.length];
        return (
          <span
            key={place}
            aria-hidden="true"
            data-going-filler="brand"
            className={tidyClasses(`${goingTileBox(size, place, ring)} ${covered} ${tile.fill}`)}
          >
            {tile.mark === "u" ? (
              <UMark className={size === "card" ? "h-4 w-auto" : "h-5 w-auto"} />
            ) : (
              <DotsMark size={size === "card" ? "xs" : "sm"} />
            )}
          </span>
        );
      })}
    </>
  );
}
