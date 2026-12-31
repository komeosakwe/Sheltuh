import { venueLines } from "./place";
import type { SheltuhEvent } from "./types";

/**
 * An event photo's alt text, for search engines' image results (SEO spec, 31 Dec 2026): "Poster for Neon Static
 * at Warehouse 9". A venue with no real name (only its street address) is "in {suburb}" instead, and with neither
 * it's "Poster for {name}".
 *
 * The city step adds ", {City}" after the venue ("Poster for THREAD IV at Little Homey, Melbourne") once events
 * have a stored city; the event cards take the same function then.
 */
export function posterAlt(event: Pick<SheltuhEvent, "title" | "venueName" | "venueAddress" | "suburb" | "state">): string {
  const title = event.title.trim();
  const { first, named } = venueLines(event);
  if (named) return `Poster for ${title} at ${first}`;
  const suburb = event.suburb.trim();
  return suburb ? `Poster for ${title} in ${suburb}` : `Poster for ${title}`;
}
