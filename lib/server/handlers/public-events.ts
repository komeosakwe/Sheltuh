import { CITIES, cityBySlug } from "@/lib/cities";
import { rateLimitSecret, takeClientLimit, type KeyedLimit } from "../client-limits";
import type { Deps } from "../deps";
import { queryWithExtraPhotos } from "../event-extra-photos";
import { withEventGroupDates, withEventGroups } from "../event-groups";
import { HttpError, okPrivate, okPublic, tooManyRequests, windowSeconds } from "../http";
import { decodeCursor, parseLimit, toPage } from "../pagination";
import { EVENT_DETAIL_SELECT, eventSelectWith, TICKET_LEFT_COLUMN, toPublicEventDetailFromRow, toPublicEventFromRow } from "../records";
import type { Handler } from "../route";
import { listingFieldsReady } from "../listing-fields";
import { queryWithTicketsLeft } from "../ticket-holds";
import { EVENT_CATEGORIES, type EventCategory, type PublicEvent } from "../types";
import { upcomingPageQuery } from "../upcoming-page";
import { GOING_COUNT_THRESHOLD, OPEN as WHOS_GOING_OPEN, SUSPENDED_ATTENDEE } from "./going";

/**
 * The feed (GET /api/events): the same for every caller (no handler here
 * reads a token), so the CDN may share it. Fresh for a minute, then served
 * stale for up to two more while it revalidates; browsers revalidate every
 * time (max-age=0). So a change (a new, edited, sold-out or unpublished
 * event) can take up to about 3 minutes to show: docs/architecture/api/hosting.md, "CDN
 * windows". Checkout and fulfilment always read the database. The items'
 * `goingCount` lags by the same window (the event page's own counts are
 * fresher: going.ts sets no cache header, external-going 15 seconds).
 */
export const PUBLIC_EVENTS_CACHE_CONTROL = "public, max-age=0, s-maxage=60, stale-while-revalidate=120";

/**
 * One event by slug (the event and seat pages): a shorter window than the
 * feed, since the page shows what's left ("Only N left", sold out) and caps
 * the quantity. At most about a minute stale.
 */
export const PUBLIC_EVENT_CACHE_CONTROL = "public, max-age=0, s-maxage=15, stale-while-revalidate=45";

/**
 * The feed's `going_count` column (SQL over `e`): how many people are going,
 * counted exactly as the event's own public count is, or null when there is
 * none to show.
 * - Who's Going open (going.ts OPEN: Sheltüh-ticketed, switched on, not
 *   ended): opted-in members who aren't suspended, as GET /events/{id}/going
 *   (the unique (event_id, user_id) index; social_suspensions by its key).
 * - External and not ended: the "I'm going" taps, as GET
 *   /events/{id}/external-going (private.external_going_state; the table's
 *   (event_id, user_id) primary key).
 * - Anything else (closed, ended): null, and nothing is counted (a CASE
 *   evaluates only the branch it takes).
 * A correlated subquery in the page's one statement, like EVENT_SELECT's own
 * per-event columns: no extra round trip per event or per page. Below
 * GOING_COUNT_THRESHOLD it's dropped in feedItemOf, so the feed never says
 * how few.
 */
const FEED_GOING_COUNT = `case
           when ${WHOS_GOING_OPEN} then (
             select count(*)::int from public.event_attendees a
              where a.event_id = e.id and not ${SUSPENDED_ATTENDEE})
           when e.ticketing_mode = 'external' and e.ends_at > now() then (
             select count(*)::int from private.external_event_going g where g.event_id = e.id)
         end as going_count`;

/** The feed's select: PUBLIC_EVENT_SELECT plus FEED_GOING_COUNT. */
const FEED_EVENT_SELECT = eventSelectWith(`${FEED_GOING_COUNT},\n         ${TICKET_LEFT_COLUMN}`);

/**
 * A feed row's public shape: the event plus `goingCount`, only when there is
 * one to show and it's at least GOING_COUNT_THRESHOLD (absent otherwise:
 * never 0, never a count below the threshold).
 */
function feedItemOf(row: Record<string, unknown>): PublicEvent {
  const event = toPublicEventFromRow(row);
  const count = row.going_count;
  return typeof count === "number" && count >= GOING_COUNT_THRESHOLD ? { ...event, goingCount: count } : event;
}

/**
 * Searches (`q`) per visitor (their keyed IP address, ../client-limits.ts).
 * A search is never shared at the CDN and reads every published event's text,
 * so each one reaches the database. Far above what a person, or a venue's
 * Wi-Fi full of them, types: one search is one to a few requests (its pages).
 */
