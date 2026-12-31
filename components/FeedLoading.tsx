import { RESULTS_GRID } from "@/components/EventResults";
import { EventCardPlaceholder } from "@/components/ui/EventCard";

/**
 * An event feed while it loads: a flat skeleton (the owner's pick, docs/design/motion.md, "Waiting"): the summary
 * line's and the grid's shapes in grey, nothing moving and no shimmer, so the results land where the shapes were.
 * Decorative: the host owns the polite "Loading events…" status.
 */
const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7];

export default function FeedLoading() {
  return (
    <>
      <div aria-hidden="true" data-feed-loading="" className="h-4 w-32 rounded-badge bg-surface" />
      <div aria-hidden="true" data-feed-loading-grid="" className={RESULTS_GRID}>
        {/* Two whole rows (two columns, four from 1024px): past the fold, so what follows the feed is already below
            it and doesn't jump when the results land. */}
        {SLOTS.map((slot) => (
          <div key={slot} className={slot >= 4 ? "hidden lg:block" : undefined}>
            <EventCardPlaceholder />
          </div>
        ))}
      </div>
    </>
  );
}
