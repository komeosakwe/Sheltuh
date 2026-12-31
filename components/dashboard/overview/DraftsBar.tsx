import Link from "next/link";
import { eventCount } from "@/lib/organiser-dashboard";

/**
 * The Overview's drafts bar: black (an ink section), radius 16, 48px tall and 16 in at the sides, "Drafts · 2 events" in
 * Medium 14 white and "Continue →" in orange (6.18:1 on black). The link, to the Events tab's drafts, is laid over the
 * whole bar, exactly its size (as OrgEventCard's). On Dark's black page a 1px border/subtle edge shows it. The
 * focus ring is white on ink, so it sits inside the bar (outside it would be white on the white panel). Not shown
 * without drafts.
 */
export default function DraftsBar({ count, href }: { count: number; href: string }) {
  if (count <= 0) return null;
  return (
    <div
      data-surface="ink"
      data-drafts-bar=""
      className="dash-body-s group/drafts relative flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card border border-ink px-4 py-2 font-medium dark:border-surface-border"
    >
      <p className="min-w-0 break-words">Drafts · {eventCount(count)}</p>
      <span aria-hidden="true" className="whitespace-nowrap text-signal underline-offset-4 group-has-[a:hover]/drafts:underline">
        Continue →
      </span>
      <Link href={href} aria-label={`Continue your drafts (${eventCount(count)})`} className="absolute inset-0 scroll-my-2 rounded-card focus-visible:-outline-offset-4!" />
    </div>
  );
}
