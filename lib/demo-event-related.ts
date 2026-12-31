import { getUpcomingEvents } from "./data";
import { organiserForPage, similarForPage, type EventPageRelated } from "./event-page-related";
import { getSampleOrganiser, sampleOrganiserId } from "./sample-organisers";
import type { SheltuhEvent } from "./types";

/**
 * The demo's event page rows for its server render (lib/event-page-related.ts), from the sample data, as the
 * browser would find them: the sample organiser's other events, and the samples nearby (or, with none near, other upcoming samples).
 */
export async function readDemoEventRelated(event: SheltuhEvent, now: Date): Promise<EventPageRelated> {
  const sample = getSampleOrganiser(sampleOrganiserId(event.organiserName), now);
  return {
    organiser: organiserForPage(
      event,
      sample ? { status: "ready", upcoming: sample.upcoming, followerCount: null, checked: false } : { status: "none" },
      now,
    ),
    similar: similarForPage(event, await getUpcomingEvents(now), now),
  };
}

/**
 * readDemoEventRelated against the render's clock, and that clock (ms since the epoch), which the browser keeps
 * while it takes over the page's HTML (components/DemoEventDetails.tsx), so both renders agree.
 */
export async function readDemoEventPage(event: SheltuhEvent): Promise<{ related: EventPageRelated; renderedAt: number }> {
  const renderedAt = Date.now();
  return { related: await readDemoEventRelated(event, new Date(renderedAt)), renderedAt };
}
