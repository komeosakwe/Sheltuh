"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { fieldClass } from "@/components/ui/Field";
import type { PricingFilter } from "@/lib/event-filter-params";
import type { EventCategory } from "@/lib/types";

export type { PricingFilter };

interface Props {
  categories: { value: EventCategory; label: string }[];
  /** False on a category's Australia page (/art): the category is the page's, not a filter. */
  showCategory?: boolean;
  /** False on /free: the price is the page's, not a filter. */
  showPricing?: boolean;
  category: EventCategory | "all";
  onCategoryChange: (value: EventCategory | "all") => void;
  pricing: PricingFilter;
  onPricingChange: (value: PricingFilter) => void;
  onOrAfter: string;
  onOnOrAfterChange: (value: string) => void;
  hasActiveFilters: boolean;
  onReset: () => void;
  /**
   * The results sentence ("Showing 10 events"), when there are results to count. On phones it sits on the
   * Filters button's line; from `sm` up, under the fields. Not a live region: the feed's status announces it.
   */
  summary?: string;
}

const PANEL_ID = "event-filters";

/**
 * Controlled filter form shared by the demo (client-filtered) and live (server-filtered) feeds.
 * On phones the controls sit behind a "Filters" disclosure (closed by default), the results sentence beside it
 * and the open panel below them both; from `sm` up they are always shown and the toggle is hidden.
 */
export default function EventFilterBar({
  categories,
  showCategory = true,
  showPricing = true,
  category,
  onCategoryChange,
  pricing,
  onPricingChange,
  onOrAfter,
  onOnOrAfterChange,
  hasActiveFilters,
  onReset,
  summary,
}: Props) {
  const [open, setOpen] = useState(false);
  const activeCount = [showCategory && category !== "all", showPricing && pricing !== "all", onOrAfter !== ""].filter(Boolean).length;
  // The date and whichever of Category and Price the page doesn't fix.
  const threeFields = showCategory && showPricing;

  return (
    <form
      aria-label="Filter events"
      className="flex flex-wrap items-center gap-x-4 gap-y-4 border-t border-foreground pt-3 sm:block sm:pt-5"
      onSubmit={(event) => event.preventDefault()}
    >
      <Button
        variant="outline"
        aria-expanded={open}
        aria-controls={PANEL_ID}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        className="h-11 self-start sm:hidden"
      >
        <span>
          Filters
          {activeCount > 0 && (
            <>
              <span aria-hidden="true"> · {activeCount}</span>
              <span className="sr-only">, {activeCount} active</span>
            </>
          )}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-3 w-3 motion-safe:transition-transform motion-safe:duration-150 ${open ? "rotate-180" : ""}`}
        >
          <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
        </svg>
      </Button>

      <div
        id={PANEL_ID}
        className={`${open ? "grid" : "hidden"} order-last w-full grid-cols-1 gap-4 sm:order-none sm:grid ${threeFields ? "sm:grid-cols-3" : "sm:grid-cols-2"} sm:items-start sm:gap-5`}
      >
        {showCategory && (
        <div className="flex flex-col gap-2">
          <label htmlFor="category-filter" className="eyebrow text-muted">
            Category
          </label>
          <select
            id="category-filter"
            value={category}
            onChange={(event) => onCategoryChange(event.target.value as EventCategory | "all")}
            className={fieldClass}
          >
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        )}

        <div className="flex flex-col gap-2">
          <label htmlFor="date-filter" className="eyebrow text-muted">
            On or after
          </label>
          <input
            id="date-filter"
            type="date"
            value={onOrAfter}
            onChange={(event) => onOnOrAfterChange(event.target.value)}
            className={fieldClass}
          />
        </div>

        {/* Lined up with the fields beside it: the legend where their labels are, the choices
            centred on a row as tall as a field (a legend sits outside a fieldset's flex gap). */}
        {showPricing && (
          <fieldset className="flex min-w-0 flex-col">
            <legend className="eyebrow mb-2 text-muted">Price</legend>
            <div className="flex min-h-12 items-center gap-4 sm:min-h-10 sm:gap-3">
              {(["all", "free", "paid"] as const).map((value) => (
                <label key={value} className="flex min-h-11 items-center gap-2 text-sm text-foreground sm:min-h-0">
                  <input
                    type="radio"
                    name="pricing"
                    value={value}
                    checked={pricing === value}
                    onChange={() => onPricingChange(value)}
                  />
                  {value === "all" ? "All" : value === "free" ? "Free" : "Paid"}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {hasActiveFilters && (
          <Button variant="outline" size="sm" onClick={onReset} className={`${threeFields ? "sm:col-span-3" : "sm:col-span-2"} sm:w-fit`}>
            Reset filters
          </Button>
        )}
      </div>

      {summary && <p className="meta min-w-0 text-muted sm:mt-6">{summary}</p>}
    </form>
  );
}
