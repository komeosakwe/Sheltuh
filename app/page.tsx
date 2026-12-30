import type { Metadata, ResolvingMetadata } from "next";
import Home from "@/components/home/Home";
import JsonLd from "@/components/seo/JsonLd";
import { isApiConfigured } from "@/lib/api/client";
import { readLiveHomePage } from "@/lib/server/home-page";
import { inheritedShareImages, pageShareMetadata, SITE_NAME, siteOrigin } from "@/lib/share-metadata";
import { siteJsonLd } from "@/lib/site-json-ld";

/** The site's own title and description (app/layout.tsx), plus the home's canonical URL and link preview. */
export async function generateMetadata(_props: PageProps<"/">, parent: ResolvingMetadata): Promise<Metadata> {
  const resolved = await parent;
  return pageShareMetadata(
    {
      title: resolved.title?.absolute || SITE_NAME,
      description: resolved.description ?? "",
      path: "/",
    },
    siteOrigin(),
    await inheritedShareImages(Promise.resolve(resolved)),
  );
}

/**
 * Cached for everyone (Incremental Static Regeneration), as an event's page is (app/events/[slug]/page.tsx): the
 * HTML is the same for every visitor. Live mode's server render holds the first screen's events (the banner's
 * featured events, This weekend, All events), read as the public API answers them (lib/server/home-page.ts), so
 * they paint with the HTML instead of after the script has run and asked for them. Everything about the visitor
 * still loads in the browser, and so do the events once more (components/home/HomeEventsProvider.tsx). A cached
 * page is served for up to 60 seconds, then rendered again in the background; a publish, an edit of a published
 * event, an image change or a takedown marks it stale at once (Deps.revalidateEventPages). Next needs this value
 * as a literal. The demo has no server read: its page is the sample data, as before.
 */
export const revalidate = 60;

export default async function DiscoverPage() {
  return (
    <>
      {/* Who runs the site, for search engines (lib/site-json-ld.ts). */}
      <JsonLd data={siteJsonLd(siteOrigin())} />
      <Home initial={isApiConfigured ? await readLiveHomePage() : null} />
    </>
  );
}
