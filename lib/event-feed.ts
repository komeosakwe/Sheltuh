import type { ListPublicEventsParams, PublicEvent } from "@/lib/api/public-events";
import type { Paginated } from "@/lib/api/types";
import type { CitySlug } from "@/lib/cities";
import type { CategoryFilter, PricingFilter } from "@/lib/event-filter-params";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The /events feed's first page, shared by the browser's feed (components/LiveEventFeed.tsx) and the page's
 * server read (lib/server/events-page.ts), so the HTML holds exactly the page the browser would have asked for.
 */

/** What makes a card its own: the event, or the group its dates share. */
export const cardKey = ({ id, group }: Pick<SheltuhEvent, "id" | "group">) => (group ? `group:${group.id}` : id);

/**
 * The oldest server copy of the first page ever shown as current: the feed's whole CDN window
 * (`s-maxage` 60 + `stale-while-revalidate` 120, PUBLIC_EVENTS_CACHE_CONTROL). The server reads afresh past it
 * (lib/server/events-page.ts), and the browser refreshes a copy it's handed back older than this (Back/Forward
 * reuses the page's server data): components/LiveEventFeed.tsx.
 */
export const FEED_MAX_AGE_MS = 180_000;

/** The cards whose photos load eagerly on a page whose first screen is the feed (/events): its first row on a phone. */
export const FEED_EAGER_PHOTOS = 2;

// Bounds the "skip past a page with no new card that still has a cursor"
// loop below, so a pathological run of such pages can't hang a request.
const MAX_PAGES_WITHOUT_A_CARD = 10;

/** The feed's filters as the browser holds them. The suburb (`near`) and any position never go to the API. */
export interface FeedFilterState {
  category: CategoryFilter;
  pricing: PricingFilter;
  /** "YYYY-MM-DD", or "" for any date. */
  onOrAfter: string;
  query?: string;
  /** Near a suburb (/search?near=): only upcoming events, as they're ordered by distance. */
  nearMode: boolean;
  /** An Australia page (/art, /free: lib/listing-pages.ts): only upcoming events, no recently ended tail. */
  upcomingOnly?: boolean;
  /** A city page (/melbourne, /melbourne/art: lib/city-pages.ts): only events in that city, on every request. */
  city?: CitySlug;
}

/** The API parameters (no page size or cursor) the feed asks for under `filters`. */
export function feedListParams({ category, pricing, onOrAfter, query, nearMode, upcomingOnly = false, city }: FeedFilterState): ListPublicEventsParams {
  return {
    category: category === "all" ? undefined : category,
    pricing: pricing === "all" ? undefined : pricing,
    onOrAfter: onOrAfter || undefined,
    q: query || undefined,
    // Events that haven't ended, then (after them) ones that ended in the last 2 weeks, which the
    // card marks "Ended". Near mode orders by distance, so it keeps to upcoming events only, as an
    // Australia page does (the SEO spec: upcoming events only).
    upcoming: true,
    recent: !nearMode && !upcomingOnly,
    // Only when set, so every other page's request is exactly as before.
    ...(city ? { city } : {}),
  };
}

/**
 * Pages from `cursor` onward, reading past any page that adds no card to `shown` but still carries a
 * nextCursor (a filter can legitimately leave a whole page with no matches without the result set being
 * exhausted, and a page can hold only other dates of events already shown) until one adds a card or it
 * genuinely runs out. What it read past is kept. "stale" as soon as `isStale` says a newer request took over.
 */
export async function readPagesUntilNewCard(
  list: (params: ListPublicEventsParams) => Promise<Paginated<PublicEvent>>,
  params: ListPublicEventsParams,
  cursor: string | undefined,
  shown: SheltuhEvent[],
  isStale: () => boolean = () => false,
): Promise<Paginated<PublicEvent> | "stale"> {
  const known = new Set(shown.map(cardKey));
  const items: PublicEvent[] = [];
  let cur = cursor;
  for (let i = 0; i < MAX_PAGES_WITHOUT_A_CARD; i++) {
    const page = await list({ ...params, cursor: cur });
    if (isStale()) return "stale";
    items.push(...page.items);
    cur = page.nextCursor;
    if (!cur || page.items.some((item) => !known.has(cardKey({ id: item.eventId, group: item.group })))) break;
  }
  return { items, nextCursor: cur };
}

/**
 * The /events feed's first page as the page's server render read it (app/events/page.tsx), so the first
 * screen's cards are in the HTML. Plain data, so it crosses to the browser as a prop.
 *   - live: the API's own answer (lib/server/events-page.ts) for the page's starting filters;
 *   - demo: the sample feed (lib/data.ts getFeedEvents).
 * `readAt`: when it was read, in ms since the epoch, the clock its cards are drawn against (which date of a
 * group shows, Ended, Sold out), so the browser's first render matches the server's.
 */
export type EventFeedInitial =
  | { mode: "live"; items: PublicEvent[]; nextCursor?: string; readAt: number }
  | { mode: "demo"; events: SheltuhEvent[]; readAt: number };
export type LiveFeedInitial = Extract<EventFeedInitial, { mode: "live" }>;
export type DemoFeedInitial = Extract<EventFeedInitial, { mode: "demo" }>;
