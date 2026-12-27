"use client";

import Link from "next/link";
import { useId } from "react";
import { ChevronRightIcon } from "@/components/dashboard/ui/icons";
import { backLinkClass } from "@/components/ui/BackLink";
import MetricGrid from "./MetricGrid";
import { ValueOrNoData } from "./NoData";
import { EventStatusPill, type EventReportRow } from "./shared";

/** In the one-line row, a cell beside the name and date: both rows of the grid, centred. */
const WIDE_CELL = "@xl:row-span-2 @xl:row-start-1 @xl:self-center";

/** "Views 1,204": a regular-weight label and its bold value. */
function Figure({ label, value, className }: { label: string; value: string | null; className: string }) {
  return (
    <span className={`dash-body-s flex items-baseline gap-1.5 text-muted tabular-nums ${WIDE_CELL} @xl:justify-self-end ${className}`}>
      {label}{" "}
      <span className="font-bold text-foreground">
        <ValueOrNoData value={value} />
      </span>
    </span>
  );
}

/**
 * The analytics overview's events as rows that open (docs/design/favourites-analytics.md §5.18). Closed: the name with
 * its status, the date, and views and tickets sold; open: all six numbers, an external event's ticket link clicks, and
 * the way to the event's own report. The whole row is the button, and any number can be open at once.
 *
 * From 576px of its own width the closed row is one line in columns.
 */
export default function EventRows({
  label,
  rows,
  digits,
  open,
  onToggle,
}: {
  /** The list's name. */
  label: string;
  rows: EventReportRow[];
  /** The page's widest value (MetricGrid). */
  digits: number;
  /** The ids of the events that are open. */
  open: ReadonlySet<string>;
  onToggle: (eventId: string) => void;
}) {
  const id = useId();
  return (
    <ul aria-label={label}>
      {rows.map((row) => {
        const isOpen = open.has(row.eventId);
        const panelId = `${id}-${row.eventId}`;
        return (
          <li key={row.eventId} data-event-row="" className="border-t border-surface-border first:border-t-0">
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => onToggle(row.eventId)}
              className="group/row flex min-h-11 w-full items-center gap-3 py-2.5 text-left"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 @xl:grid @xl:grid-cols-[minmax(0,1fr)_7.75rem_6rem_6rem] @xl:gap-x-4">
                {/* Short names share one column, so the pills line up; a long one takes the room there is and wraps, and one that
                    would get under 12rem beside its pill has the pill under it. */}
                <span className="flex flex-wrap items-start gap-x-2 gap-y-1 @xl:contents">
                  <span className="dash-body-m max-w-max min-w-30 flex-[1_1_12rem] font-bold wrap-anywhere @xl:col-start-1 @xl:row-start-1 @xl:max-w-none @xl:self-end">
                    {row.title}
                  </span>{" "}
                  <span className={`-mb-0.5 @xl:col-start-2 @xl:mb-0 ${WIDE_CELL}`}>
                    <EventStatusPill status={row.status} />
                  </span>
                </span>{" "}
                <span className="dash-body-s text-muted @xl:col-start-1 @xl:row-start-2">{row.date}</span>{" "}
                {!isOpen && (
                  <span className="flex flex-wrap gap-x-6 @xl:contents">
                    <Figure label="Views" value={row.views} className="@xl:col-start-3" />{" "}
                    <Figure label="Tickets" value={row.ticketsSold} className="@xl:col-start-4" />
                  </span>
                )}
              </span>
              <ChevronRightIcon
                className={`-me-1 size-6 motion-safe:transition-transform motion-safe:duration-200 ${isOpen ? "-rotate-90" : ""}`.trim()}
              />
            </button>
            <div id={panelId} hidden={!isOpen}>
              {isOpen && (
                <>
                  <MetricGrid stats={row.stats} digits={digits} />
                  <div className="flex flex-wrap items-center justify-between gap-x-6 pb-2">
                    <Link href={row.href} className={backLinkClass}>
                      Event analytics <span className="sr-only">for {row.title}</span>
                    </Link>
                    {row.clicks !== null && (
                      <p className="dash-body-s text-muted tabular-nums">
                        Ticket link clicks <span className="ml-0.5 font-bold text-foreground">{row.clicks}</span>
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
