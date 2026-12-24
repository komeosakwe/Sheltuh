import Link from "next/link";
import type { ReactNode } from "react";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { formatConversion, formatCount, formatDayLong } from "@/lib/analytics-format";
import type { ComparedEvent, EventComparison } from "@/lib/api/types";
import { eventZone, formatAudExact, formatDateShortYear } from "@/lib/format";
import DataTable from "../DataTable";
import { ValueOrNoData } from "../NoData";

const titleOf = ({ event }: ComparedEvent) => event.title || "Untitled event";
const dateOf = ({ event }: ComparedEvent) => formatDateShortYear(event.startsAt, eventZone(event.timeZone));

/** What the door's count can say, never a share of tickets nobody scanned. */
function doorCell({ door, checkedIn, totals }: ComparedEvent): string {
  if (totals.ticketsSold === 0) return "Nothing sold";
  switch (door) {
    case "not-yet":
      return "Not scanned yet";
    case "not-scanned":
      return "Not scanned";
    case "deleted":
      return "No record left";
    case "few":
    case "few-so-far":
      return `${formatCount(checkedIn)} (few scanned)`;
    case "counted":
      return `${formatCount(checkedIn)} of ${formatCount(totals.ticketsSold)}`;
  }
}

/**
 * The chosen events, one to a column, a figure to a row. On a phone each
 * figure lists the events under it (DataTable), so they're still read against
 * each other.
 */
export default function ComparisonTable({ comparison }: { comparison: EventComparison }) {
  const now = useMinuteNow();
  const { events, viewsTrackedSince } = comparison;
  const row = (key: string, header: string, cell: (event: ComparedEvent) => ReactNode) => ({
    key,
    header,
    cells: events.map((event) => <span key={event.event.eventId}>{cell(event)}</span>),
  });
  const running = now === null ? [] : events.filter((e) => Date.parse(e.event.endsAt) > now);
  const unreliable = events.filter((e) => e.totals.viewsUnreliable);
  /** The date tells apart two events with the same name; otherwise it has a row of its own. */
  const labelOf = (e: ComparedEvent) => (events.filter((other) => titleOf(other) === titleOf(e)).length > 1 ? `${titleOf(e)}, ${dateOf(e)}` : titleOf(e));
  const names = (some: ComparedEvent[]) => some.map((e) => `${titleOf(e)} (${dateOf(e)})`).join(", ");

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        caption="Your events side by side"
        columns={[
          { key: "figure", label: "Figure" },
          ...events.map((e) => ({
            key: e.event.eventId,
            label: labelOf(e),
            numeric: true,
            header: (
              <span className="ml-auto flex max-w-44 min-w-28 flex-col items-end tracking-normal normal-case">
                <Link
                  href={`/dashboard/events/${encodeURIComponent(e.event.eventId)}/analytics`}
                  className="text-sm font-semibold break-words text-foreground underline-offset-4 hover:underline"
                >
                  {titleOf(e)}
                </Link>
              </span>
            ),
          })),
        ]}
        rows={[
          row("date", "Date", dateOf),
          row("sold", "Tickets sold", (e) => formatCount(e.totals.ticketsSold)),
          row("capacity", "Tickets on offer", (e) => formatCount(e.capacity)),
          row("week", "Sold in the last 7 days before it", (e) =>
            e.ticketsInLastWeek === null ? "Not started yet" : formatCount(e.ticketsInLastWeek),
          ),
          row("orders", "Orders", (e) => formatCount(e.totals.orders)),
          row("gross", "Gross", (e) => formatAudExact(e.totals.grossCents)),
          row("fees", "Fees", (e) => formatAudExact(e.totals.feesCents)),
          row("net", "Net", (e) => formatAudExact(e.totals.netCents)),
          row("views", "Views", (e) => formatCount(e.totals.views)),
          row("conversion", "Conversion", (e) => <ValueOrNoData value={formatConversion(e.totals.conversionRate)} />),
          row("from", "On sale from", (e) =>
            e.onSaleFrom ? formatDateShortYear(e.onSaleFrom, eventZone(e.event.timeZone)) : "Never published",
          ),
          row("door", "Checked in", doorCell),
        ]}
      />
      <div className="flex max-w-2xl flex-col gap-1 text-xs text-muted">
        <p>Each event&rsquo;s whole life so far. Gross, fees and net are worked out as in its own report.</p>
        {running.length > 0 && <p>Still to finish, so the numbers can change: {names(running)}.</p>}
        {viewsTrackedSince && events.some((e) => e.totals.conversionRate === null) && (
          <p>
            Views were first counted on {formatDayLong(viewsTrackedSince)}. An event that was up before then, or had no views, shows no conversion.
          </p>
        )}
        {unreliable.length > 0 && <p>Some views may be missing for {names(unreliable)}.</p>}
      </div>
    </div>
  );
}
