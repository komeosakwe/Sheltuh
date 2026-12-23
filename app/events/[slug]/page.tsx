import type { Metadata } from "next";
import { notFound } from "next/navigation";
import EventDetailsView from "@/components/EventDetailsView";
import LiveEventDetails from "@/components/LiveEventDetails";
import { isApiConfigured } from "@/lib/api/client";
import { getEventBySlug } from "@/lib/data";
import { isEventSlug, liveEventMetadata } from "@/lib/server/share-metadata";
import { EVENT_NOT_FOUND_METADATA, eventMetadata, siteOrigin } from "@/lib/share-metadata";

interface EventDetailsPageProps {
  params: Promise<{ slug: string }>;
}

/**
 * Cached for everyone (Incremental Static Regeneration), so a visit doesn't
 * render the page and read the database again: the HTML is the same for every
 * visitor, because live mode's server render is only the link-preview metadata
 * (a published event's public fields) and the client-side shell; the event
 * itself, and everything about the visitor (signed in, going, saved, Who's
 * Going) loads in the browser (components/LiveEventDetails.tsx). A cached page
 * is served for up to 60 seconds (EVENT_PAGE_REVALIDATE_SECONDS,
 * lib/server/deps.ts), then rendered again in the background; a publish, an
 * edit of a published event, an image change or a takedown marks every event
 * page stale at once (Deps.revalidateEventPages). Next needs this value as a
 * literal.
 */
export const revalidate = 60;

/** No event is rendered at build time: each is rendered on its first visit, then cached (ISR for every slug). */
export function generateStaticParams(): { slug: string }[] {
  return [];
}

/**
 * Server-side, so link previews (Open Graph, Twitter/X) and the canonical URL
 * are in the HTML crawlers read, though live mode renders the page itself
 * client-side. Live: a published event's details, read with the page's own
 * visibility rule (lib/server/share-metadata.ts); anything else is the same
 * noindex "not found", and a database error generic metadata, never a 500.
 * Demo: the sample event's, the same way. The preview image is the segment's
 * own opengraph-image / twitter-image (the event's card), which Next only
 * uses when this metadata sets no `images`, so it sets none.
 */
export async function generateMetadata({ params }: EventDetailsPageProps): Promise<Metadata> {
  const { slug } = await params;
  if (isApiConfigured) return liveEventMetadata(slug);
  const event = await getEventBySlug(slug);
  return event ? eventMetadata(event, siteOrigin()) : EVENT_NOT_FOUND_METADATA;
}

export default async function EventDetailsPage({ params }: EventDetailsPageProps) {
  const { slug } = await params;
  // Something that can't be an event's slug (events_slug_check: every real event's matches) is a 404 straight
  // away, never the page's shell: random paths don't each become a cached page.
  if (!isEventSlug(slug)) notFound();

  if (isApiConfigured) {
    // Live mode fetches (and shows loading/error states) client-side —
    // see components/LiveEventDetails.tsx.
    // Keyed, so going from one date of an event to another loads that page afresh.
    return <LiveEventDetails key={slug} slug={slug} />;
  }

  const event = await getEventBySlug(slug);
  if (!event) {
    notFound();
  }
  return <EventDetailsView event={event} demo />;
}
