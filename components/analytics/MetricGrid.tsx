import type { CSSProperties } from "react";
import { ValueOrNoData } from "./NoData";
import type { Stat } from "./StatGrid";

/** How wide a formatted value is, in digits: a point or comma is half of one. */
function widthInDigits(value: string | null): number {
  const text = value ?? "—";
  const marks = text.match(/[.,]/g)?.length ?? 0;
  return text.length - marks / 2;
}

/** The widest of these values, for MetricGrid's `digits`. */
export function widestValue(stats: Stat[]): number {
  return Math.max(1, ...stats.map((stat) => widthInDigits(stat.value)));
}

/**
 * The analytics overview's metrics, in a compact grid divided by hairlines: a regular-weight label over a bold value,
 * then the change in words when comparing. One row of six, three columns, two, or one: the most in which the widest
 * value fits whole (`metric-grid` in app/globals.css). `digits` is that value's width; every grid on the page is given
 * the same one, so they all have the same columns. Values are 20px, or 18 in a column under 288px (a 320px phone), where
 * a five-figure A$12,345.60 then still gets two columns.
 */
export default function MetricGrid({ stats, digits }: { stats: Stat[]; digits: number }) {
  const style: CSSProperties & { "--metric-digits": number } = { "--metric-digits": digits };
  return (
    // Every cell has a line above it and to its left; the first row's and the first column's fall outside this box
    // (flow-root, or the grid's negative top margin would move the box instead).
    <div className="flow-root overflow-clip">
      <dl data-metric-grid="" style={style} className="metric-grid text-lg/6 font-bold tabular-nums @2xs:text-xl/6">
        {stats.map((stat) => (
          <div key={stat.label} className="flex min-w-0 flex-col gap-1 border-t border-l border-surface-border py-3 pr-1 pl-3">
            <dt className="dash-body-s text-muted">{stat.label}</dt>
            <dd className="wrap-anywhere">
              <ValueOrNoData value={stat.value} />
            </dd>
            {stat.change && <dd className="text-xs font-normal text-muted">{stat.change}</dd>}
          </div>
        ))}
      </dl>
    </div>
  );
}
