import { CITY_SLUGS, type CitySlug } from "./city-paths";
import { distanceKm } from "./geo";
import type { StateCode } from "./time-zones";
import type { Coordinates, SheltuhEvent } from "./types";

export type { CitySlug };

/**
 * The cities that have their own listing pages, and which of them an event is in.
 *
 * An event is in a city when its venue pin is within CITY_RADIUS_KM of that city's centre (its GPO), the
 * nearest when two would qualify (none can today: the centres are hundreds of kilometres apart). An event
 * with no pin is in no city. The database stores the same answer in `public.events.city`, a generated
 * column over `private.event_city` (supabase/migrations/20270105000000_event_listing_fields.sql): the slug,
 * the centres and the radius there must stay these (tests/server/event-listing-fields.test.ts checks them
 * against `cityAt`). Changing the rule means a migration that drops and re-adds that column.
 *
 * The slugs and the pages' addresses alone are lib/city-paths.ts, for code that needs only those.
 *
 * Browser-safe: no server or API imports.
 */

/** An event this close to a city's centre, or closer, is in that city (inclusive). /community uses the same radius. */
export const CITY_RADIUS_KM = 25;

export interface City {
  /** The page's address segment and the stored `events.city` value ("melbourne"). */
  slug: CitySlug;
  /** As shown ("Melbourne"). */
  label: string;
  state: StateCode;
  /** The city centre (its GPO), the point the radius is measured from. */
  centre: Coordinates;
  /** The line under a city page's heading, before the category intro. */
  line: string;
}

/** Each city's details, by slug (a Record, so every slug in CITY_SLUGS has them). */
const CITY_DETAILS: Record<CitySlug, Omit<City, "slug">> = {
  melbourne: {
    label: "Melbourne",
    state: "VIC",
    centre: { lat: -37.8136, lng: 144.9631 },
    line: "From Brunswick band rooms to Fitzroy galleries and basements in the CBD.",
  },
  sydney: {
    label: "Sydney",
    state: "NSW",
    centre: { lat: -33.8688, lng: 151.2093 },
    line: "From Marrickville warehouses to Newtown stages and Chippendale galleries.",
  },
  brisbane: {
    label: "Brisbane",
    state: "QLD",
    centre: { lat: -27.4698, lng: 153.0251 },
    line: "From Fortitude Valley venues to West End markets.",
  },
  perth: {
    label: "Perth",
    state: "WA",
    centre: { lat: -31.9523, lng: 115.8613 },
    line: "From nights in Northbridge to galleries and markets in Fremantle.",
  },
};

/** The city with this slug (a known one). */
export function cityFor(slug: CitySlug): City {
  return { slug, ...CITY_DETAILS[slug] };
}

/** The cities with pages, in the order they're shown (CITY_SLUGS'). */
export const CITIES: readonly City[] = CITY_SLUGS.map(cityFor);

/** The city for a slug from the address, or undefined (unknown, or not in its exact lower-case form). */
export function cityBySlug(slug: string): City | undefined {
  return CITIES.find((city) => city.slug === slug);
}

/**
 * The city a venue pin is in: the nearest centre within CITY_RADIUS_KM (ties: the slug, alphabetically), or
 * null when there's no pin or no centre is close enough. Mirrors `private.event_city`.
 */
export function cityAt(lat: number | null | undefined, lng: number | null | undefined): City | null {
  // As the database: not a latitude and longitude (NaN and Infinity fail both tests), no city.
  if (lat == null || lng == null || !(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) return null;
  let best: { city: City; km: number } | null = null;
  for (const city of CITIES) {
    const km = distanceKm(city.centre, { lat, lng });
    if (km > CITY_RADIUS_KM) continue;
    if (!best || km < best.km || (km === best.km && city.slug < best.city.slug)) best = { city, km };
  }
  return best?.city ?? null;
}

/**
 * Whether an event is in the city: its stored city (live), else (the demo's sample events, which have none) the
 * same rule worked out from its venue pin (cityAt).
 */
export function isEventInCity(event: Pick<SheltuhEvent, "city" | "coordinates">, slug: CitySlug): boolean {
  return (event.city ?? cityAt(event.coordinates?.lat, event.coordinates?.lng)?.slug) === slug;
}
