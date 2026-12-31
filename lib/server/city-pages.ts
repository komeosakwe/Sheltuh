import type { Metadata, ResolvingMetadata } from "next";
import { cache } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { CITY_INDEX_MIN_EVENTS, CITY_PAGES, findCityPage, isEventInCity, type CityPage } from "@/lib/city-pages";
import { getUpcomingEvents, isFreeEvent, isPaidEvent } from "@/lib/data";
import { cardKey, type EventFeedInitial } from "@/lib/event-feed";
import { staticPageMetadata } from "@/lib/share-metadata";
import type { SheltuhEvent } from "@/lib/types";
import { readLiveEventsPage } from "./events-page";

/**
 * A city page's server read (lib/city-pages.ts: /melbourne, /melbourne/art), and what it decides: whether the page
 * is worth a search engine's index yet.
 *
 * The SEO spec puts a city page on Google once it has at least CITY_INDEX_MIN_EVENTS (3) upcoming events. Until
 * then it says `noindex, follow` (its links, to the Australia pages and the events, still followed) and the sitemap
 * leaves it out. The decision is made on the very read the page shows (the cached /events first page for its
 * filters and city, upcoming only: lib/server/events-page.ts), so what a search engine is told matches what's on
 * the page, at no read of its own: the metadata and the page share one read per render (React `cache`), and the
 * sitemap the same cached copies.
 *
 * A read that fails can't tell: the page keeps its indexing (a passing database error never takes a page out of a
 * search engine) but the sitemap leaves it out until a read says it has enough (leaving a page out of the sitemap
 * takes nothing out of the index).
 */

/** A page's first screen, the demo's narrowed to the city (the browser narrows the category and Free itself). */
export async function readCityFirstScreen(page: CityPage): Promise<EventFeedInitial | undefined> {
  if (isApiConfigured) return (await readLiveEventsPage(page.category, page.pricing, true, page.city.slug)) ?? undefined;
  const now = new Date();
  const events = (await getUpcomingEvents(now)).filter((event) => isEventInCity(event, page.city.slug));
  return { mode: "demo", events, readAt: now.getTime() };
}

/** The same read once per render, for the page and its metadata both (keyed by the page's address, a plain string). */
const readOncePerRender = cache((path: string) => {
  const [, city, listing] = path.split("/");
  const page = findCityPage(city, listing);
  if (!page) throw new Error(`No city page ${path} (lib/city-pages.ts).`);
  return readCityFirstScreen(page);
});

/** The first screen for this render: the page's body (components/events/ListingPage.tsx) and its metadata read it once. */
export function readCityFirstScreenOnce(page: CityPage): Promise<EventFeedInitial | undefined> {
  return readOncePerRender(page.path);
}

/** Whether a demo event is one the page lists: its category (or any) and Free (or any), as its feed shows them. */
function onPage(page: CityPage, event: SheltuhEvent): boolean {
  if (page.category !== "all" && event.category !== page.category) return false;
  if (page.pricing === "free") return isFreeEvent(event);
  if (page.pricing === "paid") return isPaidEvent(event);
  return true;
}

/**
 * How many upcoming events (cards: the dates of one event are one) the read shows, or undefined when it couldn't
 * be read. Live, the cards on its first screen (already the page's own events): a page of the API's size holds far
 * more than CITY_INDEX_MIN_EVENTS unless it's all the dates of one or two events, which counts as what it shows.
 */
export function cityUpcomingCount(page: CityPage, initial: EventFeedInitial | undefined): number | undefined {
  if (!initial) return undefined;
  if (initial.mode === "live") return new Set(initial.items.map((item) => cardKey({ id: item.eventId, group: item.group }))).size;
  return new Set(initial.events.filter((event) => onPage(page, event)).map(cardKey)).size;
}

/** Whether the read shows enough upcoming events to index the page (undefined: it couldn't be read). */
export function cityPageHasEnough(page: CityPage, initial: EventFeedInitial | undefined): boolean | undefined {
  const count = cityUpcomingCount(page, initial);
  return count === undefined ? undefined : count >= CITY_INDEX_MIN_EVENTS;
}

/** A city page with too few events yet: kept out of the index, its links (the other pages, the events) still followed. */
export const THIN_CITY_PAGE_ROBOTS: Metadata["robots"] = { index: false, follow: true };

/** A city page's metadata (app/{city}/...): its own words, and noindex while it has too few upcoming events. */
export async function cityPageMetadata(page: CityPage, parent: ResolvingMetadata): Promise<Metadata> {
  const [metadata, initial] = await Promise.all([staticPageMetadata(page, parent), readCityFirstScreenOnce(page)]);
  return cityPageHasEnough(page, initial) === false ? { ...metadata, robots: THIN_CITY_PAGE_ROBOTS } : metadata;
}

/** The city pages to list in the sitemap (app/sitemap.ts), in CITY_PAGES' order: each known to have enough events. */
export async function indexableCityPaths(): Promise<string[]> {
  const reads = await Promise.all(CITY_PAGES.map(async (page) => [page, await readCityFirstScreen(page)] as const));
  return reads.filter(([page, initial]) => cityPageHasEnough(page, initial) === true).map(([page]) => page.path);
}
