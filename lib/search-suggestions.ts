import { cardMetaParts } from "./event-card";
import { cardTitle, onePerGroup, stateArea } from "./event-group";
import { categoryPagePath } from "./listing-pages";
import type { SuggestedEvents } from "./suggested-events";
import type { EventCategory } from "./types";

/** A category's listing (the search suggestions' URL): its Australia page (/art), else /events filtered to it. */
export function categoryHref(category: EventCategory): string {
  return categoryPagePath(category) ?? `/events?category=${encodeURIComponent(category)}`;
}

/** At most this many events under "Coming up". */
export const SUGGESTED_EVENTS_MAX = 3;

/** A suggestion under the empty search field: a category to browse, or an event to open. */
export type SearchSuggestion =
  | { kind: "category"; key: string; label: string; category: EventCategory; href: string }
  | { kind: "event"; key: string; label: string; detail: string; href: string };

export interface SearchSuggestionGroup {
  key: "categories" | "events";
  title: string;
  options: SearchSuggestion[];
}

/**
 * What the empty search field suggests (the owner's "suggest events to search up", Nov 2026):
 * "Categories", each opening its Australia page (/art; the words alone wouldn't find them: a search
 * reads titles, venues and places, not categories), then "Coming up", the first few of `events`
 * (already upcoming and in the order the page lists them; the home puts the saved suburb's state
 * first; an event with several dates once), each opening its page. No events (the page passes none, or none are left) leaves
 * "Coming up" out.
 */
export function searchSuggestionGroups(
  categories: readonly { label: string; category: EventCategory }[],
  /** The page's loaded events and the time they were loaded at (their date lines are relative to it). */
  loaded?: SuggestedEvents,
): SearchSuggestionGroup[] {
  const groups: SearchSuggestionGroup[] = [
    {
      key: "categories",
      title: "Categories",
      options: categories.map(({ label, category }) => ({
        kind: "category",
        key: `category-${category}`,
        label,
        category,
        href: categoryHref(category),
      })),
    },
  ];
  const area = stateArea(loaded?.preferredState);
  const upcoming = loaded ? onePerGroup(loaded.events, loaded.now, (event) => event, area).slice(0, SUGGESTED_EVENTS_MAX) : [];
  if (loaded && upcoming.length > 0) {
    const { now } = loaded;
    groups.push({
      key: "events",
      title: "Coming up",
      options: upcoming.map((event) => ({
        kind: "event",
        key: `event-${event.id}`,
        label: cardTitle(event),
        detail: cardMetaParts(event, now).join(" · "),
        href: `/events/${encodeURIComponent(event.slug)}`,
      })),
    });
  }
  return groups;
}
