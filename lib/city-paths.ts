import { LISTING_PAGES, type ListingSlug } from "./listing-pages";

/**
 * The city pages' addresses (/melbourne, /melbourne/art: lib/city-pages.ts), from the slugs alone: what the header
 * (components/Nav.tsx), the analytics allowlist (lib/google-tag.ts), the sitemap's order (lib/sitemap.ts) and every
 * API route's cache refresh (lib/server/deps.ts) need, without the cities' centres and distance maths
 * (lib/cities.ts, lib/geo.ts) or the pages' words, which are worked out only when a page is (lib/city-pages.ts
 * cityPage). Nothing here can throw at load.
 *
 * Browser-safe: no server or API imports.
 */

/** The cities with pages, in the order they're shown (lib/cities.ts CITIES has one entry for each, in this order). */
export const CITY_SLUGS = ["melbourne", "sydney", "brisbane", "perth"] as const;

export type CitySlug = (typeof CITY_SLUGS)[number];

/** The address of a city's page for an Australia page ("/melbourne/art"), or its every-event page ("/melbourne"). */
export function cityPagePath(city: CitySlug | { slug: CitySlug }, listing?: { slug: ListingSlug } | null): string {
  const slug = typeof city === "string" ? city : city.slug;
  return listing ? `/${slug}/${listing.slug}` : `/${slug}`;
}

/** Every city page's address, city by city: its every-event page, then each Australia page's, in the tabs' order. */
export const CITY_PAGE_PATHS: readonly string[] = CITY_SLUGS.flatMap((city) => [
  cityPagePath(city),
  ...LISTING_PAGES.map((listing) => cityPagePath(city, listing)),
]);

/** The city routes, as revalidatePath takes them with "page" (Deps.revalidateEventPages). */
export const CITY_ROUTES: readonly string[] = CITY_SLUGS.flatMap((city) => [`/${city}`, `/${city}/[category]`]);

/** app/{city}/[category]'s generateStaticParams: one per Australia page, Free included. */
export const CITY_CATEGORY_PARAMS: readonly { category: string }[] = LISTING_PAGES.map((page) => ({ category: page.slug }));
