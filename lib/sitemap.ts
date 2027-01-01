import type { MetadataRoute } from "next";
import { CITY_PAGE_PATHS } from "./city-paths";
import { LISTING_PAGE_PATHS } from "./listing-pages";
import { MARKETING_HREF, marketingPageEnabled } from "./marketing-flag";
import { absoluteUrl } from "./share-metadata";

/**
 * The sitemap (app/sitemap.ts): the public pages a search engine should know
 * about. Pure functions; the live reads are in lib/server/sitemap.ts.
 *
 * Only pages anyone can open signed out, each at its canonical address: the
 * home page, the listings, the static pages, each Australia page (/art, /free:
 * lib/listing-pages.ts) that has upcoming events (an empty one is noindex:
 * lib/server/listing-pages.ts), each city page (/melbourne, /melbourne/art:
 * lib/city-pages.ts) with at least three (lib/server/city-pages.ts), every
 * published event that hasn't ended, and every
 * approved organiser with a published event. Never an account,
 * dashboard, admin, checkout or emailed-link page (lib/robots.ts keeps those
 * out of crawling too), and never search results or sign-in forms.
 */

/**
 * The static public pages, in the order they're listed. Not /map: its HTML is only "Loading…" until its script
 * runs (the map and its events are drawn in the browser), so it's a tool rather than a page to send a search
 * engine to; it stays indexable, as its events are each listed here at their own address. Not the sign-in and
 * utility pages either (/login, /signup, /forgot-password, /verify, /organisers/submit, /swipe): they're
 * `noindex, follow` (NOINDEX_FOLLOW, lib/share-metadata.ts).
 */
export const SITEMAP_STATIC_PATHS = [
  "/",
  "/events",
  "/community",
  "/about",
  "/pricing",
  "/organisers",
  "/organisers/apply",
  "/help",
  "/refunds",
  "/purchase-terms",
  "/terms",
  "/privacy",
] as const;

/**
 * The static pages the sitemap lists: SITEMAP_STATIC_PATHS, with /marketing after /organisers/apply while the
 * marketing page is on (NEXT_PUBLIC_MARKETING_PAGE; off, it's a 404 and never listed).
 */
export function sitemapStaticPaths(): readonly string[] {
  if (!marketingPageEnabled()) return SITEMAP_STATIC_PATHS;
  const at = SITEMAP_STATIC_PATHS.indexOf("/organisers/apply") + 1;
  return [...SITEMAP_STATIC_PATHS.slice(0, at), MARKETING_HREF, ...SITEMAP_STATIC_PATHS.slice(at)];
}

/** An event or organiser page to list: its key in the URL and, when known, when it last changed (ISO 8601). */
export interface SitemapPage {
  key: string;
  lastModified?: string;
}

/** What the sitemap lists besides the static pages. */
export interface SitemapEntries {
  /** Published events that haven't ended, by slug. */
  events: readonly SitemapPage[];
  /** Approved organisers with at least one published event, by their page's address (slug), or id without one. */
  organisers: readonly SitemapPage[];
}

/**
 * The sitemap's URLs, absolute on `origin` (the configured site origin,
 * NEXT_PUBLIC_SITE_URL). A sitemap may only hold absolute URLs, so without an
 * origin (a deployment with no address of its own configured) it is empty
 * rather than guessed from a request. `listingPaths`: the Australia pages to
 * list (those with upcoming events), in LISTING_PAGE_PATHS' order. `cityPaths`:
 * the city pages to list (those with enough upcoming events:
 * lib/server/city-pages.ts), in CITY_PAGE_PATHS' order.
 */
export function buildSitemap(
  origin: string | undefined,
  entries: SitemapEntries,
  listingPaths: readonly string[],
  cityPaths: readonly string[],
): MetadataRoute.Sitemap {
  if (!origin) return [];
  const page = (path: string, lastModified?: string) => ({
    url: absoluteUrl(path, origin),
    ...(lastModified ? { lastModified } : {}),
  });
  return [
    ...sitemapStaticPaths().map((path) => page(path)),
    ...LISTING_PAGE_PATHS.filter((path) => listingPaths.includes(path)).map((path) => page(path)),
    ...CITY_PAGE_PATHS.filter((path) => cityPaths.includes(path)).map((path) => page(path)),
    ...entries.events.map(({ key, lastModified }) => page(`/events/${encodeURIComponent(key)}`, lastModified)),
    ...entries.organisers.map(({ key, lastModified }) => page(`/organisers/${encodeURIComponent(key)}`, lastModified)),
  ];
}
