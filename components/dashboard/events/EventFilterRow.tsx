"use client";

import { useLayoutEffect, useRef } from "react";
import { dashChipClass } from "@/components/dashboard/ui/DashChip";
import ScrollHint from "@/components/ui/ScrollHint";
import { formatCount } from "@/lib/analytics-format";

/**
 * The Events tab's filters in one row ("All · 6", "Needs action · 2"…): it scrolls sideways where they don't fit, with
 * no scrollbar, to the screen's edges on a phone, and ScrollHint's fade at an edge says there's more. The chosen one is
 * brought into view, sideways only, when it changes and once the counts have widened the row. Each button is 44px tall
 * round a 32px chip ("Dash / Chip"), which draws its focus ring; in Dark the chosen chip is white, as black would be
 * lost on the page. Its sides are 8px (12 from 768px), not the chip's 16, so all five fit a 390px screen.
 */
export default function EventFilterRow<Filter extends string>({
  filters,
  chosen,
  onChoose,
}: {
  /** `count`: undefined until the events have loaded. */
  filters: { filter: Filter; label: string; count: number | undefined }[];
  chosen: Filter;
  onChoose: (filter: Filter) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const counted = filters.every((item) => item.count !== undefined);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chip) return;
    // Set directly: scrollIntoView could move the page too. The chip lands in the middle, clear of the fades.
    const box = chip.getBoundingClientRect();
    const frame = row.getBoundingClientRect();
    row.scrollLeft += box.left + box.width / 2 - (frame.left + frame.width / 2);
  }, [chosen, counted]);

  return (
    <ScrollHint className="-mx-4 md:mx-0" arrow={false}>
      <div
        ref={rowRef}
        role="group"
        aria-label="Filter events"
        className="no-scrollbar flex scroll-px-12 gap-2 overflow-x-auto overscroll-x-contain px-4 md:-mx-1 md:px-1"
      >
        {filters.map((item) => (
          <button
            key={item.filter}
            type="button"
            aria-pressed={item.filter === chosen}
            onClick={() => onChoose(item.filter)}
            data-events-filter={item.filter}
            className="group/filter flex min-h-11 shrink-0 items-center focus-visible:outline-none!"
          >
            {/* One span, so the chip's gap doesn't add space around the dot: "All · 6". */}
            <span
              className={dashChipClass(
                item.filter === chosen,
                "px-2! md:px-3! dark:group-aria-pressed/filter:border-foreground dark:group-aria-pressed/filter:bg-foreground dark:group-aria-pressed/filter:text-background group-focus-visible/filter:outline-2 group-focus-visible/filter:outline-offset-2 group-focus-visible/filter:outline-foreground",
              )}
            >
              <span>
                {item.label}
                {item.count !== undefined && (
                  <>
                    {" "}
                    <span aria-hidden="true">·</span> {formatCount(item.count)}
                  </>
                )}
              </span>
            </span>
          </button>
        ))}
      </div>
    </ScrollHint>
  );
}
