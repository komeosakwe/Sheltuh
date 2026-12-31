import { unstable_cache } from "next/cache";
import { publicEventsQuery, type ListPublicEventsParams, type PublicEvent } from "@/lib/api/public-events";
import type { Paginated } from "@/lib/api/types";
import type { CitySlug } from "@/lib/cities";
import { FEED_MAX_AGE_MS, feedListParams, readPagesUntilNewCard, type LiveFeedInitial } from "@/lib/event-feed";
import type { CategoryFilter, PricingFilter } from "@/lib/event-filter-params";
import { EVENTS_FEED_TAG, getDeps, type Deps } from "./deps";
import { redactForLog } from "./email-address";
import { listPublicEvents } from "./handlers/public-events";

/**
 * Live mode's server-side read for the /events page's own HTML (app/events/page.tsx), so the first screen's
 * cards are in the document the browser gets, not loaded by a second request after the script has run (which
 * also pushed everything below the list down as it arrived). As the home's (home-page.ts):
 *
 *   - it runs the public handler GET /api/events itself, in process, with the query the browser's feed sends
 *     for the page's starting filters (lib/event-feed.ts), and reads its JSON answer, so the HTML holds exactly
 *     what that route sends anyone: published events' public fields, nothing about the visitor;
 *   - a read that fails (a database error, or no database configured) is null, logged without details: the
 *     page then renders as it did before this read, loading in the browser, never a 500.
 *
 * The page is rendered per request (its filters are in the URL), so the read is cached per filter pair for
 * FEED_CACHE_SECONDS, as the CDN shares the route's answer (PUBLIC_EVENTS_CACHE_CONTROL): the database sees
 * about one read a minute per pair, not one per visit. A copy older than the route's whole CDN window is never
 * shown: that visit reads afresh. A publish, an edit of a published event, an image change or a takedown drops
 * the cached copies at once (Deps.revalidateEventPages).
 */

/** What the read needs from the outside world. */
export type EventsReadDeps = Pick<Deps, "db" | "defer">;

/** How long a cached first page is served before it's read again: the feed's CDN `s-maxage`. */
export const FEED_CACHE_SECONDS = 60;
export { FEED_MAX_AGE_MS };

/**
 * Part of the cache key: this deployment, so a new deploy never answers with the previous build's copy (whose
 * shape may differ). Vercel sets VERCEL_DEPLOYMENT_ID at runtime; elsewhere the commit, or one fixed key.
 */
export const FEED_CACHE_VERSION = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local";

/** Names the read (the handler takes a request); no host of ours, and no caller to read. */
function pageRequest(path: string): Request {
  return new Request(new URL(path, "http://page.invalid"));
}

/**
 * The first page for these filters, as GET /api/events answers the browser's feed; throws when it can't be read.
 * `city`: a city page's (lib/city-pages.ts), only the events in that city.
 */
export async function readEventsFirstPage(
  category: CategoryFilter,
  pricing: PricingFilter,
  upcomingOnly = false,
  deps: () => EventsReadDeps = getDeps,
  city?: CitySlug,
): Promise<LiveFeedInitial> {
  // The handler reads `db` and `defer` only for this request (no search, so no rate limit and no caller).
  const d = deps() as Deps;
  const readAt = Date.now();
  const list = async (params: ListPublicEventsParams): Promise<Paginated<PublicEvent>> => {
    const response = await listPublicEvents(pageRequest(`/api/events?${publicEventsQuery(params)}`), {}, d);
    if (response.status !== 200) throw new Error(`status ${response.status}`);
    return (await response.json()) as Paginated<PublicEvent>;
  };
  // The starting filters, no date, no search, no suburb: the browser's first request on /events (or, upcoming
  // only, on an Australia page: lib/listing-pages.ts; and in one city, on a city page: lib/city-pages.ts).
  const params = feedListParams({ category, pricing, onOrAfter: "", nearMode: false, upcomingOnly, city });
  const page = await readPagesUntilNewCard(list, params, undefined, []);
  if (page === "stale") throw new Error("stale");
  // As sent (JSON): plain data a client component can take as a prop, nothing else.
  return JSON.parse(JSON.stringify({ mode: "live", items: page.items, nextCursor: page.nextCursor, readAt })) as LiveFeedInitial;
}

// The arguments are part of the cache key: one copy per category, pricing, upcoming-only and city ("" for none).
const cachedFirstPage = unstable_cache(
  (category: CategoryFilter, pricing: PricingFilter, upcomingOnly: boolean, city: CitySlug | "") =>
    readEventsFirstPage(category, pricing, upcomingOnly, getDeps, city || undefined),
  ["events-first-page", FEED_CACHE_VERSION],
  { revalidate: FEED_CACHE_SECONDS, tags: [EVENTS_FEED_TAG] },
);

/**
 * /events' first page for its server render, or null when it couldn't be read. `upcomingOnly`: an Australia
 * page's (no recently ended events), as its feed then asks for (components/LiveEventFeed.tsx). `city`: a city
 * page's (lib/city-pages.ts), only that city's events (an empty page before 20270105000000_event_listing_fields.sql).
 */
export async function readLiveEventsPage(
  category: CategoryFilter,
  pricing: PricingFilter,
  upcomingOnly = false,
  city?: CitySlug,
): Promise<LiveFeedInitial | null> {
  try {
    const cached = await cachedFirstPage(category, pricing, upcomingOnly, city ?? "");
    // A long-unvisited pair's copy is served once while it's read again in the background: not to this visitor.
    if (Date.now() - cached.readAt <= FEED_MAX_AGE_MS) return cached;
    return await readEventsFirstPage(category, pricing, upcomingOnly, getDeps, city);
  } catch (err) {
    console.error("Events page rendered without its events:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    return null;
  }
}
