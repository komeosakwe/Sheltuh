import type { Metadata, ResolvingMetadata } from "next";
import EventFeed from "@/components/EventFeed";
import GuideCard from "@/components/home/GuideCard";
import { Page, PageHeader } from "@/components/ui/Section";
import { isApiConfigured } from "@/lib/api/client";
import { getFeedEvents } from "@/lib/data";
import type { EventFeedInitial } from "@/lib/event-feed";
import { parseEventFilterParams, type EventFilterParams } from "@/lib/event-filter-params";
import { readLiveEventsPage } from "@/lib/server/events-page";
import { staticPageMetadata } from "@/lib/share-metadata";

/** Its own title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/events">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "What’s on — Sheltüh", description: "What’s on across Australia: curated creative events. The price you see is what you pay.", path: "/events" }, parent);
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
      {/* The brand line, in the display face (it has no U, so no Ü). */}
      <PageHeader brand eyebrow="Events · Australia" title="What’s on." />
      {/* key: a new ?category=/?pricing= starts a fresh feed with those filters. */}
      <EventFeed key={`${category}|${pricing}`} initialCategory={category} initialPricing={pricing} initial={initial} />
      {/* "After dark", the editorial card, after the listings (moved off the home,
          docs/design/mobile-redesign.md §6.3.5). */}
      <GuideCard className="mt-12 sm:mt-16" />
    </Page>
  );
}
