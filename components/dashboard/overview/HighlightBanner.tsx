import { useId } from "react";
import ShareButton from "@/components/ShareButton";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { highlightLine } from "@/lib/organiser-dashboard";

/**
 * The Overview's "Highlight banner" (Latte's FINAL 807:11407, and 807:11772 at 390): orange, radius 16, "Nice work!"
 * with the line under it and the black "Share event →" chip at the top right.
 *
 * - From 768px: 32px above and below, 40 on the left and 48 on the right; "Nice work!" in Heading/H2 (Bold 32) over
 *   the line in Body/M, 8px apart; the chip (Label/Tag, px 16 py 8, radius 8) level with the title's top.
 * - Phones: 24 all round; "Nice work!" (Mobile/H3, Bold 20) and the chip (Body/S Strong) in one row, the line (Body/S)
 *   16px under them.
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
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-4 rounded-card p-[24px] md:items-start md:gap-y-2 md:py-[32px] md:pr-[48px] md:pl-[40px]"
    >
      {/* The region is named with its event: "Nice work! Here & Now is selling". */}
      <h2 id={titleId} className="dash-h4 min-w-0 break-words md:dash-h2">
        Nice work! <span className="sr-only">{event.title} is selling</span>
      </h2>
      {event.slug ? (
        <ShareButton
          slug={event.slug}
          title={event.title}
          label="Share event"
          className="col-start-2 row-start-1 max-w-full justify-self-end"
          buttonClassName="dash-body-s md:dash-tag inline-flex max-w-full items-center gap-1 rounded-control bg-ink px-[16px] py-[8px] font-medium text-left whitespace-normal text-paper hover:bg-accent-strong min-h-11 lg-fine:min-h-10"
        />
      ) : null}
      <p className="dash-body-s col-span-2 min-w-0 break-words md:dash-body-m md:col-span-1">{highlightLine(event, now)}</p>
    </section>
  );
}
