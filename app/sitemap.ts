import type { MetadataRoute } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { isApiConfigured } from "@/lib/api/client";
import { getEvents, getUpcomingEvents } from "@/lib/data";
import { sampleOrganiserId } from "@/lib/sample-organisers";
import { indexableCityPaths } from "@/lib/server/city-pages";
import { getDeps } from "@/lib/server/deps";
import { redactForLog } from "@/lib/server/email-address";
import { indexableListingPaths } from "@/lib/server/listing-pages";
import { readSitemapEntries } from "@/lib/server/sitemap";
import { siteOrigin } from "@/lib/share-metadata";
import { buildSitemap, type SitemapEntries } from "@/lib/sitemap";

/**
 * /sitemap.xml (lib/sitemap.ts): the public pages, the category pages with upcoming events and the city pages with
 * at least three (each on the pages' own cached read: lib/server/listing-pages.ts, lib/server/city-pages.ts), every
 * published event that hasn't ended and the profile of every approved organiser with a published event.
 *
 * Cached for everyone and rebuilt in the background, so crawlers never make it
 * read the database per request. The ceiling is 10 minutes (Next needs the value
 * as a literal), but the category listings below reuse the events feed's cached
 * read (60 seconds, tagged with the feed), and Next lowers the route's lifetime to
 * match: in practice it is rebuilt at most once a minute and right after a
 * publish, so a newly published event is listed within about a minute. One that is unpublished can stay listed as long; its page says
 * "not found" (noindex) at once.
 */
export const revalidate = 600;

/** Demo mode: the sample events that haven't ended, and every sample organiser (each has a profile page). */
async function sampleEntries(): Promise<SitemapEntries> {
  const organisers = new Set((await getEvents()).map((event) => sampleOrganiserId(event.organiserName)));
  return {
    events: (await getUpcomingEvents()).map((event) => ({ key: event.slug })),
    organisers: [...organisers].map((key) => ({ key })),
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  // A category page's read that fails keeps it listed (it is indexed then too); a city page's leaves it out
  // (docs/architecture/event-categories.md, "Listing pages: the read and indexing"). Neither throws.
  if (!isApiConfigured) {
    const [listings, cities, entries] = await Promise.all([indexableListingPaths(), indexableCityPaths(), sampleEntries()]);
    return buildSitemap(origin, entries, listings, cities);
  }
  const listings = indexableListingPaths();
  const cities = indexableCityPaths();
  try {
    const [listingPaths, cityPaths, entries] = await Promise.all([listings, cities, readSitemapEntries(getDeps().db)]);
    return buildSitemap(origin, entries, listingPaths, cityPaths);
  } catch (err) {
    // While the site is running, fail: Next then keeps serving the last sitemap it built and tries again, rather
    // than replacing it with one that has lost every event. A build has no earlier one and must not fail for a
    // database it can't reach: it lists the static pages, and the first rebuild adds the rest.
    if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) throw err;
    console.error("Sitemap built without events:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    return buildSitemap(origin, { events: [], organisers: [] }, await listings, await cities);
  }
}
