"use client";

import { useState } from "react";
import { niceMax } from "@/lib/analytics-chart";
import { formatCount } from "@/lib/analytics-format";
import type { PacePoint, SalesPace } from "@/lib/api/types";
import { daysBeforeLabel, earlierSoldBy, paceStart, soldBy, soldBySinceFirst } from "@/lib/insights";
import ChartPlot, { ChartReadout, HEIGHT, SLOT } from "../ChartPlot";

/**
 * A running total as steps, from the first sale (or the chart's first day, if
 * it had sold by then) to `until` days before: flat where nothing sold. Not
 * drawn before the first sale, when it may not have been on sale at all. Null
 * with nothing to draw.
 */
function paceLine(points: readonly PacePoint[], start: number, until: number, max: number): string | null {
  const first = points[0]?.daysBefore;
  if (first === undefined) return null;
  const x = (day: number) => (start - day) * SLOT + SLOT / 2;
  const y = (total: number) => HEIGHT - (total / max) * HEIGHT;
  const from = Math.min(first, start);
  let total = soldBy(points, from);
  const line = [...(first <= start ? [`${x(from)},${HEIGHT}`] : []), `${x(from)},${y(total)}`];
  for (const point of points) {
    if (point.daysBefore >= from || point.daysBefore < until) continue;
    line.push(`${x(point.daysBefore)},${y(total)}`, `${x(point.daysBefore)},${y(point.total)}`);
    total = point.total;
  }
  line.push(`${x(until)},${y(total)}`);
  return line.join(" ");
}

/**
 * Tickets sold so far by days before the event: this event as a heavy line
 * that stops today, the host's earlier events as thin dashed ones. Which
 * dashed line is which isn't told apart here (the tables name every event).
 */
export default function PaceChart({ pace }: { pace: SalesPace }) {
  const [hover, setHover] = useState<number | null>(null);
  const start = paceStart(pace);
  const today = pace.daysBefore ?? 0;
  const earlier = pace.earlierEvents;
  const max = niceMax(Math.max(pace.ticketsSold, ...earlier.map((e) => e.ticketsSold)));
  const positions = start + 1;
  const own = paceLine(pace.points, start, today, max);
  const middle = Math.floor(start / 2);

  const day = hover === null ? null : start - hover;
  const readout = (at: number) => {
    // Only those that had started selling.
    const others = earlier.map((e) => earlierSoldBy(e, at, pace.daysBefore)).filter((total) => total !== null);
    const own = soldBySinceFirst(pace.points, at);
    const low = Math.min(...others);
    const high = Math.max(...others);
    return [
      `${daysBeforeLabel(at)}:`,
      at < today ? "still to come" : own === null ? "no sales yet" : `${formatCount(own)} sold`,
      others.length === 0 ? "" : `(earlier events ${low === high ? formatCount(low) : `${formatCount(low)} to ${formatCount(high)}`})`,
    ]
      .filter(Boolean)
      .join(" ");
  };

  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-col gap-1">
        <h4 className="font-sans text-sm font-semibold normal-case tracking-normal">Tickets sold by days before the event</h4>
        <span aria-hidden="true" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-2">
            <span className="w-4 border-t-[3px] border-foreground" />
            This event
          </span>
          {earlier.length > 0 && (
            <span className="inline-flex items-center gap-2">
              <span className="w-4 border-t-[1.5px] border-dashed border-muted" />
              {earlier.length === 1 ? "Your earlier event" : "Your earlier events"}
            </span>
          )}
        </span>
      </figcaption>
      <ChartReadout>{day === null ? "" : readout(day)}</ChartReadout>
      <ChartPlot
        summary={`Tickets sold by days before the event, from ${daysBeforeLabel(start).toLowerCase()} to the day. This event: ${formatCount(pace.ticketsSold)}${
          pace.daysBefore === null ? "" : " so far"
        }.${earlier.length > 0 ? ` Beside ${formatCount(earlier.length)} earlier ${earlier.length === 1 ? "event" : "events"}, listed below.` : ""}`}
        positions={positions}
        max={max}
        hover={hover}
        onHover={setHover}
        ticks={[
          { index: 0, label: start >= 365 ? "A year before" : `${formatCount(start)} ${start === 1 ? "day" : "days"} before` },
          ...(start >= 14 ? [{ index: start - middle, label: formatCount(middle) }] : []),
          { index: start, label: "Event day" },
        ]}
        overlay={
          pace.daysBefore !== null && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground"
              style={{ left: `${((start - today + 0.5) / positions) * 100}%`, top: `${100 - (pace.ticketsSold / max) * 100}%` }}
            />
          )
        }
      >
        {earlier.map((event) => {
          const line = paceLine(event.points, start, 0, max);
          return line === null ? null : (
            <polyline
              key={event.eventId}
              points={line}
              fill="none"
              vectorEffect="non-scaling-stroke"
              className="stroke-muted"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          );
        })}
        {own !== null && (
          <polyline points={own} fill="none" vectorEffect="non-scaling-stroke" className="stroke-foreground" strokeWidth={3} />
        )}
      </ChartPlot>
    </figure>
  );
}
