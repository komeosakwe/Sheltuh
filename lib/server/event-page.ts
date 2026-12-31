import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { PublicEvent } from "@/lib/api/public-events";
import type { PublicOrganiserProfile } from "@/lib/api/types";
import {
  categoryFillsMore,
  moreRow,
  nearbyRow,
  organiserForPage,
  type EventOrganiserRead,
  type EventPageRelated,
  type SimilarRead,
} from "@/lib/event-page-related";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { eventCardPath } from "@/lib/share-card";
import { isOfferedEventCategory, type SheltuhEvent } from "@/lib/types";
import { EVENTS_FEED_TAG, getDeps, type Deps } from "./deps";
import { redactForLog } from "./email-address";
import { FEED_CACHE_SECONDS, FEED_CACHE_VERSION, readLiveEventsPage } from "./events-page";
import { readPublicEventBySlug } from "./handlers/public-events";
import { readPublicOrganiserProfile } from "./handlers/public-organisers";
import { isEventSlug, readPublicEventShare } from "./share-metadata";

/**
 * Live mode's server-side reads for the public pages' own HTML
 * (/events/[slug] and /organisers/[organiserId]), so a search engine reads the
 * event or the profile without running the page's script. Each is the read
 * behind the page's own API route, under the same rule:
 *
 *   - an event: readPublicEventBySlug, as GET /api/events/slug/{slug}
 *     (`slug = $1 and status = 'published'`);
 *   - an organiser: readPublicOrganiserProfile, as
 *     GET /api/organisers/{id}/profile (`status = 'approved'`).
 *
 * So the HTML holds exactly what that route answers to anyone, signed in or
 * not: nothing about the visitor, no attendee, buyer or contact details. The
 * page then loads the same route in the browser as before (what's left to buy
 * is as fresh as that answer, never the cached HTML's).
 *
 * A read that fails (a database error, or no database configured) is
 * `unavailable`, logged without details: the page then renders as it did
 * before these reads, loading in the browser, never a 500.
 */

/** What a page's server render got: the public answer, that there is none to show, or that it couldn't be read. */
export type PageRead<T> =
  | { status: "found"; value: T; /** When it was read (ms since the epoch): the clock the HTML was rendered against. */ readAt: number }
  | { status: "not-found" }
  | { status: "unavailable" };

/** What the reads need from the outside world. */
export type PageReadDeps = Pick<Deps, "db" | "defer">;

/** The value as the API route sends it (JSON): plain data a client component can take as a prop, nothing else. */
function asSent<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Names the read if part of it has to be reported (lib/server/event-groups.ts): the page's own path, no host. */
function pageRequest(path: string): Request {
  return new Request(new URL(path, "http://page.invalid"));
}

async function readPage<T>(
  what: string,
  deps: () => PageReadDeps,
  read: (deps: PageReadDeps) => Promise<T | null>,
): Promise<PageRead<T>> {
  try {
    const value = await read(deps());
    return value === null ? { status: "not-found" } : { status: "found", value: asSent(value), readAt: Date.now() };
  } catch (err) {
    console.error(`${what} page rendered without its content:`, redactForLog(err instanceof Error ? err.message : "unknown error"));
    return { status: "unavailable" };
  }
}

/** A published event for its page's server render (anything else: `not-found`, with no query for a slug no event can have). */
export async function readEventPage(slug: string, deps: () => PageReadDeps = getDeps): Promise<PageRead<PublicEvent>> {
  if (!isEventSlug(slug)) return { status: "not-found" };
  return readPage("Event", deps, (d) => readPublicEventBySlug(slug, pageRequest(`/events/${slug}`), d));
}

/** An approved organiser's public profile for its page's server render (anything else: `not-found`). */
export async function readOrganiserPage(
  organiserId: string,
  deps: () => PageReadDeps = getDeps,
): Promise<PageRead<PublicOrganiserProfile>> {
  return readPage("Organiser", deps, (d) =>
    readPublicOrganiserProfile(organiserId, pageRequest(`/organisers/${encodeURIComponent(organiserId)}`), d),
  );
}

