"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import EventResults from "@/components/EventResults";
import FeedLoading from "@/components/FeedLoading";
import { useLoadingProgress } from "@/components/ui/ProgressLoader";
import { Button } from "@/components/ui/Button";
import { EmptyState, Notice } from "@/components/ui/Section";
import EventFilterBar, { type PricingFilter } from "@/components/EventFilterBar";
import NearbyResults, { NEAR_MAX_EVENTS } from "@/components/search/NearbyResults";
import { listPublicEvents, type PublicEvent } from "@/lib/api/public-events";
import type { CitySlug } from "@/lib/cities";
import type { Locality } from "@/lib/location";
import { FEED_EAGER_PHOTOS, FEED_MAX_AGE_MS, feedListParams, readPagesUntilNewCard, type LiveFeedInitial } from "@/lib/event-feed";
import { onePerGroup } from "@/lib/event-group";
import { adaptPublicEvent } from "@/lib/live/adapt";
import type { EventCategory, SheltuhEvent } from "@/lib/types";

interface Props {
  categories: { value: EventCategory; label: string }[];
  /** Free-text search (from /search); sent to the API alongside the filters. */
  query?: string;
  /**
   * The suburb from /search?near=, already found in the suburb table (by the
   * page, on the server). Results are ordered by distance from it here in the
   * browser (lib/location.ts); it's never sent to the API.
   */
  near?: Locality;
  /** Starting filters (from /events?category=&pricing=); "Reset filters" still clears to all. */
  initialCategory?: EventCategory | "all";
  initialPricing?: PricingFilter;
  /**
   * The page is one category's (an Australia page, /art): initialCategory stays the filter, the Category field
   * isn't shown and "Reset filters" keeps it.
   */
  categoryFixed?: boolean;
  /** The same for initialPricing (/free): no Price field, and "Reset filters" keeps it. */
  pricingFixed?: boolean;
  /** An Australia page: upcoming events only, on every request ("Load more" and a filter change too). */
  upcomingOnly?: boolean;
  /** A city page (/melbourne/art: lib/city-pages.ts): that city's events only, on every request, as upcomingOnly. */
  city?: CitySlug;
  /**
   * The first page for the starting filters as the page's server render read it (/events, live:
   * lib/server/events-page.ts), so the cards are in the HTML: shown from the first paint, with no loading
   * state and no request of the browser's own until a filter changes or "Load more" is pressed.
   */
  initialPage?: LiveFeedInitial;
}

type Status = "loading" | "loaded" | "error";

// Near a suburb, the soonest NEAR_MAX_EVENTS matches are read (4 pages of the
// API's largest page, the HOME_WEEKEND_TOP_UP_MAX_PAGES precedent) and then
// ordered by distance, so there's no "Load more" in that mode.
const NEAR_PAGE_LIMIT = 50;
const NEAR_MAX_PAGES = NEAR_MAX_EVENTS / NEAR_PAGE_LIMIT;

interface FetchResult {
  items: PublicEvent[];
  nextCursor: string | undefined;
  /** Near mode only: more matched than were read. */
  capped: boolean;
}

/**
 * The live (API-backed) event feed: sends category/date/pricing filters to
 * the API rather than filtering an already-fetched list, and paginates via
 * the API's opaque `nextCursor` instead of ever loading everything at once.
 * The API lists every date; the dates of one event share a card here (lib/event-group.ts), over what's loaded.
 */
