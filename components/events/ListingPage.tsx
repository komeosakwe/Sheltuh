import EventFeed from "@/components/EventFeed";
import CategoryLinks from "@/components/events/CategoryLinks";
import CityLinks from "@/components/events/CityLinks";
import { Page, PageHeader } from "@/components/ui/Section";
import type { City } from "@/lib/cities";
import { cityPage, type CityPage } from "@/lib/city-pages";
import type { EventFeedInitial } from "@/lib/event-feed";
import type { ListingPage as Listing } from "@/lib/listing-pages";
import { readCityFirstScreenOnce } from "@/lib/server/city-pages";
import { readListingFirstScreenOnce } from "@/lib/server/listing-pages";

/**
 * An Australia page (lib/listing-pages.ts: /fashion, /art, /live-music, /pop-ups, /third-spaces, /free), the body
 * of each one's app/{slug}/page.tsx: its heading and intro, the links to the others, and the /events listing with
 * its category (or Free) fixed and upcoming events only, the first screen in the HTML: the read its metadata
 * decides indexing on (lib/server/listing-pages.ts), once per render.
 *
 * With `city`, that page for one city (lib/city-pages.ts: /melbourne/art; with no `page`, the city's every event,
 * /melbourne): the city's words, links to the city's other pages, and only the city's events, on the first screen
 * (the read its metadata decides on: lib/server/city-pages.ts, once per render) and on "Load more".
 */

/** An Australia page (`page`), a city's version of one (both), or the city's every-event page (`city` alone). */
interface Props {
  page?: Listing;
  city?: City;
}

/** What the page shows, and its first screen, the same read as its metadata's. */
async function resolve({ page, city }: Props): Promise<{ shown: Listing | CityPage; initial: EventFeedInitial | undefined }> {
  if (city) {
    const shown = cityPage(city, page ?? null);
    return { shown, initial: await readCityFirstScreenOnce(shown) };
  }
  if (!page) throw new Error("ListingPage needs a page, a city, or both.");
  return { shown: page, initial: await readListingFirstScreenOnce(page) };
}

export default async function ListingPage(props: Props) {
  const { page, city } = props;
  const { shown, initial } = await resolve(props);
  return (
    <Page>
      {/* The spec's heading in the brand's display face, as /events has it. */}
      <PageHeader brand eyebrow={`Events · ${city?.label ?? "Australia"}`} title={shown.heading} intro={<p>{shown.intro}</p>} flush />
      <CategoryLinks current={page?.slug ?? "all"} city={city} className="mt-6" />
      {/* The same page for Australia and each city (the SEO spec: every city page linked, and back). */}
      <CityLinks listing={page ?? null} current={city?.slug ?? null} className="mt-2 mb-10 sm:mb-14" />
      <EventFeed
        initialCategory={shown.category}
        initialPricing={shown.pricing}
        categoryFixed={shown.category !== "all"}
        pricingFixed={shown.pricing !== "all"}
        upcomingOnly
        city={city?.slug}
        initial={initial}
      />
    </Page>
  );
}
