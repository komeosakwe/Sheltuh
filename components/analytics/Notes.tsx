import { Panel } from "@/components/ui/Section";
import { formatCount, formatDay, formatDayLong } from "@/lib/analytics-format";
import { formatAudExact } from "@/lib/format";
import type { EventAnalytics } from "@/lib/api/types";

/** The words of "How we count": an event's report shows them, the overview's section opens to them. */
export function HowWeCountText() {
  return (
    <p className="max-w-2xl text-sm leading-relaxed">
      We add up page views and sales once per event per day, as totals. We don&rsquo;t use cookies, store IP
      addresses or give visitors an ID, so we can&rsquo;t show unique visitors. A view counts under where the
      visit to Sheltüh began. Today&rsquo;s numbers are still adding up.
    </p>
  );
}

/** "How we count" (§5.16): also the explainer whenever there's no data. */
export function AnalyticsPrivacyNote() {
  return (
    <Panel title="How we count" titleId="how-we-count">
      <HowWeCountText />
    </Panel>
  );
}

/** Under the money whenever an order in the period was partly refunded: the figures allow for it, Payouts' don't. */
export function PartialRefundsNote({ refunds }: { refunds: EventAnalytics["partialRefunds"] }) {
  if (!refunds || refunds.orders === 0) return null;
  return (
    <p className="mb-2 max-w-2xl text-sm text-foreground">
      Includes {formatCount(refunds.orders)} partly refunded {refunds.orders === 1 ? "order" : "orders"} (
      {formatAudExact(refunds.refundedCents)} returned to buyers). We share refunds between gross and fees, so net is an
      estimate. Partial refunds aren&rsquo;t taken off on Payouts or in its yearly statement.
    </p>
  );
}

/** "—" footnotes for views (§5.19): when counting began, and days where some views may be missing. */
export function ViewsFootnote({
  coverage,
  viewsTrackedSince,
  unreliable,
  unreliableRange = false,
}: {
  coverage: "all" | "partial" | "none";
  viewsTrackedSince: string | null;
  /** Days (YYYY-MM-DD) flagged as possibly missing views (an optional API flag). */
  unreliable: string[];
  /** The whole range is flagged (no per-day detail). */
  unreliableRange?: boolean;
}) {
  const notes: string[] = [];
  if (coverage === "none") notes.push("Page views weren't being counted yet in this period, so views and conversion show no data.");
  if (coverage === "partial" && viewsTrackedSince) {
    notes.push(`Views were first counted on ${formatDayLong(viewsTrackedSince)}, so views only cover the days since and conversion shows no data.`);
  }
  if (unreliable.length > 0) notes.push(`Some views may be missing on these days: ${unreliable.map(formatDay).join(", ")}.`);
  else if (unreliableRange) notes.push("Some views may be missing in this period.");
  if (notes.length === 0) return null;
  return (
    <>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </>
  );
}
