import Link from "next/link";
import DataTable from "./DataTable";
import { ValueOrNoData } from "./NoData";
import { EventStatusPill, type EventReportRow } from "./shared";

const plain = (label: string) => <span className="font-normal whitespace-nowrap">{label}</span>;

/**
 * The analytics overview's events where all six numbers fit beside the name (docs/design/favourites-analytics.md
 * §5.18): a table, so there's nothing to open and a column reads straight down. The name goes to the event's own
 * report; an external event's ticket link clicks are under its date.
 */
export default function EventTable({ caption, rows }: { caption: string; rows: EventReportRow[] }) {
  const metrics = rows[0]?.stats.map((stat) => stat.label) ?? [];
  return (
    <DataTable
      caption={caption}
      phoneList={false}
      columns={[
        { key: "event", label: "Event", header: plain("Event") },
        { key: "status", label: "Status", header: plain("Status") },
        ...metrics.map((label) => ({ key: label, label, header: plain(label), numeric: true })),
      ]}
      rows={rows.map((row) => ({
        key: row.eventId,
        header: (
          <span className="flex flex-col">
            <Link
              href={row.href}
              // 44px to the touch: the row has the room, and no other control.
              className="relative inline-flex min-h-6 items-center self-start font-semibold before:absolute before:inset-x-0 before:-inset-y-2.5 before:content-[''] wrap-anywhere underline-offset-4 hover:underline"
            >
              {row.title}
            </Link>
            <span className="text-xs text-muted">{row.date}</span>
            {row.clicks !== null && <span className="text-xs text-muted">Ticket link clicks {row.clicks}</span>}
          </span>
        ),
        cells: [
          <EventStatusPill key="status" status={row.status} className="whitespace-nowrap" />,
          ...row.stats.map((stat) => <ValueOrNoData key={stat.label} value={stat.value} />),
        ],
      }))}
    />
  );
}
