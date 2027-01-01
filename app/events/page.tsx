import type { Metadata, ResolvingMetadata } from "next";
import EventFeed from "@/components/EventFeed";
import ListingHeader from "@/components/events/ListingHeader";
import GuideCard from "@/components/home/GuideCard";
import { Page } from "@/components/ui/Section";
import { isApiConfigured } from "@/lib/api/client";
import { getFeedEvents } from "@/lib/data";
import type { EventFeedInitial } from "@/lib/event-feed";
import { parseEventFilterParams, type EventFilterParams } from "@/lib/event-filter-params";
import { EVENTS_PAGE_COPY } from "@/lib/listing-pages";
import { readLiveEventsPage } from "@/lib/server/events-page";
import { staticPageMetadata } from "@/lib/share-metadata";

/**
 * Its own title and description (the SEO spec's, lib/listing-pages.ts), with a canonical URL (no query string)
 * and link preview (lib/share-metadata.ts).
 */
export function generateMetadata(_props: PageProps<"/events">, parent: ResolvingMetadata): Promise<Metadata> {
  const { title, description } = EVENTS_PAGE_COPY;
  return staticPageMetadata({ title, description, path: "/events" }, parent);
}

/**
 * The first screen's cards for the page's HTML, so they paint without waiting for the script and a second
 * request (and nothing below the list moves when they arrive). Live: the feed's first page for the starting
 * filters, as GET /api/events answers anyone (lib/server/events-page.ts; null if it can't be read, and the
 * feed then loads in the browser as before). Demo: the sample feed.
 */
async function readFirstScreen({ category, pricing }: EventFilterParams): Promise<EventFeedInitial | undefined> {
  if (isApiConfigured) return (await readLiveEventsPage(category, pricing)) ?? undefined;
  const now = new Date();
  return { mode: "demo", events: await getFeedEvents(now), readAt: now.getTime() };
}

export default async function EventsPage({ searchParams }: PageProps<"/events">) {
  const filters = parseEventFilterParams(await searchParams);
  const { category, pricing } = filters;
  const initial = await readFirstScreen(filters);

  return (
    <Page>
      {/* The spec's heading and intro, then each city's own page (/melbourne: lib/city-pages.ts), as plain links a search engine follows. */}
      <ListingHeader eyebrow="Events · Australia" heading={EVENTS_PAGE_COPY.heading} intro={EVENTS_PAGE_COPY.intro} cities={{ listing: null, current: null }} />
      {/* key: a new ?category=/?pricing= starts a fresh feed with those filters. */}
      <EventFeed key={`${category}|${pricing}`} initialCategory={category} initialPricing={pricing} initial={initial} />
      {/* "After dark", the editorial card, after the listings (moved off the home,
          docs/design/mobile-redesign.md §6.3.5). */}
      <GuideCard className="mt-12 sm:mt-16" />
    </Page>
  );
}
