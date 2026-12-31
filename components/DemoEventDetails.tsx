"use client";

import EventDetailsView from "@/components/EventDetailsView";
import type { EventPageRelated } from "@/lib/event-page-related";
import type { SheltuhEvent } from "@/lib/types";
import { useHydrating } from "@/lib/use-hydrating";

/**
 * A sample event's page in the demo (app/events/[slug]/page.tsx), as the live page renders a published one
 * (components/LiveEventDetails.tsx): while the server's HTML is taken over, it's read against the clock the server
 * rendered it and its rows (`related`) with, so they match on hydrating whatever the HTML's age; straight after,
 * against the real one.
 */
export default function DemoEventDetails({
  event,
  related,
  renderedAt,
}: {
  event: SheltuhEvent;
  related: EventPageRelated;
  /** When the server rendered the page and read `related`, in ms since the epoch. */
  renderedAt: number;
}) {
  const hydrating = useHydrating();
  return <EventDetailsView event={event} demo related={related} now={hydrating ? renderedAt : undefined} />;
}
