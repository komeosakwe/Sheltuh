import { EVENT_ROW_MAX, moreEvents, moreFromOrganiser, similarNearby } from "./similar-events";
import type { SheltuhEvent } from "./types";

/**
 * What an event page shows under its details beyond the event itself ("More from {organiser}", "Similar nearby",
 * and the organiser card's followers), as its server render read it, so those rows and their links are in the
 * page's HTML for a search engine, not only loaded after the first paint. Each part absent: that part loads in the
 * browser, as it always did (components/events/EventOrganiserProvider.tsx, components/events/SimilarNearby.tsx).
 */

/** The organiser's public profile, as far as the page uses it. */
export type EventOrganiserRead =
  /** No public profile to read (a live organiser the API doesn't show: 404), or no sample organiser in the demo. */
  | { status: "none" }
  | {
      status: "ready";
      /**
       * Their upcoming events, soonest first: the profile's whole list as the browser reads it (this one included);
       * from a page's server render, only the cards "More from {organiser}" shows (organiserForPage).
       */
      upcoming: SheltuhEvent[];
      /** Only once it's 10 or more: the API sends null below that. */
      followerCount: number | null;
      /**
       * "✓ Checked": every organiser with a public profile was approved by a person (docs/architecture.md,
       * "Organiser profiles"). Live only: the demo's organisers are made up, so nobody checked them.
       */
      checked: boolean;
    };

/**
 * The row after "More from {organiser}": "Similar nearby" (`nearby`), or when nothing is near, "More events"
 * (`more`: lib/similar-events.ts moreEvents), so the page always leads to other events when there are any.
 */
export interface SimilarRead {
  kind: "nearby" | "more";
  events: SheltuhEvent[];
  /**
   * Nothing more to look through. `nearby`: the row is full (a later page's events start later, so they'd never
   * replace one), or the category had no further page. `more`: the category had no further page (none of its
   * later events can be near, then) and every read it needed succeeded. False: the browser reads on through the
   * category as without this, its cards up meanwhile, and a near event found there turns the row into `nearby`.
   */
  complete: boolean;
}

export interface EventPageRelated {
  organiser?: EventOrganiserRead;
  similar?: SimilarRead;
}

/**
 * The organiser read cut to what the page shows: the cards "More from" has room for (moreFromOrganiser), so the
 * page's HTML doesn't carry a whole profile's list.
 */
export function organiserForPage(event: SheltuhEvent, read: EventOrganiserRead, now: Date): EventOrganiserRead {
  if (read.status !== "ready") return read;
  return { ...read, upcoming: moreFromOrganiser(event, read.upcoming, now) };
}

/**
 * "Similar nearby" from the category's candidates read (`more`: there's a further page), or null when none of them
 * is near.
 */
export function nearbyRow(event: SheltuhEvent, candidates: readonly SheltuhEvent[], more: boolean, now: Date): SimilarRead | null {
  const events = similarNearby(event, candidates, now);
  if (events.length === 0) return null;
  return { kind: "nearby", events, complete: events.length >= EVENT_ROW_MAX || !more };
}

/** Whether the category's own events fill "More events", so no wider read is needed. */
export function categoryFillsMore(event: SheltuhEvent, candidates: readonly SheltuhEvent[], now: Date): boolean {
  return moreEvents(event, candidates, now).length >= EVENT_ROW_MAX;
}

/**
 * "More events" from every candidate read (the category's first, then the wider list's). `complete`: nothing more
 * to look through (SimilarRead.complete).
 */
export function moreRow(event: SheltuhEvent, candidates: readonly SheltuhEvent[], now: Date, complete: boolean): SimilarRead {
  return { kind: "more", events: moreEvents(event, candidates, now), complete };
}

/** The row from the candidates (the demo's: every sample event, all read at once). */
export function similarForPage(event: SheltuhEvent, candidates: readonly SheltuhEvent[], now: Date): SimilarRead {
  return nearbyRow(event, candidates, false, now) ?? moreRow(event, candidates, now, true);
}
