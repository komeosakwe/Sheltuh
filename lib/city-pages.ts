import { CITIES, cityAt, cityBySlug, type City, type CitySlug } from "./cities";
import type { CategoryFilter, PricingFilter } from "./event-filter-params";
import { EVENTS_PAGE_COPY, LISTING_PAGES, type ListingCopy, type ListingPage } from "./listing-pages";
import type { SheltuhEvent } from "./types";

/**
 * The city pages: each Australia page (lib/listing-pages.ts) again for each city with a page (lib/cities.ts), so a
 * local search finds it. /melbourne is every upcoming event in Melbourne (as /events is Australia's), and
 * /melbourne/art its Art events (app/{city}/page.tsx and app/{city}/[category]/page.tsx).
 *
 * Their words follow the SEO spec (31 Dec 2026): the Australia page's title and heading with "Australia" swapped for
 * the city, its description with "across Australia" swapped for "in [City]", and its intro after the city's own
 * line. So they change with the Australia pages' words, never apart from them.
 *
 * A city page with fewer than CITY_INDEX_MIN_EVENTS upcoming events is kept out of search results and the sitemap
 * (lib/server/city-pages.ts). Browser-safe: no server or API imports.
 */

/** A city page needs this many upcoming events (cards) to be indexed and in the sitemap (the SEO spec's rule). */
export const CITY_INDEX_MIN_EVENTS = 3;

export interface CityPage extends ListingCopy {
  city: City;
  /** The Australia page it's the city's version of, or null for the city's every-event page (/melbourne). */
  listing: ListingPage | null;
  /** "/melbourne/art", or "/melbourne". */
  path: string;
  /** The listing's filters: the category (or "all") and the pricing ("free" on /melbourne/free). */
  category: CategoryFilter;
  pricing: PricingFilter;
}

/** `text` with `from` swapped for `to`, or an error (at load, so a changed word in the copy can't go unnoticed). */
function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`lib/city-pages.ts: "${text}" has no "${from}" to swap for the city.`);
  return text.replace(from, to);
}

/** The city page's words: the Australia page's (or /events'), with the city in place of Australia. */
export function cityPageCopy(city: City, copy: ListingCopy): ListingCopy {
  return {
    title: swap(copy.title, "in Australia", `in ${city.label}`),
    description: swap(copy.description, "across Australia", `in ${city.label}`),
    heading: swap(copy.heading, "in Australia", `in ${city.label}`),
    intro: `${city.line} ${copy.intro}`,
  };
}

/** The address of a city's page for an Australia page ("/melbourne/art"), or its every-event page ("/melbourne"). */
export function cityPagePath(city: Pick<City, "slug">, listing?: Pick<ListingPage, "slug"> | null): string {
  return listing ? `/${city.slug}/${listing.slug}` : `/${city.slug}`;
}

/** A city's page for an Australia page, or (no listing) its every-event page. */
export function cityPage(city: City, listing: ListingPage | null = null): CityPage {
  return {
    city,
    listing,
    path: cityPagePath(city, listing),
    category: listing?.category ?? "all",
    pricing: listing?.pricing ?? "all",
    ...cityPageCopy(city, listing ?? EVENTS_PAGE_COPY),
  };
}

/** The Australia page with this slug (an address segment, any string), or undefined. */
export function listingPageBySlug(slug: string): ListingPage | undefined {
  return LISTING_PAGES.find((page) => page.slug === slug);
}

/**
 * The city page at /{citySlug}/{listingSlug} (or /{citySlug}, with no listing slug), or undefined when either
 * segment isn't one of ours, exactly.
 */
export function findCityPage(citySlug: string, listingSlug?: string): CityPage | undefined {
  const city = cityBySlug(citySlug);
  if (!city) return undefined;
  if (listingSlug === undefined) return cityPage(city);
  const listing = listingPageBySlug(listingSlug);
  return listing ? cityPage(city, listing) : undefined;
}

/** The city page for a known city and listing (each app/{city} route's own): throws if either isn't one of ours. */
export function requireCityPage(citySlug: CitySlug, listingSlug?: string): CityPage {
  const page = findCityPage(citySlug, listingSlug);
  if (!page) throw new Error(`No city page /${citySlug}${listingSlug ? `/${listingSlug}` : ""} (lib/city-pages.ts).`);
  return page;
}

/** app/{city}/[category]'s generateStaticParams: one per Australia page, Free included. */
export const CITY_CATEGORY_PARAMS: readonly { category: string }[] = LISTING_PAGES.map((page) => ({ category: page.slug }));

/** Every city page, city by city (its every-event page, then each Australia page's, in the tabs' order). */
export const CITY_PAGES: readonly CityPage[] = CITIES.flatMap((city) => [cityPage(city), ...LISTING_PAGES.map((p) => cityPage(city, p))]);

/** Every city page's address: the analytics allowlist (lib/google-tag.ts) and the header's Discover section. */
export const CITY_PAGE_PATHS: readonly string[] = CITY_PAGES.map((page) => page.path);

/** The city routes, as revalidatePath takes them with "page" (Deps.revalidateEventPages). */
export const CITY_ROUTES: readonly string[] = CITIES.flatMap((city) => [`/${city.slug}`, `/${city.slug}/[category]`]);

/**
 * Whether an event is in the city: its stored city (live), else (the demo's sample events, which have none) the
 * same rule worked out from its venue pin (lib/cities.ts cityAt).
 */
export function isEventInCity(event: Pick<SheltuhEvent, "city" | "coordinates">, slug: CitySlug): boolean {
  return (event.city ?? cityAt(event.coordinates?.lat, event.coordinates?.lng)?.slug) === slug;
}
