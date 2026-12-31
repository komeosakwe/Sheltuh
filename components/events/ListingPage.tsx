import EventFeed from "@/components/EventFeed";
import CategoryLinks from "@/components/events/CategoryLinks";
import { Page, PageHeader } from "@/components/ui/Section";
import { isApiConfigured } from "@/lib/api/client";
import { getUpcomingEvents } from "@/lib/data";
import type { EventFeedInitial } from "@/lib/event-feed";
import type { ListingPage as Listing } from "@/lib/listing-pages";
import { readLiveEventsPage } from "@/lib/server/events-page";

/**
 * An Australia page (lib/listing-pages.ts: /fashion, /art, /live-music, /pop-ups, /third-spaces, /free), the body
 * of each one's app/{slug}/page.tsx: its heading and intro, the links to the others, and the /events listing with
 * its category (or Free) fixed and upcoming events only, the first screen in the HTML.
 */

/**
 * The first screen's cards for the page's HTML. Live: the cached /events read for the page's filters, upcoming
 * only (lib/server/events-page.ts; null if it can't be read, and the feed then loads in the browser). Demo: the
 * sample events that haven't ended.
 */
async function readFirstScreen(page: Listing): Promise<EventFeedInitial | undefined> {
  if (isApiConfigured) return (await readLiveEventsPage(page.category, page.pricing, true)) ?? undefined;
  const now = new Date();
  return { mode: "demo", events: await getUpcomingEvents(now), readAt: now.getTime() };
}

export default async function ListingPage({ page }: { page: Listing }) {
  const initial = await readFirstScreen(page);
  return (
    <Page>
      {/* The spec's heading in the brand's display face, as /events has it. */}
      <PageHeader brand eyebrow="Events · Australia" title={page.heading} intro={<p>{page.intro}</p>} flush />
      <CategoryLinks current={page.slug} className="mt-6 mb-10 sm:mb-14" />
      <EventFeed
        initialCategory={page.category}
        initialPricing={page.pricing}
        categoryFixed={page.category !== "all"}
        pricingFixed={page.pricing !== "all"}
        upcomingOnly
        initial={initial}
      />
    </Page>
  );
}
