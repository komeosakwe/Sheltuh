import type { MetadataRoute } from "next";
import { LISTING_PAGE_PATHS } from "./listing-pages";
import { absoluteUrl } from "./share-metadata";

/**
 * The sitemap (app/sitemap.ts): the public pages a search engine should know
 * about. Pure functions; the live reads are in lib/server/sitemap.ts.
 *
 * Only pages anyone can open signed out, each at its canonical address: the
 * home page, the listings, the static pages, each Australia page (/art, /free:
 * lib/listing-pages.ts), every published event that hasn't ended, and every
 * approved organiser with a published event. Never an account,
 * dashboard, admin, checkout or emailed-link page (lib/robots.ts keeps those
 * out of crawling too), and never search results or sign-in forms.
 */

/** The static public pages, in the order they're listed. */
export const SITEMAP_STATIC_PATHS = [
  "/",
  "/events",
  "/map",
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

/** An event or organiser page to list: its key in the URL and, when known, when it last changed (ISO 8601). */
export interface SitemapPage {
  key: string;
  lastModified?: string;
}

/** What the sitemap lists besides the static pages. */
export interface SitemapEntries {
  /** Published events that haven't ended, by slug. */
  events: readonly SitemapPage[];
  /** Approved organisers with at least one published event, by id. */
  organisers: readonly SitemapPage[];
  /**
   * The city pages to list (/melbourne, /melbourne/art: lib/city-pages.ts), each one known to have enough
   * upcoming events (lib/server/city-pages.ts indexableCityPaths); none when absent.
   */
  cityPaths?: readonly string[];
}

/**
 * The sitemap's URLs, absolute on `origin` (the configured site origin,
 * NEXT_PUBLIC_SITE_URL). A sitemap may only hold absolute URLs, so without an
 * origin (a deployment with no address of its own configured) it is empty
 * rather than guessed from a request.
 */
export function buildSitemap(origin: string | undefined, entries: SitemapEntries): MetadataRoute.Sitemap {
  if (!origin) return [];
  const page = (path: string, lastModified?: string) => ({
    url: absoluteUrl(path, origin),
    ...(lastModified ? { lastModified } : {}),
  });
  return [
    ...SITEMAP_STATIC_PATHS.map((path) => page(path)),
    ...LISTING_PAGE_PATHS.map((path) => page(path)),
    ...(entries.cityPaths ?? []).map((path) => page(path)),
    ...entries.events.map(({ key, lastModified }) => page(`/events/${encodeURIComponent(key)}`, lastModified)),
    ...entries.organisers.map(({ key, lastModified }) => page(`/organisers/${encodeURIComponent(key)}`, lastModified)),
  ];
}
