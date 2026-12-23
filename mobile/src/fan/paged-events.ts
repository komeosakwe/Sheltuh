import { RequestAbortedError, type ApiClient } from "~/api/client";
import { listUpcomingEvents, type EventListParams } from "~/api/events";
import type { SheltuhEvent } from "~/shared";

/**
 * Reading `GET /events?upcoming=1` page by page (events under way first, then by soonest start; `nextCursor` is
 * an offset). Pure apart from the API call: no React. The offset shifts when the list changes between two page
 * loads: an event that ends moves later ones up (one is skipped, which a pull to refresh recovers), and one that is
 * published, or moved to start sooner, pushes them down (one is read again), so pages are de-duplicated by id.
 * With an on-device check (a When window, Under A$25), pages are bigger and one load reads on until it has a
 * page's worth of cards (the dates of one event share a card: lib/event-group.ts), the window is over, or MAX_PAGES_PER_LOAD pages have been read (then the screen offers
 * Load more rather than scrolling on by itself). Without one, a page that holds only other dates of events already
 * read adds no card, and a list that doesn't grow never asks for more: the load reads on past it, to the same limit.
 */

export const PAGE_SIZE = 20;
export const CHECKED_PAGE_SIZE = 50;
export const MAX_PAGES_PER_LOAD = 4;

export interface PagedQuery {
  /** What the API filters itself (never `cursor` or `limit`: the pager sets those). */
  params: Omit<EventListParams, "cursor" | "limit">;
  /** What only the phone can check. */
  predicate?: (event: SheltuhEvent) => boolean;
  /**
   * The window's latest end in any zone (ms): once an event starts after it, so do all later ones (the order is by
   * start), and the read is over.
   */
  windowEnd?: number;
  /**
   * An order the API doesn't have (nearest, most going): one load then reads as many pages as it may, however many
   * match, so the list starts with the best of what's coming rather than the best of the next 20.
   */
  order?: (a: SheltuhEvent, b: SheltuhEvent) => number;
}

/** Where a read carries on from. */
export interface PagerPosition {
  cursor: string | null;
  /** Every event id read so far, matching or not. */
  seen: ReadonlySet<string>;
  /** The cards read so far (cardKey), of matching events. */
  cards: ReadonlySet<string>;
}

/** What makes a card its own: the event, or the group its dates share. */
const cardKey = ({ id, group }: Pick<SheltuhEvent, "id" | "group">) => (group ? `group:${group.id}` : id);

export const START: PagerPosition = { cursor: null, seen: new Set(), cards: new Set() };

export interface PagerLoad {
  /** This load's matching events, new ones only, in order. */
  events: SheltuhEvent[];
  /** Every event this load read (matching or not), for the event cache. */
  read: SheltuhEvent[];
  position: PagerPosition;
  /** Nothing more to read. */
  done: boolean;
  /** Stopped at MAX_PAGES_PER_LOAD with too few cards: offer Load more instead of reading on by itself. */
  capped: boolean;
}

/** One load: from `from`, as many pages as the rules above allow. Rejects as the API does (or on `signal`). */
export async function loadEventPages(
  api: ApiClient,
  query: PagedQuery,
  from: PagerPosition,
  signal?: AbortSignal,
): Promise<PagerLoad> {
  const checked = query.predicate !== undefined || query.windowEnd !== undefined || query.order !== undefined;
  const limit = checked ? CHECKED_PAGE_SIZE : PAGE_SIZE;
  /** New cards that make a load. */
  const wanted = checked ? PAGE_SIZE : 1;
  const seen = new Set(from.seen);
  const cards = new Set(from.cards);
  const events: SheltuhEvent[] = [];
  const read: SheltuhEvent[] = [];
  let cursor = from.cursor;
  let done = false;
  let pages = 0;
  while (!done && pages < MAX_PAGES_PER_LOAD) {
    // Cancelled (new filters, or the screen went): no further page.
    if (signal?.aborted) throw new RequestAbortedError();
    const page = await listUpcomingEvents(api, { ...query.params, limit, ...(cursor ? { cursor } : {}) }, signal);
    pages += 1;
    for (const event of page.events) {
      if (seen.has(event.id)) continue;
      if (query.windowEnd !== undefined && Date.parse(event.startsAt) > query.windowEnd) {
        done = true;
        break;
      }
      seen.add(event.id);
      read.push(event);
      if (query.predicate && !query.predicate(event)) continue;
      events.push(event);
      cards.add(cardKey(event));
    }
    cursor = page.nextCursor;
    if (cursor === null) done = true;
    // Without an on-device check every event matches: one page with a new card per load (the list asks for the next as
    // it scrolls).
    if (!query.order && cards.size - from.cards.size >= wanted) break;
  }
  const short = cards.size - from.cards.size < wanted;
  return { events: query.order ? events.sort(query.order) : events, read, position: { cursor, seen, cards }, done, capped: !done && (short || query.order !== undefined) };
}