export const SEARCH_RATE_LIMIT: KeyedLimit = { bucket: "event_search", hits: 120, window: "1 minute" };

/** "YYYY-MM-DD" (already pattern-checked) is a real calendar date: not 2026-02-30. */
function isCalendarDate(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * GET /api/events — public, unauthenticated. Every query here is pinned to
 * status = 'published'; nothing else is reachable through these routes.
 * Nothing reads the caller: 200s are shared at the CDN
 * (PUBLIC_EVENTS_CACHE_CONTROL), except a search (`q`), which is
 * `private, no-store` and limited per visitor (SEARCH_RATE_LIMIT: 429);
 * errors are `private, no-store`. Filters: `category`, `pricing`,
 * `onOrAfter`, `city` (a lib/cities.ts slug), `upcoming`, `recent`, `q`.
 */
export const listPublicEvents: Handler = async (req, _params, deps) => {
  const { db } = deps;
  const qs = new URL(req.url).searchParams;
  const where = [`e.status = 'published'`];
  const params: unknown[] = [];

  const category = qs.get("category");
  if (category) {
    if (!EVENT_CATEGORIES.includes(category as EventCategory)) {
      throw new HttpError(400, `category must be one of: ${EVENT_CATEGORIES.join(", ")}`);
    }
    params.push(category);
    // Compared as text, so a value the database's enum doesn't have yet (a
    // category whose migration hasn't run) matches nothing instead of failing the cast.
    where.push(`e.category::text = $${params.length}`);
  }

  // One of the city pages' cities (lib/cities.ts), exactly as its slug; anything else is a 400. events.city is
  // generated from the venue pin (20270105000000_event_listing_fields.sql), and events_city_starts_idx (city,
  // starts_at, id) where published serves this filter in the feed's order. Before that migration no event is in
  // a city: the page is empty (checked below, after the other parameters).
  const cityParam = qs.get("city");
  if (cityParam !== null && cityParam !== "") {
    const city = cityBySlug(cityParam);
    if (!city) throw new HttpError(400, `city must be one of: ${CITIES.map((c) => c.slug).join(", ")}`);
    params.push(city.slug);
    where.push(`e.city = $${params.length}`);
  }

  const pricing = qs.get("pricing");
  if (pricing) {
    if (pricing !== "free" && pricing !== "paid") throw new HttpError(400, "pricing must be 'free' or 'paid'.");
    // An event with no ticket types yet is neither: is_free is false for it
    // (private.replace_ticket_types), and it has no paid ticket type either.
    // The paid check is an index lookup on ticket_types' (event_id, id) key.
    where.push(
      pricing === "free"
        ? "e.is_free"
        : "exists (select 1 from public.ticket_types t where t.event_id = e.id and t.price_cents > 0)",
    );
  }

  // Events starting on or after the date in their own zone. The local date
  // can't use an index, so a coarse bound a day earlier on starts_at itself
  // (no Australian zone is a day or more ahead of UTC) lets
  // events_status_starts_idx skip what's long gone; the exact test follows.
  const onOrAfter = qs.get("onOrAfter");
  if (onOrAfter) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(onOrAfter)) throw new HttpError(400, "onOrAfter must be formatted YYYY-MM-DD.");
    if (!isCalendarDate(onOrAfter)) throw new HttpError(400, "onOrAfter is not a valid date.");
    params.push(onOrAfter);
    const n = params.length;
    where.push(
      `e.starts_at >= (($${n}::date - 1)::timestamp at time zone 'UTC')`,
      `(e.starts_at at time zone e.time_zone)::date >= $${n}::date`,
    );
  }

  // Only events that haven't ended yet (in progress included). The order
  // below is already soonest first, so the offset cursor stays consistent:
  // each page re-applies the same filter and order. An event that ends
  // between two page loads drops out and shifts later rows up by one, as any
  // change to the feed does with an offset cursor. Absent, empty, 0 or false
  // means every published event (the original behaviour); anything else is a
  // 400. The page's ids come first (upcomingPageQuery: in progress through
  // events_status_ends_idx, not started through events_status_starts_idx).
  const upcomingParam = qs.get("upcoming");
  let upcoming = false;
  if (upcomingParam !== null && upcomingParam !== "") {
    if (upcomingParam === "1" || upcomingParam === "true") upcoming = true;
    else if (upcomingParam !== "0" && upcomingParam !== "false") throw new HttpError(400, "upcoming must be 1 or 0.");
  }

  // `recent`: with upcoming=1, also events that ended within RECENT_EVENT_DAYS,
  // after every upcoming one, most recently ended first ("1"/"true"); "only"
  // lists just those (the home's "Recently on"). They are still published
  // events: nothing can be bought for them (orders_not_ended). Additive: absent
  // or 0/false changes nothing; it needs upcoming=1, else 400.
  const recentParam = qs.get("recent");
  let recent: "include" | "only" | undefined;
  if (recentParam !== null && recentParam !== "") {
    if (recentParam === "1" || recentParam === "true") recent = "include";
    else if (recentParam === "only") recent = "only";
    else if (recentParam !== "0" && recentParam !== "false") throw new HttpError(400, "recent must be 1, only or 0.");
    if (recent && !upcoming) throw new HttpError(400, "recent needs upcoming=1.");
  }

  // Free-text search over title, venue, suburb, organiser and description.
  // LIKE wildcards in the user's text are escaped so they match literally.
  const q = qs.get("q")?.trim().slice(0, 100);
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const n = params.length;
    where.push(
      `(e.title ilike $${n} or e.venue_name ilike $${n} or e.suburb ilike $${n}
        or o.display_name ilike $${n} or e.description ilike $${n})`,
    );
  }

  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  params.push(limit + 1, offset);

  // Last, so a request refused for its parameters doesn't count.
  if (q) {
    const secret = rateLimitSecret(deps, "the event search's rate limit was skipped");
    if (!(await takeClientLimit(req, deps, secret, SEARCH_RATE_LIMIT, null))) {
      throw tooManyRequests("That's a lot of searches. Wait a minute, then try again.", windowSeconds(SEARCH_RATE_LIMIT.window));
    }
  }

  if (cityParam && !(await listingFieldsReady(db))) {
    const empty = { items: [] as PublicEvent[] };
    return qs.get("q") ? okPrivate(empty) : okPublic(empty, PUBLIC_EVENTS_CACHE_CONTROL);
  }

  const limitParam = `$${params.length - 1}`;
  const offsetParam = `$${params.length}`;
  const rows = await queryWithTicketsLeft(
    db,
    upcoming
      ? upcomingPageQuery(FEED_EVENT_SELECT, where, limitParam, offsetParam, { recent })
      : `${FEED_EVENT_SELECT} where ${where.join(" and ")}
         order by e.starts_at, e.id limit ${limitParam} offset ${offsetParam}`,
    params,
  );
  // One statement for the page, its going counts included (FEED_GOING_COUNT), and one for its events' other dates.
  const feed = toPage(rows.map(feedItemOf), offset, limit);
  const page = { ...feed, items: await withEventGroups(feed.items, req, deps) };
  // A search is never shared: a CDN copy under `?q=…` would tell anyone who
  // asks for the same URL (Age, x-vercel-cache) that someone searched for
  // that term a moment ago. Any non-empty `q` counts, blank-after-trim too.
  if (qs.get("q")) return okPrivate(page);
  return okPublic(page, PUBLIC_EVENTS_CACHE_CONTROL);
};

