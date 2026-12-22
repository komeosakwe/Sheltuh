import type { SheltuhEvent } from "./types";

/**
 * The map's filters. The date and price ones live in lib/event-filters.ts
 * (shared with the native app) and are re-exported here, so callers are
 * unchanged.
 */
export {
  isTonight,
  isThisWeekend,
  isOnDate,
  matchesTimeFilter,
  matchesPricing,
  type TimeFilter,
  type ScenePricingFilter,
} from "./event-filters";

/** Matches a free-text search against the event's name, venue and suburb. */
export function matchesSearch(event: SheltuhEvent, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return (
    event.title.toLowerCase().includes(q) ||
    event.venueName.toLowerCase().includes(q) ||
    event.suburb.toLowerCase().includes(q)
  );
}
