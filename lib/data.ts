import type { PricingFilter } from "./event-filter-params";
import { isFreeEvent } from "./pricing";
import { byRecentlyEnded, isRecentlyEnded } from "./recent-events";
import { EVENT_CATEGORIES, type EventCategory, type SheltuhEvent } from "./types";
import { sampleEvents } from "./sample-events";

// Moved to lib/pricing.ts (shared with the native app); re-exported, so callers are unchanged.
export { isFreeEvent } from "./pricing";

/**
 * Data-access layer over event data. Every function is async and returns
 * plain data so this module can later be swapped for real API calls without
 * touching the screens that consume it.
 */

export async function getEvents(): Promise<SheltuhEvent[]> {
  return sampleEvents;
}

export async function getEventBySlug(slug: string): Promise<SheltuhEvent | undefined> {
  return sampleEvents.find((event) => event.slug === slug);
}

export function getEventCategories(): { value: EventCategory; label: string }[] {
  return EVENT_CATEGORIES;
}

/**
 * At least one ticket type costs money (same rule as the API's
 * `pricing=paid`). Never an external event: its price isn't known.
 */
export function isPaidEvent(event: SheltuhEvent): boolean {
  if (event.ticketingMode === "external") return false;
  return event.ticketTypes.some((ticket) => ticket.priceCents > 0);
}

/**
 * Whether `event` passes the Price filter (the demo feed's, and an Australia page's: /free). An event with no
 * ticket types yet is neither free nor paid.
 */
export function matchesPriceFilter(event: SheltuhEvent, pricing: PricingFilter): boolean {
  if (pricing === "all") return true;
  return pricing === "free" ? isFreeEvent(event) : isPaidEvent(event);
}

/**
 * Hasn't ended yet (in progress included), the API's `upcoming=1` rule. An
 * event without an end time counts as ended once it starts.
 */
export function isUpcomingEvent(event: SheltuhEvent, now: Date): boolean {
  return Date.parse(event.endsAt ?? event.startsAt) > now.getTime();
}

/** The demo events that haven't ended yet, as `GET /api/events?upcoming=1` would list them. */
export async function getUpcomingEvents(now: Date = new Date()): Promise<SheltuhEvent[]> {
  return (await getEvents()).filter((event) => isUpcomingEvent(event, now));
}

/**
 * The demo feed (/events): the events that haven't ended, soonest first, then
 * those that ended in the last 14 days, most recently ended first, as
 * `GET /api/events?upcoming=1&recent=1` lists them.
 */
export async function getFeedEvents(now: Date = new Date()): Promise<SheltuhEvent[]> {
  const all = await getEvents();
  const upcoming = all.filter((event) => isUpcomingEvent(event, now)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return [...upcoming, ...all.filter((event) => isRecentlyEnded(event, now)).sort(byRecentlyEnded)];
}
