"use client";

import type { PointerEvent, ReactNode } from "react";
import { formatCount } from "@/lib/analytics-format";

/** Each position's width and the plot's height, in the SVG's own units (it's stretched to its box). */
export const SLOT = 10;
export const HEIGHT = 100;
const BAR = 7; // 70% of the slot

export interface ChartTick {
  /** The position it labels. */
  index: number;
  label: string | undefined;
}

/**
 * The frame every report chart is drawn in (docs/design/favourites-analytics.md
 * §5.11): the top of the scale and 0 on the left, three hairlines, the marks
 * (`children`, SVG), a line at the position under the pointer and the labels
 * under it. Text is HTML so it doesn't stretch with the plot. No tab stops:
 * `summary` names the picture and each chart has its numbers beside it.
 */
export default function ChartPlot({
  summary,
  positions,
  max,
  hover,
  onHover,
  ticks,
  ticksCentred = false,
  emptyText,
  corner,
  overlay,
  children,
}: {
  /** The SVG's accessible name: what it shows, in words. */
  summary: string;
  /** How many positions across; `children` place themselves by SLOT and HEIGHT. */
  positions: number;
  max: number;
  hover: number | null;
  onHover: (index: number | null) => void;
  /** The first and last sit at the plot's edges, the rest centred under their position. */
  ticks: ChartTick[];
  /** All of them centred: few, wide positions (the days of the week). */
  ticksCentred?: boolean;
  /** Said over the plot when there's nothing in it. */
  emptyText?: string | false;
  /** A small label above the plot's right end. */
  corner?: ReactNode;
  /** HTML over the plot (a dot, which the stretched SVG would squash). */
  overlay?: ReactNode;
  children: ReactNode;
}) {
  function onPointer(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const index = Math.floor(((event.clientX - box.left) / box.width) * positions);
    onHover(Math.min(positions - 1, Math.max(0, index)));
  }

  return (
    <div className="flex gap-2">
      <div className="flex flex-col justify-between text-right text-xs text-muted tabular-nums" aria-hidden="true">
        <span>{formatCount(max)}</span>
        <span>0</span>
      </div>
      <div className="relative min-w-0 flex-1">
        <div className="relative" onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={() => onHover(null)}>
          <svg
            role="img"
            aria-label={summary}
            viewBox={`0 0 ${positions * SLOT} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="block h-[120px] w-full overflow-visible sm:h-[160px]"
          >
            {[0, HEIGHT / 2, HEIGHT].map((y) => (
              <line
                key={y}
                x1={0}
                x2={positions * SLOT}
                y1={y}
                y2={y}
                vectorEffect="non-scaling-stroke"
                className="stroke-surface-border"
                strokeWidth={1}
              />
            ))}
            {children}
          </svg>
          {overlay}
          {hover !== null && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-foreground"
              style={{ left: `${((hover + 0.5) / positions) * 100}%` }}
            />
          )}
          {emptyText && (
            <p className="absolute inset-0 flex items-center justify-center text-center text-sm text-muted">{emptyText}</p>
          )}
        </div>
        {corner}
        <div aria-hidden="true" className="relative mt-1 h-4 text-xs text-muted tabular-nums">
          {ticks.map(({ index, label }) =>
            index === 0 && !ticksCentred ? (
              <span key={index} className="absolute left-0">
                {label}
              </span>
            ) : index === positions - 1 && !ticksCentred ? (
              <span key={index} className="absolute right-0">
                {label}
              </span>
            ) : (
              <span key={index} className="absolute -translate-x-1/2" style={{ left: `${((index + 0.5) / positions) * 100}%` }}>
                {label}
              </span>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

/** One ink bar at `index`; nothing for 0. Anything above 0 is at least a sliver, so it's seen. */
export function ChartBar({ index, value, max }: { index: number; value: number | null; max: number }) {
  if (!value) return null;
  const h = Math.max((value / max) * HEIGHT, 1);
  return <rect x={index * SLOT + (SLOT - BAR) / 2} y={HEIGHT - h} width={BAR} height={h} className="fill-foreground" />;
}

/** The numbers under the pointer, said in one line that keeps its height while there are none. */
export function ChartReadout({ children }: { children: ReactNode }) {
  return (
    <p aria-hidden="true" className="min-h-4 text-xs text-muted tabular-nums">
      {children}
    </p>
  );
}
