import { eventFilterHref } from "./event-filter-params";
import { isOpenThisWeekend } from "./home-sections";
import { isTonight, matchesPricing } from "./scene-map-filters";
import { EVENT_CATEGORIES, type EventCategory, type SheltuhEvent } from "./types";

/**
 * The home's event filters (the proposal's All events row, redesign PR 3): Price, Category and
 * Date, the ones the loaded events can answer. Distance, Accessibility and Sort are deferred (no
 * data behind them). The home's category chips no longer set Category or Price: since the owner's
 * decision of 31 Dec 2026 they open their own pages (/art, /free: lib/listing-pages.ts), so on the
 * home only All events' dropdowns set them; Category stays for any caller that sets one.
 */
export type HomeCategoryFilter = EventCategory | "all";
/** "under25": an all-inclusive ticket under A$25 (lib/scene-map-filters.ts matchesPricing, as Nearby's). */
export type HomePriceFilter = "all" | "free" | "under25";
/**
 * In each event's own zone: "tonight" is its calendar day (lib/scene-map-filters.ts isTonight);
 * "weekend" is the home's This weekend section's own rule (lib/home-sections.ts isOpenThisWeekend:
 * open between Friday 17:00 and Sunday night), so the filter and the section always agree.
 */
export type HomeDateFilter = "all" | "tonight" | "weekend";

export interface HomeFilters {
  category: HomeCategoryFilter;
  price: HomePriceFilter;
  date: HomeDateFilter;
}

export const NO_HOME_FILTERS: HomeFilters = { category: "all", price: "all", date: "all" };

export const HOME_PRICE_OPTIONS: { value: HomePriceFilter; label: string }[] = [
  { value: "all", label: "Any price" },
  { value: "free", label: "Free" },
  { value: "under25", label: "Under A$25" },
];

export const HOME_DATE_OPTIONS: { value: HomeDateFilter; label: string }[] = [
  { value: "all", label: "Any date" },
  { value: "tonight", label: "Tonight" },
  { value: "weekend", label: "This weekend" },
];

/** Whether any filter is set. */
export function hasHomeFilters(filters: HomeFilters): boolean {
  return filters.category !== "all" || filters.price !== "all" || filters.date !== "all";
}

/** Whether `event` passes every filter, at `now`. */
export function matchesHomeFilters(event: SheltuhEvent, filters: HomeFilters, now: Date): boolean {
  return (
    (filters.category === "all" || event.category === filters.category) &&
    matchesPricing(event, filters.price) &&
    (filters.date === "all" || (filters.date === "tonight" ? isTonight(event, now) : isOpenThisWeekend(event, now)))
  );
}

/**
 * All events' way to the full list (/events), carrying the filters /events reads too
 * (lib/event-filter-params.ts: `?category=`, `?pricing=free`). Under A$25 and the dates have no
 * /events equivalent, so they're left out. With a category on, the words name it ("See all in
 * Music").
 */
export function seeAllEventsLink(filters: HomeFilters): { href: string; label: string } {
  const href = eventFilterHref({ category: filters.category, pricing: filters.price === "free" ? "free" : "all" });
  const category = EVENT_CATEGORIES.find((c) => c.value === filters.category);
  return { href, label: category ? `See all in ${category.label}` : "See all events" };
}
