import type { MetadataRoute } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { isApiConfigured } from "@/lib/api/client";
import { getEvents, getUpcomingEvents } from "@/lib/data";
import { sampleOrganiserId } from "@/lib/sample-organisers";
import { indexableCityPaths } from "@/lib/server/city-pages";
import { getDeps } from "@/lib/server/deps";
import { redactForLog } from "@/lib/server/email-address";
import { readSitemapEntries } from "@/lib/server/sitemap";
import { siteOrigin } from "@/lib/share-metadata";
import { buildSitemap, type SitemapEntries } from "@/lib/sitemap";

/**
 * /sitemap.xml (lib/sitemap.ts): the public pages, the category pages, every published event that
 * hasn't ended and the profile of every approved organiser with a published event. The city pages with at least
 * three upcoming events too, on the pages' own cached reads (lib/server/city-pages.ts).
 *
 * Cached for everyone and rebuilt in the background at most every 10 minutes
 * (Next needs the value as a literal), so crawlers never make it read the
 * database per request, and a newly published event is listed within about
 * that long. One that is unpublished can stay listed as long; its page says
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
  // indexableCityPaths never throws: a city page whose read fails is left out (lib/server/city-pages.ts).
  if (!isApiConfigured) return buildSitemap(origin, { ...(await sampleEntries()), cityPaths: await indexableCityPaths() });
  try {
    const entries = await readSitemapEntries(getDeps().db);
    return buildSitemap(origin, { ...entries, cityPaths: await indexableCityPaths() });
  } catch (err) {
    // While the site is running, fail: Next then keeps serving the last sitemap it built and tries again, rather
    // than replacing it with one that has lost every event. A build has no earlier one and must not fail for a
    // database it can't reach: it lists the static pages, and the first rebuild adds the rest.
    if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) throw err;
    console.error("Sitemap built without events:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    return buildSitemap(origin, { events: [], organisers: [] });
  }
}
