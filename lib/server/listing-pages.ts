import type { Metadata, ResolvingMetadata } from "next";
import { cache } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { getUpcomingEvents, matchesPricing } from "@/lib/data";
import type { EventFeedInitial } from "@/lib/event-feed";
import { LISTING_PAGES, listingPage, type ListingPage, type ListingSlug } from "@/lib/listing-pages";
import { NOINDEX_FOLLOW, staticPageMetadata } from "@/lib/share-metadata";
import { readLiveEventsPage } from "./events-page";

/**
 * An Australia page's server read (lib/listing-pages.ts: /fashion, /art, /live-music, /pop-ups, /third-spaces,
 * /free), and what it decides: whether the page is worth a search engine's index.
 *
 * A page with no upcoming events shows only "No events yet", so it says noindex (its links still followed) and the
 * sitemap leaves it out; once it has one, it's indexed and listed again. The decision is made on the very read the
 * page shows (the cached /events first page, upcoming only: lib/server/events-page.ts), so what a search engine is
 * told always matches what's on the page, and it costs no read of its own: the metadata and the page share one
 * read per render (React `cache`), and the sitemap the same cached copies. /events is never decided here: it's
 * always indexed.
 */

/**
 * The first screen's cards for the page's HTML. Live: the cached /events read for the page's filters, upcoming
 * only (undefined if it can't be read, and the feed then loads in the browser). Demo: the sample events that
 * haven't ended (the browser narrows them to the page's own).
 */
export async function readListingFirstScreen(page: ListingPage): Promise<EventFeedInitial | undefined> {
  if (isApiConfigured) return (await readLiveEventsPage(page.category, page.pricing, true)) ?? undefined;
  const now = new Date();
  return { mode: "demo", events: await getUpcomingEvents(now), readAt: now.getTime() };
}

/** The same read once per render, for the page and its metadata both (keyed by the slug, a plain string). */
const readOncePerRender = cache((slug: ListingSlug) => readListingFirstScreen(listingPage(slug)));

/** The first screen for this render: the page's body (components/events/ListingPage.tsx) and its metadata read it once. */
export function readListingFirstScreenOnce(page: ListingPage): Promise<EventFeedInitial | undefined> {
  return readOncePerRender(page.slug);
}

/**
 * Whether the read shows the page has any upcoming event: true or false, or undefined when it couldn't be read.
 * Live: the read is already the page's own events, so any card (or a further page) is one. Demo: the sample
 * events that haven't ended, narrowed to the page's category or Free as its feed shows them.
 */
export function listingHasEvents(page: ListingPage, initial: EventFeedInitial | undefined): boolean | undefined {
  if (!initial) return undefined;
  if (initial.mode === "live") return initial.items.length > 0 || Boolean(initial.nextCursor);
  return initial.events.some(
    (event) => (page.category === "all" || event.category === page.category) && matchesPricing(event, page.pricing),
  );
}

/**
 * Indexed unless it's known to be empty: a read that failed keeps the page indexed (and in the sitemap), so a
 * passing database error never takes a page out of a search engine.
 */
export function listingIndexable(page: ListingPage, initial: EventFeedInitial | undefined): boolean {
  return listingHasEvents(page, initial) !== false;
}

/** An empty page: kept out of the index, its links (the other pages, the events) still followed. */
export const EMPTY_LISTING_ROBOTS: Metadata["robots"] = NOINDEX_FOLLOW;

/** An Australia page's metadata (app/{slug}/page.tsx): its own words, and noindex while it has no upcoming events. */
export async function listingPageMetadata(page: ListingPage, parent: ResolvingMetadata): Promise<Metadata> {
  const [metadata, initial] = await Promise.all([staticPageMetadata(page, parent), readListingFirstScreenOnce(page)]);
  return listingIndexable(page, initial) ? metadata : { ...metadata, robots: EMPTY_LISTING_ROBOTS };
}

/** The Australia pages to list in the sitemap (app/sitemap.ts), in their order: each one with upcoming events. */
export async function indexableListingPaths(): Promise<string[]> {
  const reads = await Promise.all(LISTING_PAGES.map(async (page) => [page, await readListingFirstScreen(page)] as const));
  return reads.filter(([page, initial]) => listingIndexable(page, initial)).map(([page]) => page.path);
}
