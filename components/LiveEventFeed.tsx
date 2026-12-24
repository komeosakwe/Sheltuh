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
import type { Locality } from "@/lib/location";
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
}

type Status = "loading" | "loaded" | "error";

// Bounds the "skip past a page with no new card that still has a cursor"
// loop below, so a pathological run of such pages can't hang a request.
const MAX_PAGES_WITHOUT_A_CARD = 10;

/** What makes a card its own: the event, or the group its dates share. */
const cardKey = ({ id, group }: Pick<SheltuhEvent, "id" | "group">) => (group ? `group:${group.id}` : id);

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
}: Props) {
  const [category, setCategory] = useState<EventCategory | "all">(initialCategory);
  const [pricing, setPricing] = useState<PricingFilter>(initialPricing);
  const [onOrAfter, setOnOrAfter] = useState("");

  // Every date loaded, and the cards they make: one for an event with several dates.
  const [events, setEvents] = useState<SheltuhEvent[]>([]);
  const cards = useMemo(() => onePerGroup(events, new Date()), [events]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [capped, setCapped] = useState(false);
  // Near mode reads more up front and has no "Load more"; only whether there's a suburb matters to the fetch.
  const nearMode = near !== undefined;

  // Bumped whenever a new request supersedes any in flight (a filter change,
  // or a fresh "load more" click), so a response that arrives late from an
  // earlier request is discarded instead of overwriting newer results.
  const requestIdRef = useRef(0);

  const hasActiveFilters = category !== "all" || pricing !== "all" || onOrAfter !== "";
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
    setCategory("all");
    setPricing("all");
    setOnOrAfter("");
  }

  // Fetches pages from `cursor` onward, reading past any page that adds no
  // card to `shown` but still carries a nextCursor (a filter can legitimately
  // leave a whole page with no matches without the result set being
  // exhausted, and a page can hold only other dates of events already shown)
  // until one adds a card or it genuinely runs out. What it read past is kept.
  const fetchPageWithNewCard = useCallback(
    async (cursor: string | undefined, shown: SheltuhEvent[], myRequestId: number): Promise<FetchResult | "stale"> => {
      // The filters only: the suburb (`near`) and any position never go to the API.
      const filters = {
        category: category === "all" ? undefined : category,
        pricing: pricing === "all" ? undefined : pricing,
        onOrAfter: onOrAfter || undefined,
        q: query || undefined,
        // Events that haven't ended, then (after them) ones that ended in the last 2 weeks, which the
        // card marks "Ended". Near mode orders by distance, so it keeps to upcoming events only.
        upcoming: true,
        recent: !nearMode,
      } as const;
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
      const known = new Set(shown.map(cardKey));
      const items: PublicEvent[] = [];
      let cur = cursor;
      for (let i = 0; i < MAX_PAGES_WITHOUT_A_CARD; i++) {
        const page = await listPublicEvents({ ...filters, cursor: cur });
        if (requestIdRef.current !== myRequestId) return "stale";
        items.push(...page.items);
        cur = page.nextCursor;
        if (!cur || page.items.some((item) => !known.has(cardKey({ id: item.eventId, group: item.group })))) break;
      }
      return { items, nextCursor: cur, capped: false };
    },
    [category, pricing, onOrAfter, query, nearMode],
  );

  const load = useCallback(
    (cursor: string | undefined, shown: SheltuhEvent[] | null) => {
      // null: from scratch, replacing what's there; otherwise after the events shown.
      const replace = shown === null;
      const myRequestId = requestIdRef.current;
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
    requestIdRef.current += 1;
    let cancelled = false;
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
              <EventResults events={cards} heading="Events" listRef={listRef} />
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
