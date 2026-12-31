import EventFeed from "@/components/EventFeed";
import CategoryLinks from "@/components/events/CategoryLinks";
import { Page, PageHeader } from "@/components/ui/Section";
import type { ListingPage as Listing } from "@/lib/listing-pages";
import { readListingFirstScreenOnce } from "@/lib/server/listing-pages";

/**
 * An Australia page (lib/listing-pages.ts: /fashion, /art, /live-music, /pop-ups, /third-spaces, /free), the body
 * of each one's app/{slug}/page.tsx: its heading and intro, the links to the others, and the /events listing with
 * its category (or Free) fixed and upcoming events only, the first screen in the HTML: the read its metadata
 * decides indexing on (lib/server/listing-pages.ts), once per render.
 */

export default async function ListingPage({ page }: { page: Listing }) {
  const initial = await readListingFirstScreenOnce(page);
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
