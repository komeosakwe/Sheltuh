import CategoryLinks from "@/components/events/CategoryLinks";
import CityLinks from "@/components/events/CityLinks";
import { PageHeader } from "@/components/ui/Section";
import type { City, CitySlug } from "@/lib/cities";
import type { ListingPage, ListingSlug } from "@/lib/listing-pages";

/**
 * The top of every events listing, above its feed: /events, the Australia pages (/fashion…) and the city pages
 * (/melbourne, /melbourne/art): the strap, the heading in the brand's display face and the intro, then the category
 * chips (not on /events, which has its Category filter) and the "By city" links, as plain links a search engine
 * follows (the SEO spec). Kept short so a phone's first screen reaches the events (the owner, 1 Jan 2027): on
 * phones the chips and the cities are one sideways row each, and the feed's rule follows 12px after the cities
 * (32px from 640px).
 */
export default function ListingHeader({
  eyebrow,
  heading,
  intro,
  categories,
  cities,
}: {
  eyebrow: string;
  heading: string;
  intro: string;
  /** The category chips: the page's own marked (`current`), a city's own pages with `city`. */
  categories?: { current: ListingSlug | "all"; city?: City };
  /** The "By city" links: `listing` null for an every-event page, `current` null for Australia. */
  cities: { listing: Pick<ListingPage, "slug" | "path"> | null; current: CitySlug | null };
}) {
  return (
    <>
      <PageHeader brand compact eyebrow={eyebrow} title={heading} intro={<p>{intro}</p>} flush />
      {categories && <CategoryLinks current={categories.current} city={categories.city} className="mt-4" />}
      <CityLinks listing={cities.listing} current={cities.current} className={`${categories ? "mt-1" : "mt-3"} mb-3 sm:mb-8`} />
    </>
  );
}
