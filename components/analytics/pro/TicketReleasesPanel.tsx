import { Panel } from "@/components/ui/Section";
import { formatCount } from "@/lib/analytics-format";
import type { AnalyticsEventSummary, TicketReleaseTiming } from "@/lib/api/types";
import { eventZone, formatAud, formatDayTime } from "@/lib/format";
import { formatSpan } from "@/lib/insights";
import { zoneShortLabel } from "@/lib/time-zones";
import DataTable from "../DataTable";
import NoData from "../NoData";

/** Why it opened then; nothing for one on sale since the event went live. */
const ON_SALE_BECAUSE: Partial<Record<TicketReleaseTiming["onSale"], string>> = {
  after_previous: "When the one before sold out",
  // By the host, or in an admin's edit.
  opened_by_host: "Opened early",
};

/** A line with a quieter one under it. */
function TwoLines({ first, second }: { first: string; second?: string }) {
  return (
    <span className="flex flex-col items-end whitespace-normal">
      {first}
      {second && <span className="text-xs text-muted">{second}</span>}
    </span>
  );
}

/** When each ticket went on sale, started selling and ran out, as far as it was recorded. */
export default function TicketReleasesPanel({
  releases,
  event,
  now,
}: {
  releases: TicketReleaseTiming[];
  event: AnalyticsEventSummary;
  /** When the report was made: dates in its year leave the year out. */
  now: string;
}) {
  const zone = eventZone(event.timeZone);
  const at = (iso: string) => formatDayTime(iso, new Date(now), zone);

  function onSale(release: TicketReleaseTiming) {
    if (release.onSale === "waiting") {
      // Closed again after it had been on sale: when it first was isn't known.
      const before = release.firstSaleAt !== null;
      return (
        <TwoLines
          first={before ? "Closed for now" : "Not open yet"}
          second={release.waitingFor ? `${before ? "Opens again" : "Opens"} when ${release.waitingFor} sells out` : undefined}
        />
      );
    }
    if (release.onSale === "not_published") return "Not published yet";
    if (release.onSale === "unknown" || !release.onSaleFrom) return "Not recorded";
    return <TwoLines first={at(release.onSaleFrom)} second={ON_SALE_BECAUSE[release.onSale]} />;
  }

  function soldOut(release: TicketReleaseTiming) {
    if (!release.everSoldOut) return "Not sold out";
    return <TwoLines first={release.soldOutAt ? at(release.soldOutAt) : "Time not recorded"} second={release.soldOut ? undefined : "More tickets became available later"} />;
  }

  function took({ onSaleFrom, soldOutAt, everSoldOut }: TicketReleaseTiming) {
    if (!everSoldOut) return <NoData />;
    if (!onSaleFrom || !soldOutAt || Date.parse(soldOutAt) < Date.parse(onSaleFrom)) return "Not known";
    return formatSpan(Date.parse(soldOutAt) - Date.parse(onSaleFrom));
  }

  return (
    <Panel headingLevel={3} title="Ticket releases" titleId="ticket-releases">
      {releases.length === 0 ? (
        <p className="text-sm text-muted">This event has no ticket types.</p>
      ) : (
        <>
          <p className="mb-4 max-w-2xl text-sm text-muted">
            How quickly each ticket sold, in {zoneShortLabel(zone, event.state)}. Where we didn&rsquo;t record a time, it says so.
          </p>
          <DataTable
            caption="When each ticket went on sale and sold out"
            columns={[
              { key: "ticket", label: "Ticket" },
              { key: "sold", label: "Sold", numeric: true },
              { key: "from", label: "On sale from", numeric: true },
              { key: "first", label: "First sale", numeric: true },
              { key: "out", label: "Sold out", numeric: true },
              { key: "took", label: "Time to sell out", numeric: true },
            ]}
            rows={releases.map((release) => ({
              key: release.ticketTypeId,
              header: (
                <span className="flex flex-col">
                  <span className="font-semibold break-words">{release.name}</span>
                  <span className="text-xs font-normal text-muted">{release.priceCents === 0 ? "Free" : formatAud(release.priceCents)}</span>
                </span>
              ),
              cells: [
                `${formatCount(release.ticketsSold)} of ${formatCount(release.quantityAvailable)}`,
                onSale(release),
                release.firstSaleAt ? at(release.firstSaleAt) : "No sales yet",
                soldOut(release),
                took(release),
              ],
            }))}
          />
        </>
      )}
    </Panel>
  );
}