export default function LiveEventFeed({
  categories,
  query,
  near,
  initialCategory = "all",
  initialPricing = "all",
  categoryFixed = false,
  pricingFixed = false,
  upcomingOnly = false,
  city,
  initialPage,
}: Props) {
  // The server's copy (adapted once, as every load is) and the clock it was read against.
  const [serverCopy] = useState(() =>
    initialPage ? { events: initialPage.items.map(adaptPublicEvent), now: new Date(initialPage.readAt) } : null,
  );
  // True while the cards on screen are the server's copy for the starting filters: the first load is skipped
  // (or, for an old copy, made quietly).
  const showingServerCopy = useRef(serverCopy !== null);

  const [category, setCategory] = useState<EventCategory | "all">(initialCategory);
  const [pricing, setPricing] = useState<PricingFilter>(initialPricing);
  const [onOrAfter, setOnOrAfter] = useState("");

  // Every date loaded, and the cards they make: one for an event with several dates.
  const [events, setEvents] = useState<SheltuhEvent[]>(() => serverCopy?.events ?? []);
  // The server's copy is drawn against its own clock, so the browser's first render matches the HTML.
  const serverClock = serverCopy && events === serverCopy.events ? serverCopy.now : undefined;
  const cards = useMemo(() => onePerGroup(events, serverClock ?? new Date()), [events, serverClock]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(initialPage?.nextCursor);
  const [status, setStatus] = useState<Status>(serverCopy ? "loaded" : "loading");
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [capped, setCapped] = useState(false);
  // Near mode reads more up front and has no "Load more"; only whether there's a suburb matters to the fetch.
  const nearMode = near !== undefined;

  // Bumped whenever a new request supersedes any in flight (a filter change,
  // or a fresh "load more" click), so a response that arrives late from an
  // earlier request is discarded instead of overwriting newer results.
  const requestIdRef = useRef(0);

  const hasActiveFilters = (!categoryFixed && category !== "all") || (!pricingFixed && pricing !== "all") || onOrAfter !== "";
  const progress = useLoadingProgress(status === "loading");
  const listRef = useRef<HTMLUListElement>(null);
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  // The cards showing when "Load more" was pressed, to find the first new one. Their ids, not a count: a sold-out
  // date can give way to one the new page brought, which moves the cards after it up.
  const cardsBeforeMore = useRef<Set<string> | null>(null);
  // This is how many results have loaded so far, not the total number of
  // events in the database — later pages may add more.
  const summary = `Showing ${cards.length} event${cards.length === 1 ? "" : "s"}${
    hasActiveFilters || query ? " matching your search" : ""
  }`;

  function resetFilters() {
    if (!categoryFixed) setCategory("all");
    if (!pricingFixed) setPricing("all");
    setOnOrAfter("");
  }

  // Fetches pages from `cursor` onward until one adds a card to `shown` (lib/event-feed.ts readPagesUntilNewCard),
  // or near a suburb, the soonest NEAR_MAX_EVENTS.
  const fetchPageWithNewCard = useCallback(
    async (cursor: string | undefined, shown: SheltuhEvent[], myRequestId: number): Promise<FetchResult | "stale"> => {
      const filters = feedListParams({ category, pricing, onOrAfter, query, nearMode, upcomingOnly, city });
      if (nearMode) {
        // Near mode: read the soonest pages, then the results are ordered by distance.
        const items: PublicEvent[] = [];
        const seen = new Set<string>();
        let cur = cursor;
        for (let i = 0; i < NEAR_MAX_PAGES; i++) {
          const page = await listPublicEvents({ ...filters, limit: NEAR_PAGE_LIMIT, cursor: cur });
          if (requestIdRef.current !== myRequestId) return "stale";
          // As "Load more" does: an event can shift across a page boundary between two reads.
          for (const item of page.items) {
            if (seen.has(item.eventId)) continue;
            seen.add(item.eventId);
            items.push(item);
          }
          cur = page.nextCursor;
          if (!cur) break;
        }
        return { items, nextCursor: undefined, capped: cur !== undefined };
      }
      const page = await readPagesUntilNewCard(listPublicEvents, filters, cursor, shown, () => requestIdRef.current !== myRequestId);
      if (page === "stale") return "stale";
      return { items: page.items, nextCursor: page.nextCursor, capped: false };
    },
    [category, pricing, onOrAfter, query, nearMode, upcomingOnly, city],
  );

  const load = useCallback(
    (cursor: string | undefined, shown: SheltuhEvent[] | null) => {
      // null: from scratch, replacing what's there; otherwise after the events shown.
      const replace = shown === null;
      const myRequestId = requestIdRef.current;
      showingServerCopy.current = false;
      if (replace) {
        setStatus("loading");
        setEvents([]);
        setNextCursor(undefined);
        // A filter change or retry always supersedes any "load more" that
        // was in flight — without this, that stale request's own guarded
        // finally() would never run, and the button would stay stuck
        // showing "Loading…" after the filters changed out from under it.
        setLoadingMore(false);
      } else {
        setLoadingMore(true);
      }
      setError(null);

      fetchPageWithNewCard(cursor, shown ?? [], myRequestId)
        .then((result) => {
          if (result === "stale") return;
          const adapted = result.items.map(adaptPublicEvent);
          setEvents((prev) => {
            if (replace) return adapted;
            // Defends against a duplicate item across adjacent pages (e.g. an
            // event published between two page loads shifting the offset)
            // rather than assuming pagination is perfectly exclusive.
            const seenIds = new Set(prev.map((e) => e.id));
            return [
              ...prev,
              ...adapted.filter((e) => {
                if (seenIds.has(e.id)) return false;
                seenIds.add(e.id);
                return true;
              }),
            ];
          });
          setNextCursor(result.nextCursor);
          setCapped(result.capped);
          setStatus("loaded");
        })
        .catch((err) => {
          if (requestIdRef.current !== myRequestId) return;
          setError(err instanceof Error ? err.message : "Couldn't load events.");
          setStatus("error");
        })
        .finally(() => {
          if (requestIdRef.current === myRequestId) setLoadingMore(false);
        });
    },
    [fetchPageWithNewCard],
  );

  // Refetches page one, from scratch, whenever a filter changes — never
  // appends onto results gathered under a different filter combination.
  useEffect(() => {
    // The server's copy is this page (the starting filters, no date, no search, no suburb): nothing to load while
    // it's current. Twice in a row in development's Strict Mode, so it's cleared only when a load starts.
    const onServerCopy =
      showingServerCopy.current &&
      category === initialCategory &&
      pricing === initialPricing &&
      onOrAfter === "" &&
      !query &&
      !nearMode;
    if (onServerCopy && initialPage && Date.now() - initialPage.readAt <= FEED_MAX_AGE_MS) return;
    requestIdRef.current += 1;
    let cancelled = false;
    if (onServerCopy) {
      // An old copy (Back or Forward reuses the page's server data): read the page again, keeping these cards on
      // screen with no loading state, and swap when the new ones arrive. If that fails, the copy stays (it's
      // still the page's events, as when the home's own refresh fails); "Load more" and a filter change load as ever.
      const myRequestId = requestIdRef.current;
      queueMicrotask(() => {
        if (cancelled) return;
        fetchPageWithNewCard(undefined, [], myRequestId)
          .then((result) => {
            if (result === "stale" || requestIdRef.current !== myRequestId) return;
            showingServerCopy.current = false;
            setEvents(result.items.map(adaptPublicEvent));
            setNextCursor(result.nextCursor);
          })
          .catch((err: unknown) => {
            console.error("Events not refreshed; the page's copy stays:", err instanceof Error ? err.message : "unknown error");
          });
      });
      return () => {
        cancelled = true;
      };
    }
    // Deferred via queueMicrotask (rather than calling load() synchronously
    // here) so the effect body itself never calls setState directly — only
    // the microtask callback does, matching the pattern used elsewhere in
    // this codebase (see useOrganiser.ts).
    queueMicrotask(() => {
      if (!cancelled) load(undefined, null);
    });
    return () => {
      cancelled = true;
    };
    // `load` already reflects the current category/pricing/onOrAfter (it's
    // rebuilt via fetchPageWithNewCard's own dependency on them); depending on
    // those directly here, rather than on `load`, is what limits this effect
    // to firing on an actual filter change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, pricing, onOrAfter, query, nearMode]);

  function handleRetry() {
    requestIdRef.current += 1;
    load(undefined, null);
  }

  function handleLoadMore() {
    requestIdRef.current += 1;
    load(nextCursor, events);
  }

  // "Load more" keeps focus while it loads (busy, not disabled). When the last page takes the
  // button away with focus on it, focus goes to the first new event rather than the page (or to the last one, when
  // that page held only other dates of events already here).
  // The cards are noted here, from a render that's loading more, not in handleLoadMore: a press
  // can land before an earlier render's effect has run, and that effect (loadingMore false)
  // would otherwise take them as the load having finished, and drop them.
  useEffect(() => {
    if (loadingMore) {
      cardsBeforeMore.current ??= new Set(cards.map((event) => event.id));
      return;
    }
    if (cardsBeforeMore.current === null) return;
    const before = cardsBeforeMore.current;
    cardsBeforeMore.current = null;
    if (loadMoreRef.current || (document.activeElement && document.activeElement !== document.body)) return;
    const firstNew = cards.findIndex((event) => !before.has(event.id));
    const card = listRef.current?.children[firstNew === -1 ? cards.length - 1 : firstNew];
    card?.querySelector("a")?.focus();
  }, [loadingMore, cards]);

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <EventFilterBar
        categories={categories}
        showCategory={!categoryFixed}
        showPricing={!pricingFixed}
        category={category}
        onCategoryChange={setCategory}
        pricing={pricing}
        onPricingChange={setPricing}
        onOrAfter={onOrAfter}
        onOnOrAfterChange={setOnOrAfter}
        hasActiveFilters={hasActiveFilters}
        onReset={resetFilters}
      />

      {/* Always mounted, so the load's start ("Loading events…") and its result ("Showing 26
          events", after each Load more too) are announced (see EventFeed); the loader shows the progress. */}
      <p role="status" className="sr-only">
        {status === "loading" ? "Loading events…" : status === "loaded" && !progress.visible ? summary : ""}
      </p>

      {progress.visible && status !== "error" && <FeedLoading percent={progress.percent} done={progress.done} />}

      {status === "error" && (
        <div className="flex flex-col items-start gap-4">
          <Notice tone="danger" role="alert">
            {error}
          </Notice>
          <Button variant="outline" size="sm" onClick={handleRetry}>
            Try again
          </Button>
        </div>
      )}

      {status === "loaded" && !progress.visible && (
        <>
          {/* Not a live region: the status above announces it. */}
          <p className="meta text-muted">{summary}</p>

          {cards.length === 0 ? (
            <EmptyState
              title={hasActiveFilters || query ? "No events match your filters" : "No events yet"}
              action={
                hasActiveFilters ? <Button onClick={resetFilters}>Reset filters</Button> : undefined
              }
            />
          ) : near ? (
            // Every date: which one's card shows depends on their distances.
            <NearbyResults events={events} origin={near} capped={capped} />
          ) : (
            <>
              <EventResults events={cards} heading="Events" listRef={listRef} now={serverClock} priorityCount={initialPage ? FEED_EAGER_PHOTOS : 0} />
              {nextCursor && (
                <Button
                  ref={loadMoreRef}
                  variant="outline"
                  onClick={handleLoadMore}
                  busy={loadingMore}
                  className="self-center"
                >
                  {loadingMore ? "Loading…" : "Load more"}
                </Button>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