/** readEventPage, once per server render (React `cache`). */
export const readLiveEventPage = cache((slug: string) => readEventPage(slug));

/** readOrganiserPage, once per server render (React `cache`). */
export const readLiveOrganiserPage = cache((organiserId: string) => readOrganiserPage(organiserId));

/**
 * An organiser's public profile for an event page's rows, shared by all their events' pages: cached per organiser
 * for FEED_CACHE_SECONDS (as the API's answer is at the CDN), and dropped at once with the feed's copies on a
 * publish, an edit of a published event, an image change or a takedown (Deps.revalidateEventPages). A read that
 * throws isn't cached.
 */
const cachedOrganiserProfile = unstable_cache(
  (organiserId: string) =>
    readPublicOrganiserProfile(organiserId, pageRequest(`/organisers/${encodeURIComponent(organiserId)}`), getDeps()),
  ["event-page-organiser", FEED_CACHE_VERSION],
  { revalidate: FEED_CACHE_SECONDS, tags: [EVENTS_FEED_TAG] },
);

async function readOrganiserRow(organiserId: string | undefined): Promise<EventOrganiserRead | undefined> {
  if (!organiserId) return undefined;
  try {
    const profile = await cachedOrganiserProfile(organiserId);
    if (!profile) return { status: "none" };
    return {
      status: "ready",
      upcoming: profile.upcomingEvents.map(adaptPublicEvent),
      followerCount: typeof profile.followerCount === "number" ? profile.followerCount : null,
      checked: true,
    };
  } catch (err) {
    console.error("Event page rendered without its organiser's events:", redactForLog(err instanceof Error ? err.message : "unknown error"));
    return undefined;
  }
}

/**
 * "Similar nearby" from the category's cached first page (the one its Australia page shows). With none near,
 * "More events": the category's others, topped up from /events' cached first page when they don't fill the row.
 * Undefined when the category's page couldn't be read (the browser then reads it).
 */
async function readSimilarRow(event: SheltuhEvent, now: Date): Promise<SimilarRead | undefined> {
  let candidates: SheltuhEvent[] = [];
  if (isOfferedEventCategory(event.category)) {
    const page = await readLiveEventsPage(event.category, "all", true);
    if (!page) return undefined;
    candidates = page.items.map(adaptPublicEvent);
    const near = nearbyRow(event, candidates, Boolean(page.nextCursor), now);
    if (near) return near;
    if (categoryFillsMore(event, candidates, now)) return moreRow(event, candidates, now);
  }
  const all = await readLiveEventsPage("all", "all");
  const row = moreRow(event, [...candidates, ...(all?.items.map(adaptPublicEvent) ?? [])], now);
  // Nothing found because the wider read failed: the browser reads it instead.
  return row.events.length === 0 && !all ? undefined : row;
}

/**
 * The rows under a published event's details for its page's server render (lib/event-page-related.ts), read
 * against `now` (the render's clock). Both reads are cached copies shared across pages (the organiser's profile,
 * and the category's first page, which its Australia page reads too), run side by side. Whatever couldn't be read
 * is left out, and loads in the browser as before.
 */
export async function readLiveEventRelated(event: SheltuhEvent, now: number): Promise<EventPageRelated> {
  const at = new Date(now);
  const [organiser, similar] = await Promise.all([readOrganiserRow(event.organiserId), readSimilarRow(event, at)]);
  return {
    ...(organiser ? { organiser: organiserForPage(event, organiser, at) } : {}),
    ...(similar ? { similar } : {}),
  };
}

/**
 * The path of a published event's link-preview card, for its structured data's images: from the share read the
 * page's metadata has already made this render (React `cache`), so no further query. Undefined when it can't be
 * read (the structured data then lists the photos only).
 */
export async function readEventCardPath(slug: string): Promise<string | undefined> {
  try {
    const share = await readPublicEventShare(getDeps().db, slug);
    return share ? eventCardPath(slug, share) : undefined;
  } catch {
    // The metadata's own read of the same row has logged it.
    return undefined;
  }
}
