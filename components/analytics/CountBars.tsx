"use client";

import { useState } from "react";
import { niceMax } from "@/lib/analytics-chart";
import { formatCount } from "@/lib/analytics-format";
import ChartPlot, { ChartBar, ChartReadout } from "./ChartPlot";

export interface CountBar {
  key: string;
  /** In the readout: "7 pm to 8 pm". */
  label: string;
  /** Under the plot; only the bars that have one are labelled. */
  tick?: string;
  /** The label where there's no room for `tick`: "M" for "Mon". */
  tickShort?: string;
  value: number;
}

/**
 * Counts as ink bars over anything that isn't a run of dates (hours, weekdays,
 * the quarter hours of a night), drawn as TimeSeriesChart draws days. The
 * caller puts the same numbers in a table. `peak`: a line naming the highest,
 * only where there's enough to say so.
 */
export default function CountBars({
  title,
  unit,
  bars,
  peak,
  ticksCentred = false,
  summary,
}: {
  title: string;
  /** For the readout: [one, many], "order", "orders". */
  unit: readonly [string, string];
  bars: CountBar[];
  peak?: string;
  ticksCentred?: boolean;
  /** The chart in words; its title and total are said first. */
  summary?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = bars.reduce((sum, bar) => sum + bar.value, 0);
  const max = niceMax(Math.max(0, ...bars.map((bar) => bar.value)));
  const hovered = hover !== null ? bars[hover] : undefined;
  const count = (n: number) => `${formatCount(n)} ${n === 1 ? unit[0] : unit[1]}`;

  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-col gap-1">
        <span className="flex items-baseline justify-between gap-4">
          <h4 className="font-sans text-sm font-semibold normal-case tracking-normal">{title}</h4>
          <span className="text-sm tabular-nums">{formatCount(total)}</span>
        </span>
        {peak && <span className="text-xs text-muted">{peak}</span>}
      </figcaption>
      <ChartReadout>{hovered ? `${hovered.label}: ${count(hovered.value)}` : ""}</ChartReadout>
      <ChartPlot
        summary={[`${title}. Total ${count(total)}.`, summary].filter(Boolean).join(" ")}
        positions={Math.max(1, bars.length)}
        max={max}
        hover={hover}
        onHover={setHover}
        ticks={bars.flatMap((bar, index) => (bar.tick ? [{ index, label: bar.tick, short: bar.tickShort }] : []))}
        ticksCentred={ticksCentred}
      >
        {bars.map((bar, index) => (
          <ChartBar key={bar.key} index={index} value={bar.value} max={max} />
        ))}
      </ChartPlot>
    </figure>
  );
}
