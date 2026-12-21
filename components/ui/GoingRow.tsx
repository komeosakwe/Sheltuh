import GoingFillerTiles, { GOING_TILE_BOX, GOING_TILE_OVERLAP } from "@/components/ui/GoingTiles";
import type { CardGoing } from "@/lib/event-card";
import { GOING_FILLER, GOING_TILES, goingEmptyLabel, type GoingFiller, type GoingFillerSource } from "@/lib/going-display";

/** One face in a card's going row: a member's photo where there is one, else a colour square. */
export interface GoingFace {
  name: string;
  photoUrl?: string;
}

/** The faces' fills, in turn: black, orange (the brand's dot), grey. */
const FACE_FILLS = ["bg-foreground", "bg-signal", "bg-muted"] as const;

/**
 * An event card's going line, one row always (the app's Feed post going row, owner 21 Dec 2026): three
 * small rounded squares (the app's Avatar stack: 24px, radius 6, each 8px over the last) and the words.
 * With a count (cardGoing: never under three), the faces the payload has (a member's photo, else a colour
 * square; no initials at this size), filled out to three, and "N going". With none (fewer than three,
 * Who's going off, or no count in a live list), the filler squares (GOING_FILLER) and "Who’s going?": never
 * "0 going". The squares are decorative; the count is read, and the row with no count is hidden from
 * screen readers (there's nothing to say). The demo's counts aren't labelled here: the page's demo banner
 * already says it's sample data.
 */
export default function GoingRow({
  going,
  faces,
  source,
  filler = GOING_FILLER,
  className = "",
}: {
  going: CardGoing | null;
  faces: readonly GoingFace[];
  /** The event's own photo and host, for the filler squares. */
  source: GoingFillerSource;
  filler?: GoingFiller;
  className?: string;
}) {
  const shown = going ? faces.slice(0, GOING_TILES) : [];
  const ring = "ring-2 ring-background";
  return (
    <p
      data-card-going={going ? "" : undefined}
      data-card-going-empty={going ? undefined : ""}
      aria-hidden={going ? undefined : "true"}
      className={`flex min-w-0 items-center gap-2 text-sm leading-5 font-semibold ${className}`.trim()}
    >
      <span aria-hidden="true" data-card-faces="" className="flex shrink-0">
        {shown.map((face, i) => (
          <span
            key={`${face.name}-${i}`}
            data-card-face=""
            className={`flex shrink-0 overflow-hidden ${GOING_TILE_BOX.card} ${ring} ${i > 0 ? GOING_TILE_OVERLAP.card : ""} ${
              face.photoUrl ? "bg-surface" : FACE_FILLS[i % FACE_FILLS.length]
            }`.replace(/\s+/g, " ").trim()}
          >
            {face.photoUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- a 24px decorative face from the payload's own URL
              <img src={face.photoUrl} alt="" className="size-full object-cover" />
            )}
          </span>
        ))}
        <GoingFillerTiles filler={filler} source={source} from={shown.length} size="card" ring={ring} />
      </span>
      {going ? (
        <span className="min-w-0 truncate tabular-nums">{going.count} going</span>
      ) : (
        <span className="min-w-0 truncate font-medium text-muted">{goingEmptyLabel(filler, false)}</span>
      )}
    </p>
  );
}
