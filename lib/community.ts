import { isApiConfigured } from "@/lib/api/client";
import { listPublicEvents } from "@/lib/api/public-events";
import { getUpcomingEvents, isUpcomingEvent } from "@/lib/data";
import { CITY_RADIUS_KM, cityBySlug, type CitySlug } from "@/lib/cities";
import { categoryLabel } from "@/lib/event-card";
import { onePerGroup } from "@/lib/event-group";
import { distanceKm } from "@/lib/geo";
import { bySoonest } from "@/lib/home-sections";
import { adaptPublicEvent } from "@/lib/live/adapt";
import type { StateCode } from "@/lib/time-zones";
import type { Coordinates, SheltuhEvent } from "@/lib/types";

/**
 * /community's data (redesign PR 3), from what is real: the upcoming events, and how many of them
 * are in each city. No members, scenes or follows: those wait for Batch 3.
 */

/** Live: the page size (the server's maximum). */
export const COMMUNITY_PAGE_LIMIT = 50;
/** Live: at most this many pages are read, so a busy site can't fan out unbounded. */
export const COMMUNITY_MAX_PAGES = 4;

export interface CommunityFeed {
  /** Upcoming events, soonest first. */
  events: SheltuhEvent[];
  /** Every upcoming event was read (demo: always; live: the last page had no next cursor), so counts are whole. */
  complete: boolean;
}

/**
 * Every upcoming event, soonest first. Live: pages of the public list, following the cursor up to
 * COMMUNITY_MAX_PAGES; demo: the sample events. Events that have ended by `now` are dropped.
 */
export async function loadCommunityEvents(now: Date): Promise<CommunityFeed> {
  const notEnded = (event: SheltuhEvent) => isUpcomingEvent(event, now);
  if (!isApiConfigured) return { events: (await getUpcomingEvents(now)).filter(notEnded).sort(bySoonest), complete: true };
  const byId = new Map<string, SheltuhEvent>();
  let cursor: string | undefined;
  for (let page = 0; page < COMMUNITY_MAX_PAGES; page += 1) {
    const result = await listPublicEvents({ upcoming: true, limit: COMMUNITY_PAGE_LIMIT, cursor });
    for (const item of result.items) if (!byId.has(item.eventId)) byId.set(item.eventId, adaptPublicEvent(item));
    cursor = result.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return { events: [...byId.values()].filter(notEnded).sort(bySoonest), complete: !cursor };
}

export interface CommunityCity {
  /** As shown, and as stored for Nearby ("Melbourne"). */
  name: string;
  state: StateCode;
  /** The city centre (its GPO), for the distance test. */
  centre: Coordinates;
}

/** A city with a listing page (lib/cities.ts), with its centre from there, so the two can't drift. */
function pageCity(slug: CitySlug): CommunityCity {
  const city = cityBySlug(slug);
  if (!city) throw new Error(`lib/community.ts: no city ${slug} in lib/cities.ts`);
  return { name: city.label, state: city.state, centre: city.centre };
}

/** The proposal's Scenes by city, in its order. Adelaide has no listing page (yet), so its centre is here. */
export const COMMUNITY_CITIES: readonly CommunityCity[] = [
  pageCity("melbourne"),
  pageCity("sydney"),
  pageCity("brisbane"),
  pageCity("perth"),
  { name: "Adelaide", state: "SA", centre: { lat: -34.9285, lng: 138.6007 } },
];

/** A city's line lists at most this many of its categories. */
const CITY_CATEGORIES_MAX = 3;

export interface CityScene {
  city: CommunityCity;
  /** The city's upcoming events, soonest first, one with several dates there once. */
  events: SheltuhEvent[];
  /** Their categories' labels, most events first (ties: the label), at most three. */
  categories: string[];
}

export interface CityScenes {
  scenes: CityScene[];
  /** Every event could be placed: only then is a city's count the whole number. */
  allPlaced: boolean;
}

/**
 * Each city's upcoming events: those whose position (`positionOf`: the venue's pin, else its
 * suburb's centre) is within CITY_RADIUS_KM (lib/cities.ts: 25 km, the city pages' rule, and
 * the radius Nearby frames around a place) of the city's centre. An event that can't be placed
 * counts nowhere, and `allPlaced` says whether any couldn't. Pure.
 */
export function cityScenes(
  events: readonly SheltuhEvent[],
  positionOf: (event: SheltuhEvent) => Coordinates | null,
  now: Date = new Date(),
): CityScenes {
  const placed = events.map((event) => ({ event, position: positionOf(event) }));
  const scenes = COMMUNITY_CITIES.map((city) => {
    const near = onePerGroup(
      placed
        .filter(({ position }) => position !== null && distanceKm(city.centre, position) <= CITY_RADIUS_KM)
        .map(({ event }) => event)
        .sort(bySoonest),
      now,
    );
    const tally = new Map<string, number>();
    for (const event of near) tally.set(categoryLabel(event), (tally.get(categoryLabel(event)) ?? 0) + 1);
    const categories = [...tally]
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .slice(0, CITY_CATEGORIES_MAX)
      .map(([label]) => label);
    return { city, events: near, categories };
  });
  return { scenes, allPlaced: placed.every(({ position }) => position !== null) };
}
