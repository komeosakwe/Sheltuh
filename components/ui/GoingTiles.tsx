import GoingBrandTiles from "@/components/ui/GoingBrandTiles";
import GoingImageTiles from "@/components/ui/GoingImageTiles";
import { GOING_TILES, type GoingFiller, type GoingFillerSource, type GoingTileSize } from "@/lib/going-display";

/**
 * The squares that fill a going row out to GOING_TILES when there aren't enough faces (docs: lib/going-display.ts).
 * Decorative (aria-hidden): the row's words carry the meaning. `from` is the first filler square's place in the
 * row (the faces before it), so the overlap, the photo's crop and the host's logo follow on from them.
 *
 * Not a client component, so a server-rendered card can use it: the brand squares (the default, and the
 * photo filler with no photo) are static; only the photo and host fillers, which fall back when their image
 * fails, go to the client (GoingImageTiles).
 */
export default function GoingFillerTiles({
  filler,
  source,
  from,
  size,
  ring,
  afterYou = false,
}: {
  filler: GoingFiller;
  source: GoingFillerSource;
  /** How many faces come before the filler on the row (0: the filler is the whole row). */
  from: number;
  size: GoingTileSize;
  /** The edge between squares: a ring in the surface's own colour. */
  ring: string;
  /** The face before the filler is the viewer's own orange "you" square (the brand squares start on another colour). */
  afterYou?: boolean;
}) {
  const count = Math.max(0, GOING_TILES - from);
  if (count === 0) return null;
  if (filler === "brand" || (filler === "photo" && !source.imageUrl)) {
    return <GoingBrandTiles from={from} count={count} size={size} ring={ring} afterYou={afterYou} />;
  }
  return <GoingImageTiles filler={filler} source={source} from={from} count={count} size={size} ring={ring} afterYou={afterYou} />;
}
