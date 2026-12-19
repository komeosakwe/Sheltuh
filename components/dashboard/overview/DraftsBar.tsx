import Link from "next/link";
import { eventCount } from "@/lib/organiser-dashboard";

/**
 * The Overview's "Drafts" bar (Latte's FINAL 807:11407 and 807:11772): black (an ink section), radius 16, 24 in
 * (24 at the sides and 16 above and below on a phone), "Drafts · 2 events" in Medium 16 white (14 on a phone) and
 * "Continue →" in Medium 14 orange (6.18:1 on black). "Continue →" is the link, to the Events tab's drafts, and its hit area covers
 * the bar. Not shown without drafts.
 */
export default function DraftsBar({ count, href }: { count: number; href: string }) {
  if (count <= 0) return null;
  return (
    <div data-surface="ink" data-drafts-bar="" className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card px-6 py-4 md:p-6">
      <p className="dash-body-s min-w-0 font-medium break-words md:dash-label">Drafts · {eventCount(count)}</p>
      <Link
        href={href}
        aria-label={`Continue your drafts (${eventCount(count)})`}
        className="dash-body-s inline-flex min-w-0 flex-wrap items-center gap-1 font-medium wrap-anywhere text-signal underline-offset-4 after:absolute after:inset-0 after:rounded-card after:content-[''] hover:underline"
      >
        Continue
        <span aria-hidden="true">→</span>
      </Link>
    </div>
  );
}