/**
 * A published event by its slug, in the public single-event shape, or null
 * for anything else (unknown, a draft, in review, rejected, unpublished). The
 * one read behind GET /api/events/slug/[slug] and the event page's own server
 * render (lib/server/event-page.ts), so both show the same event under the
 * same rule. Nothing about the caller is read. `req` only names the request
 * if the other dates can't be read (withEventGroupDates).
 */
export async function readPublicEventBySlug(slug: string, req: Request, deps: Pick<Deps, "db" | "defer">): Promise<PublicEvent | null> {
  // The one public read that also carries the Organiser card's extras (the
  // organiser's website, social links and a bio excerpt, for an approved
  // organiser only) and the extra photos; lists don't.
  const [row] = await queryWithTicketsLeft(
    deps.db,
    `${EVENT_DETAIL_SELECT} where e.slug = $1 and e.status = 'published'`,
    [slug],
    (sql, params) => queryWithExtraPhotos(deps.db, sql, params),
  );
  if (!row) return null;
  return withEventGroupDates(toPublicEventDetailFromRow(row), req, deps);
}

/**
 * GET /api/events/slug/[slug] — public; a slug that's been unpublished is a
 * 404 (never cached, so a newly published event shows at once). A 200 is
 * shared at the CDN (PUBLIC_EVENT_CACHE_CONTROL).
 */
export const getPublicEventBySlug: Handler<{ slug: string }> = async (req, { slug }, deps) => {
  const event = await readPublicEventBySlug(slug, req, deps);
  if (!event) throw new HttpError(404, "Event not found.");
  return okPublic(event, PUBLIC_EVENT_CACHE_CONTROL);
};
