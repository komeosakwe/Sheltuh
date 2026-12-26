"use client";

import { useState } from "react";
import { useIsPhone } from "@/components/ui/useIsPhone";
import { bucketSeries, chooseBucket, niceMax, type ChartPoint } from "@/lib/analytics-chart";
import { daysInRange, formatCount, formatDateRangeLong } from "@/lib/analytics-format";
import type { DateRange } from "@/lib/api/types";
import ChartPlot, { ChartBar, ChartReadout, HEIGHT, SLOT, type ChartTick } from "./ChartPlot";

function totalOf(points: ChartPoint[]): number | null {
  const counted = points.map((p) => p.value).filter((v): v is number => v !== null);
  return counted.length === 0 ? null : counted.reduce((a, b) => a + b, 0);
}

/** The previous period as polyline segments (a gap wherever it wasn't counted). */
function previousSegments(points: ChartPoint[], max: number): string[] {
  const segments: string[] = [];
  let current: string[] = [];
  points.forEach((point, i) => {
    if (point.previous === null || point.previous === undefined) {
      if (current.length) segments.push(current.join(" "));
      current = [];
      return;
    }
    current.push(`${i * SLOT + SLOT / 2},${HEIGHT - (point.previous / max) * HEIGHT}`);
  });
  if (current.length) segments.push(current.join(" "));
  return segments;
}

/**
 * One measure over time as ink bars (docs/design/favourites-analytics.md
 * §5.11), with the previous period as a dashed line when comparing. Small
 * multiples, never a dual axis. Axis text is HTML so it doesn't stretch with
 * the plot. The bars aren't tab stops: the numbers table after the charts is
 * the keyboard and screen-reader path, and the SVG has a summary label.
 */
export default function TimeSeriesChart({
  title,
  unit,
  range,
  dates,
  values,
  previous,
  previousLabel,
  emptyText,
  footnote,
}: {
  /** "Page views". */
  title: string;
  /** Plural unit for the readout: "views", "tickets". */
  unit: string;
  range: DateRange;
  dates: readonly string[];
  values: readonly (number | null)[];
  previous?: readonly (number | null)[];
  /** "Previous 30 days". */
  previousLabel?: string;
  emptyText: string;
  footnote?: string;
}) {
  const phone = useIsPhone();
  const [hover, setHover] = useState<number | null>(null);
  const bucket = chooseBucket(dates.length, phone);
  const points = bucketSeries(dates, values, bucket, previous);
  const n = Math.max(points.length, 1);
  const total = totalOf(points);
  const peak = points.reduce<ChartPoint | null>(
    (best, p) => (p.value !== null && p.value > 0 && (best === null || p.value > (best.value ?? 0)) ? p : best),
    null,
  );
  const highestValue = Math.max(0, ...points.map((p) => Math.max(p.value ?? 0, p.previous ?? 0)));
  const max = niceMax(highestValue);
  const empty = points.every((p) => !p.value);
  const caption = `${title} per ${bucket}`;
  const comparing = Boolean(previous && previousLabel);

  const summary = [
    `${caption}, ${formatDateRangeLong(range.from, range.to)}.`,
    total === null ? "Not counted." : `Total ${formatCount(total)}.`,
    peak ? `Highest ${formatCount(peak.value ?? 0)} on ${peak.longLabel}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const middle = n >= 14 ? Math.floor((n - 1) / 2) : null;
  const hovered = hover !== null ? points[hover] : undefined;

  const ticks: ChartTick[] = [
    { index: 0, label: points[0]?.label },
    ...(middle !== null ? [{ index: middle, label: points[middle]?.label }] : []),
    ...(points.length > 1 ? [{ index: n - 1, label: points[points.length - 1]?.label }] : []),
  ];

  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-col gap-1">
        <span className="flex items-baseline justify-between gap-4">
          <h3 className="font-sans text-sm font-semibold normal-case tracking-normal">{caption}</h3>
          <span className="text-sm tabular-nums">{total === null ? "—" : formatCount(total)}</span>
        </span>
        {peak && (
          <span className="text-xs text-muted">
            Highest: {formatCount(peak.value ?? 0)} on {peak.label}
          </span>
        )}
        {comparing && (
          <span aria-hidden="true" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted sm:hidden">
            <span className="inline-flex items-center gap-2">
              <span className="size-3 bg-foreground" />
              This period
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-4 border-t-[1.5px] border-dashed border-muted" />
              {previousLabel}
            </span>
          </span>
        )}
      </figcaption>

      {/* Readout for the bar under the pointer (the table carries the same numbers). */}
      <ChartReadout>
        {hovered
          ? `${hovered.label}: ${hovered.value === null ? "not counted" : `${formatCount(hovered.value)} ${unit}`}${
              comparing && hovered.previous !== undefined
                ? ` (previous ${hovered.previous === null ? "not counted" : formatCount(hovered.previous)})`
                : ""
            }`
          : ""}
      </ChartReadout>

      <ChartPlot
        summary={summary}
        positions={n}
        max={max}
        hover={hover}
        onHover={setHover}
        ticks={ticks}
        emptyText={empty && emptyText}
        corner={
          comparing && (
            <span aria-hidden="true" className="absolute -top-5 right-0 hidden text-xs text-muted sm:block">
              {previousLabel}
            </span>
          )
        }
      >
        {points.map((point, i) => (
          <ChartBar key={point.key} index={i} value={point.value} max={max} />
        ))}
        {comparing &&
          previousSegments(points, max).map((segment) => (
            <polyline
              key={segment}
              points={segment}
              fill="none"
              vectorEffect="non-scaling-stroke"
              className="stroke-muted"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          ))}
      </ChartPlot>
      {footnote && <p className="text-xs text-muted">{footnote}</p>}
    </figure>
  );
}

/** Days in a range, for "Previous {n} days" labels. */
export function previousLabelFor(range: DateRange): string {
  const days = daysInRange(range.from, range.to);
  return days === 1 ? "Previous day" : `Previous ${formatCount(days)} days`;
}
