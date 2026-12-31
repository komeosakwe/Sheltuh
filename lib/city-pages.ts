import { cityFor, CITIES, cityBySlug, type City, type CitySlug } from "./cities";
import { cityPagePath } from "./city-paths";
import type { CategoryFilter, PricingFilter } from "./event-filter-params";
import { EVENTS_PAGE_COPY, LISTING_PAGES, listingPage, type ListingCopy, type ListingPage, type ListingSlug } from "./listing-pages";

/**
 * The city pages: each Australia page (lib/listing-pages.ts) again for each city with a page (lib/cities.ts), so a
 * local search finds it. /melbourne is every upcoming event in Melbourne (as /events is Australia's), and
 * /melbourne/art its Art events (app/{city}/page.tsx and app/{city}/[category]/page.tsx).
 *
 * Their words follow the SEO spec (31 Dec 2026): the Australia page's title and heading with "Australia" swapped for
 * the city, its description with "across Australia" swapped for "in [City]", and its intro after the city's own
 * line. So they change with the Australia pages' words, never apart from them. They're worked out only when a page
 * is (cityPage), never at load: this module is server-side (the pages and lib/server/city-pages.ts), and a copy
 * change that breaks a swap fails that page and CI (tests/CityPages.test.tsx works out every page), never an import.
 * The addresses alone, from the slugs, are lib/city-paths.ts.
 *
 * A city page with fewer than CITY_INDEX_MIN_EVENTS upcoming events is kept out of search results and the sitemap
 * (lib/server/city-pages.ts). No server or API imports.
 */

/** A city page needs this many upcoming events (cards) to be indexed and in the sitemap (the SEO spec's rule). */
export const CITY_INDEX_MIN_EVENTS = 3;

/** What a city page lists, without its words: all its read and its indexing need. */
export interface CityListing {
  city: City;
  /** The Australia page it's the city's version of, or null for the city's every-event page (/melbourne). */
  listing: ListingPage | null;
  /** "/melbourne/art", or "/melbourne". */
  path: string;
  /** The listing's filters: the category (or "all") and the pricing ("free" on /melbourne/free). */
  category: CategoryFilter;
  pricing: PricingFilter;
}

/** A city page: what it lists and its words. */
export interface CityPage extends CityListing, ListingCopy {}

/** `text` with `from` swapped for `to`, or an error, so a changed word in the copy can't go unnoticed. */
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

/** What a city's page for an Australia page lists, or (no listing) its every-event page's. */
export function cityListing(city: City, listing: ListingPage | null = null): CityListing {
  return {
    city,
    listing,
    path: cityPagePath(city, listing),
    category: listing?.category ?? "all",
    pricing: listing?.pricing ?? "all",
  };
}

/** The same, by slugs (a known city, and an Australia page's slug or null): lib/server/city-pages.ts's per-render key. */
export function cityListingBySlugs(city: CitySlug, listing: ListingSlug | null): CityListing {
  return cityListing(cityFor(city), listing === null ? null : listingPage(listing));
}

/** A city's page for an Australia page, or (no listing) its every-event page, with its words. */
export function cityPage(city: City, listing: ListingPage | null = null): CityPage {
  return { ...cityListing(city, listing), ...cityPageCopy(city, listing ?? EVENTS_PAGE_COPY) };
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

/** What every city page lists, city by city (its every-event page, then each Australia page's, in the tabs' order). */
export function cityListings(): CityListing[] {
  return CITIES.flatMap((city) => [cityListing(city), ...LISTING_PAGES.map((listing) => cityListing(city, listing))]);
}

/** Every city page with its words, in cityListings' order (each worked out now: a bad swap throws). */
export function cityPages(): CityPage[] {
  return CITIES.flatMap((city) => [cityPage(city), ...LISTING_PAGES.map((listing) => cityPage(city, listing))]);
}
