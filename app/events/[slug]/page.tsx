import type { Metadata } from "next";
import { notFound } from "next/navigation";
import DemoEventDetails from "@/components/DemoEventDetails";
import EventPageTransition from "@/components/events/EventPageTransition";
import LiveEventDetails from "@/components/LiveEventDetails";
import JsonLd from "@/components/seo/JsonLd";
import { isApiConfigured } from "@/lib/api/client";
import { getEventBySlug, getEvents } from "@/lib/data";
import { readDemoEventPage } from "@/lib/demo-event-related";
import { breadcrumbJsonLd, eventBreadcrumb } from "@/lib/event-breadcrumb";
import { eventJsonLd } from "@/lib/event-json-ld";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { readEventCardPath, readLiveEventPage, readLiveEventRelated } from "@/lib/server/event-page";
import { isEventSlug, liveEventMetadata } from "@/lib/server/share-metadata";
import { EVENT_NOT_FOUND_METADATA, eventMetadata, siteOrigin } from "@/lib/share-metadata";

interface EventDetailsPageProps {
  params: Promise<{ slug: string }>;
}

/**
 * Cached for everyone (Incremental Static Regeneration), so a visit doesn't
 * render the page and read the database again: the HTML is the same for every
 * visitor. Live mode's server render is the link-preview metadata and the
 * published event itself, read as GET /api/events/slug/{slug} reads it
 * (lib/server/event-page.ts): its public fields only, so a search engine reads
 * the event in the HTML. Everything about the visitor (signed in, going,
 * saved, Who's Going) still loads in the browser, and so does the event once
 * more, so what's left to buy is as fresh as the API's answer, never this
 * page's copy (components/LiveEventDetails.tsx). A cached page is served for
 * up to 60 seconds (EVENT_PAGE_REVALIDATE_SECONDS, lib/server/deps.ts), then
 * rendered again in the background; a publish, an edit of a published event,
 * an image change or a takedown marks every event page stale at once
 * (Deps.revalidateEventPages). Next needs this value as a literal.
 */
export const revalidate = 60;

/** No event is rendered at build time: each is rendered on its first visit, then cached (ISR for every slug). */
export function generateStaticParams(): { slug: string }[] {
  return [];
}

/**
 * Server-side, so link previews (Open Graph, Twitter/X) and the canonical URL
 * are in the HTML crawlers read. Live: a published event's details, read with
 * the page's own visibility rule (lib/server/share-metadata.ts); anything else is the same
 * noindex "not found", and a database error generic metadata, never a 500.
 * Demo: the sample event's, the same way. The preview image is the segment's
 * own opengraph-image / twitter-image (the event's card), which Next only
 * uses when this metadata sets no `images`, so it sets none. An event whose
 * title another published event shares gets a title naming its place and date.
 */
export async function generateMetadata({ params }: EventDetailsPageProps): Promise<Metadata> {
  const { slug } = await params;
  if (isApiConfigured) return liveEventMetadata(slug);
  const event = await getEventBySlug(slug);
  if (!event) return EVENT_NOT_FOUND_METADATA;
  const title = event.title.trim().toLocaleLowerCase("en-AU");
  const titleShared = (await getEvents()).some((other) => other.id !== event.id && other.title.trim().toLocaleLowerCase("en-AU") === title);
  return eventMetadata({ ...event, titleShared }, siteOrigin());
}

export default async function EventDetailsPage({ params }: EventDetailsPageProps) {
  const { slug } = await params;
  // Something that can't be an event's slug (events_slug_check: every real event's matches) is a 404 straight
  // away, never the page's shell: random paths don't each become a cached page.
  if (!isEventSlug(slug)) notFound();

  if (isApiConfigured) {
    // A published event is rendered here, with its structured data, and loaded again in the browser
    // (components/LiveEventDetails.tsx). No published event with this slug (a draft, in review, rejected,
    // unpublished, or none) is a real 404, with the site's not-found page, before anything streams; it's cached
    // like any render, and a publish marks it stale at once (Deps.revalidateEventPages). A read that failed is
    // the page as it always was: it loads in the browser, which shows the event, "not found" or the error.
    // Keyed, so going from one date of an event to another loads that page afresh.
    const read = await readLiveEventPage(slug);
    if (read.status === "not-found") notFound();
    if (read.status !== "found") {
      return (
        <EventPageTransition>
          <LiveEventDetails key={slug} slug={slug} />
        </EventPageTransition>
      );
    }
    const event = adaptPublicEvent(read.value);
    const origin = siteOrigin();
    // The tab's title as the metadata has it (the same read, React `cache`), which the page keeps once it has
    // loaded; and the rows under the details ("More from", "Similar nearby"), from cached reads shared across
    // pages (lib/server/event-page.ts), so their links are in the HTML too.
    const [{ title }, related, cardImage] = await Promise.all([
      liveEventMetadata(slug),
      readLiveEventRelated(event, read.readAt),
      readEventCardPath(slug),
    ]);
    return (
      <EventPageTransition>
        <JsonLd data={eventJsonLd(event, { origin, now: read.readAt, cardImage })} />
        <JsonLd data={breadcrumbJsonLd(eventBreadcrumb(event), origin)} />
        <LiveEventDetails
          key={slug}
          slug={slug}
          initial={{ event: read.value, renderedAt: read.readAt, related, ...(typeof title === "string" ? { pageTitle: title } : {}) }}
        />
      </EventPageTransition>
    );
  }

  const event = await getEventBySlug(slug);
  if (!event) {
    notFound();
  }
  // The rows and the page read against one clock, which the browser keeps while it takes over this HTML.
  const { related, renderedAt } = await readDemoEventPage(event);
  return (
    <EventPageTransition>
      <DemoEventDetails event={event} related={related} renderedAt={renderedAt} />
    </EventPageTransition>
  );
}
