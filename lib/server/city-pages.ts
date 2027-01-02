import type { Metadata, ResolvingMetadata } from "next";
import { cache } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { isEventInCity, type CitySlug } from "@/lib/cities";
import { CITY_INDEX_MIN_EVENTS, cityListingBySlugs, cityListings, type CityListing, type CityPage } from "@/lib/city-pages";
import { getUpcomingEvents, matchesPriceFilter } from "@/lib/data";
import { cardKey, type EventFeedInitial } from "@/lib/event-feed";
import type { ListingSlug } from "@/lib/listing-pages";
import { NOINDEX_FOLLOW, staticPageMetadata } from "@/lib/share-metadata";
import { readLiveEventsPage } from "./events-page";
import { concurrencyLimit } from "./db";

/**
 * A city page's server read (lib/city-pages.ts: /melbourne, /melbourne/art), and what it decides: whether the page
 * is worth a search engine's index yet. It's built as the Australia pages' (lib/server/listing-pages.ts), and
 * docs/architecture/event-categories.md ("Listing pages: the read and indexing") sets the two side by side, including how each
 * treats a read that fails, which differs.
 *
 * The SEO spec puts a city page on Google once it has at least CITY_INDEX_MIN_EVENTS (3) upcoming events. Until
 * then it says `noindex, follow` (NOINDEX_FOLLOW: its links, to the Australia pages and the events, still followed)
 * and the sitemap leaves it out. The decision is made on the very read the page shows (the cached /events first
 * page for its filters and city, upcoming only: lib/server/events-page.ts), so what a search engine is told matches
 * what's on the page, at no read of its own: the metadata and the page share one read per render (React `cache`),
 * and the sitemap the same cached copies.
 *
 * A read that fails can't tell: the page keeps its indexing (a passing database error never takes a page out of a
 * search engine) but the sitemap leaves it out until a read says it has enough (leaving a page out of the sitemap
 * takes nothing out of the index).
 */

/** A page's first screen, the demo's narrowed to the city (the browser narrows the category and Free itself). */
export async function readCityFirstScreen(page: CityListing): Promise<EventFeedInitial | undefined> {
  if (isApiConfigured) return (await readLiveEventsPage(page.category, page.pricing, true, page.city.slug)) ?? undefined;
  const now = new Date();
  const events = (await getUpcomingEvents(now)).filter((event) => isEventInCity(event, page.city.slug));
  return { mode: "demo", events, readAt: now.getTime() };
}

/** The same read once per render, for the page and its metadata both (keyed by the city's and the listing's slugs). */
const readOncePerRender = cache((city: CitySlug, listing: ListingSlug | null) => readCityFirstScreen(cityListingBySlugs(city, listing)));

/** The first screen for this render: the page's body (components/events/ListingPage.tsx) and its metadata read it once. */
export function readCityFirstScreenOnce(page: CityListing): Promise<EventFeedInitial | undefined> {
  return readOncePerRender(page.city.slug, page.listing?.slug ?? null);
}

/**
 * How many upcoming events (cards: the dates of one event are one) the read shows, or undefined when it couldn't
 * be read. Live, the cards on its first screen (already the page's own events). Demo, the sample events in the city
 * narrowed to the page's category and Free, as its feed shows them.
 */
export function cityUpcomingCount(page: CityListing, initial: EventFeedInitial | undefined): number | undefined {
  if (!initial) return undefined;
  if (initial.mode === "live") return new Set(initial.items.map((item) => cardKey({ id: item.eventId, group: item.group }))).size;
  const shown = initial.events.filter(
    (event) => (page.category === "all" || event.category === page.category) && matchesPriceFilter(event, page.pricing),
  );
  return new Set(shown.map(cardKey)).size;
}

/**
 * Whether the read shows enough upcoming events to index the page (undefined: it couldn't be read). A live first
 * screen with a further page counts as enough whatever its cards, as an Australia page's does
 * (lib/server/listing-pages.ts listingHasEvents): a page of the API's size can be mostly the dates of a few
 * recurring events, showing fewer than three cards with more events after it. Counting those would mean reading
 * on; indexing a page that turns out to be one event's many dates is the lesser mistake.
 */
export function cityPageHasEnough(page: CityListing, initial: EventFeedInitial | undefined): boolean | undefined {
  const count = cityUpcomingCount(page, initial);
  if (count === undefined) return undefined;
  if (count >= CITY_INDEX_MIN_EVENTS) return true;
  return initial?.mode === "live" && Boolean(initial.nextCursor);
}

/** A city page's metadata (app/{city}/...): its own words, and noindex while it has too few upcoming events. */
export async function cityPageMetadata(page: CityPage, parent: ResolvingMetadata): Promise<Metadata> {
  const [metadata, initial] = await Promise.all([staticPageMetadata(page, parent), readCityFirstScreenOnce(page)]);
  return cityPageHasEnough(page, initial) === false ? { ...metadata, robots: NOINDEX_FOLLOW } : metadata;
}

/**
 * The city pages to list in the sitemap (app/sitemap.ts), in their order: each known to have enough events. Never
 * throws for a read (one that fails is left out), and works out no page's words.
 */
export async function indexableCityPaths(): Promise<string[]> {
  // A few at a time, so a cold rebuild doesn't hold every database connection at once.
  const limit = concurrencyLimit(3);
  const reads = await Promise.all(
    cityListings().map((page) => limit(async () => [page, await readCityFirstScreen(page)] as const)),
  );
  return reads.filter(([page, initial]) => cityPageHasEnough(page, initial) === true).map(([page]) => page.path);
}
