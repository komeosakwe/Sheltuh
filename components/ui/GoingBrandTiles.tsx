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

/** Where the squares start in BRAND_TILES right after the viewer's own orange "you" square: black, then cream. */
const AFTER_YOU_START = 2;

/**
 * The default filler (GOING_FILLER `brand`): static squares with no state, so they render on the server
 * and a card's going row needs no client JavaScript. Also the photo filler's fallback (no photo, or it failed).
 * Right after the viewer's orange "you" square (`afterYou`), they start on a square that isn't orange, so the
 * viewer's own stays the one that stands out.
 */
export default function GoingBrandTiles({
  from,
  count,
  size,
  ring,
  afterYou = false,
}: {
  /** The first square's place in the row (the faces before it). */
  from: number;
  count: number;
  size: GoingTileSize;
  ring: string;
  /** The square before the first is the viewer's own orange "you". */
  afterYou?: boolean;
}) {
  const start = afterYou ? AFTER_YOU_START : 0;
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const place = from + i;
        // A card's square under the next one shows only its left 16px: its mark is centred there.
        const covered = size === "card" && i < count - 1 ? "pr-2" : "";
        const tile = BRAND_TILES[(start + i) % BRAND_TILES.length];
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
