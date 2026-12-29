import { useId } from "react";
import ShareButton from "@/components/ShareButton";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { highlightLine } from "@/lib/organiser-dashboard";

/**
 * The Overview's "Highlight banner" (Latte's FINAL 807:11407, and 807:11772 at 390): orange, radius 16, "Nice work!"
 * with the line under it and the black "Share event →" chip at the top right.
 *
 * - From 768px: 20px above and below and 24 at the sides; "Nice work!" in Heading/H3 (Bold 24) over
 *   the line in Body/M, 4px apart; the chip (Label/Tag, px 16 py 8, radius 8) beside the title.
 * - Phones: 16 all round; "Nice work!" (Mobile/H3, Bold 20) and the chip (Body/S Strong) in one row, the line (Body/S)
 *   8px under them. With large text the chip drops under the title.
 *
 * An orange section (data-surface="signal"), so everything in it is black on orange (6.18:1). Shown only for the API's
 * `highlight` (the soonest live event that has sold at least one ticket and has some left); without one there's no
 * banner. The padding is in px, so it doesn't double with larger text; the words break rather than run out.
 */
export default function HighlightBanner({ event, now }: { event: OrganiserEventSummary; now: Date }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-surface="signal"
      data-highlight-banner={event.eventId}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card p-[16px] md:gap-y-1 md:px-[24px] md:py-[20px]"
    >
      {/* The region is named with its event: "Nice work! Here & Now is selling". */}
      <h2 id={titleId} className="dash-h4 min-w-0 flex-[1_1_7rem] break-words md:dash-h3">
        Nice work! <span className="sr-only">{event.title} is selling</span>
      </h2>
      {/* -me-2: the button's own gap to its (hidden) status, so the chip ends level with the line. */}
      {event.slug ? (
        <ShareButton
          slug={event.slug}
          eventId={event.eventId}
          title={event.title}
          label="Share event"
          className="-me-2 max-w-full"
          buttonClassName="dash-body-s md:dash-tag inline-flex max-w-full items-center gap-1 rounded-control bg-ink px-[16px] py-[8px] font-medium text-left whitespace-normal text-paper hover:bg-accent-strong min-h-11 lg-fine:min-h-10"
        />
      ) : null}
      <p className="dash-body-s min-w-0 basis-full break-words md:dash-body-m">{highlightLine(event, now)}</p>
    </section>
  );
}
