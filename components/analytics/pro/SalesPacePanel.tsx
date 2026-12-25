import Link from "next/link";
import { Panel } from "@/components/ui/Section";
import { formatCount } from "@/lib/analytics-format";
import type { PaceEvent, SalesPace } from "@/lib/api/types";
import { formatDateShortYear } from "@/lib/format";
import { daysBeforeLabel, describePace, earlierSoldBy, paceCheckpoints, paceStart, soldBySinceFirst } from "@/lib/insights";
import DataTable from "../DataTable";
import NumbersTable from "../NumbersTable";
import PaceChart from "./PaceChart";

/** What this event had sold by that day; what hasn't happened yet is said, not left blank. */
function ownTotal(pace: SalesPace, day: number): string {
  if (pace.daysBefore !== null && day < pace.daysBefore) return "Still to come";
  const total = soldBySinceFirst(pace.points, day);
  if (total !== null) return formatCount(total);
  return pace.daysBefore === null && pace.ticketsSold === 0 ? "0" : "No sales yet";
}

/** What an earlier event had sold that many days before. Never 0 before its first sale: it may not have been on sale. */
function earlierTotal(event: PaceEvent, day: number, today: number | null): string {
  const total = earlierSoldBy(event, day, today);
  if (total !== null) return formatCount(total);
  return event.atThisPoint === null && today !== null && day >= today ? "Not on sale yet" : "No sales yet";
}

/** This event's sales beside the host's earlier ones, at the same distance from the day. */
export default function SalesPacePanel({ pace }: { pace: SalesPace }) {
  const { headline, verdict, detail } = describePace(pace);
  const earlier = pace.earlierEvents;
  const started = pace.daysBefore === null;
  const nothing = pace.ticketsSold === 0 && earlier.length === 0;

  return (
    <Panel headingLevel={3} title="Sales pace" titleId="sales-pace">
      <div className="flex flex-col gap-6">
        <div className="flex max-w-2xl flex-col gap-1">
          <p className="text-base font-semibold">{headline}</p>
          <p className="text-sm">
            {verdict && <span className="font-semibold">{verdict}. </span>}
            {detail}
          </p>
        </div>
        {!nothing && <PaceChart pace={pace} />}
        {earlier.length > 0 && (
          <DataTable
            caption="This event beside your earlier ones"
            columns={
              started
                ? [
                    { key: "event", label: "Event" },
                    { key: "sold", label: "Tickets sold", numeric: true },
                    { key: "capacity", label: "Tickets on offer", numeric: true },
                  ]
                : [
                    { key: "event", label: "Event" },
                    { key: "now", label: "Sold by this point", numeric: true },
                    { key: "sold", label: "Sold in the end", numeric: true },
                    { key: "capacity", label: "Tickets on offer", numeric: true },
                  ]
            }
            rows={[
              {
                key: "this",
                header: <span className="font-semibold">This event</span>,
                cells: [
                  formatCount(pace.ticketsSold),
                  ...(started ? [] : [<span key="end">Not over yet</span>]),
                  formatCount(pace.capacity),
                ],
              },
              ...earlier.map((event) => ({
                key: event.eventId,
                header: (
                  <span className="flex flex-col">
                    <Link
                      href={`/dashboard/events/${encodeURIComponent(event.eventId)}/analytics`}
                      className="inline-flex min-h-6 items-center font-semibold break-words underline-offset-4 hover:underline"
                    >
                      {event.title || "Untitled event"}
                    </Link>
                    <span className="text-xs font-normal text-muted">{formatDateShortYear(event.startsAt, event.timeZone)}</span>
                  </span>
                ),
                cells: [
                  ...(started ? [] : [event.atThisPoint === null ? "Not on sale yet" : formatCount(event.atThisPoint)]),
                  formatCount(event.ticketsSold),
                  formatCount(event.capacity),
                ],
              })),
            ]}
          />
        )}
        {!nothing && (
          <NumbersTable
            label="Show the chart as a table"
            caption="Tickets sold by days before the event"
            columns={[
              { key: "day", label: "When" },
              { key: "this", label: "This event", numeric: true },
              ...earlier.map((event) => ({
                key: event.eventId,
                label: `${event.title || "Untitled event"}, ${formatDateShortYear(event.startsAt, event.timeZone)}`,
                numeric: true,
              })),
            ]}
            rows={paceCheckpoints(paceStart(pace), pace.daysBefore).map((day) => ({
              key: String(day),
              header: day === pace.daysBefore ? `${daysBeforeLabel(day)} (today, so far)` : daysBeforeLabel(day),
              cells: [
                ownTotal(pace, day),
                ...earlier.map((event) => earlierTotal(event, day, pace.daysBefore)),
              ],
            }))}
          />
        )}
      </div>
    </Panel>
  );
}
