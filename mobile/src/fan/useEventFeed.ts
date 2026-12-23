import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiClient } from "~/api/client";
import { onePerGroup, onePerPlace, type SheltuhEvent } from "~/shared";
import { eventCache } from "./event-cache";
import { filterQuery, needsHere, type EventFilters } from "./filters";
import { isAbort, loadErrorMessage, NO_API_MESSAGE } from "./load-errors";
import { loadEventPages, START, type PagedQuery, type PagerLoad, type PagerPosition } from "./paged-events";

/** What follows the loaded events: the list reads on as it scrolls, a Load more button, or nothing more. */
export type FeedNext = "auto" | "button" | "end";

export type FeedState =
  | { status: "loading" }
  /** Nothing loaded, and the load failed. */
  | { status: "error"; message: string }
  /** Loaded, and nothing matches. */
  | { status: "empty"; refreshing: boolean; refreshError: string | null }
  | {
      status: "ready";
      /** Every date read. */
      events: SheltuhEvent[];
      /** The list's: one for an event with several dates (lib/event-group.ts), in the same order. */
      cards: SheltuhEvent[];
      /** The map's: one for each place an event is on at. */
      places: SheltuhEvent[];
      refreshing: boolean;
      /** A pull to refresh failed: the list stays, with a notice. */
      refreshError: string | null;
      next: FeedNext;
      loadingMore: boolean;
      /** The next page failed: the list stays, with Try again under it. */
      moreError: string | null;
    };

export interface EventFeed {
  state: FeedState;
  /** Pull to refresh, or Try again: from the top, keeping what's shown until the answer. */
  reload: () => void;
  /** The next page (the list's end, or Load more). */
  loadMore: () => void;
}

/** More of a list the phone puts in order: all of it sorted again, so a nearer event read later takes its place. */
const inOrder = (events: SheltuhEvent[], query: PagedQuery) => (query.order ? events.sort(query.order) : events);

/**
 * Every date read, and the cards and pins they make, by the web's rules: a sold-out date gives way to the event's next
 * one, but by distance never to one in another state (as the web's Nearby list). `at`: when they were read.
 */
function grouped(events: SheltuhEvent[], byDistance: boolean, at: number): Pick<Extract<FeedState, { status: "ready" }>, "events" | "cards" | "places"> {
  const now = new Date(at);
  const areaOf = byDistance ? (event: SheltuhEvent) => event.state ?? "VIC" : undefined;
  return { events, cards: onePerGroup(events, now, (event) => event, areaOf), places: onePerPlace(events, now) };
}

const nextOf = (load: PagerLoad): FeedNext => (load.done ? "end" : load.capped ? "button" : "auto");

/**
 * The feed for `filters`, and Search's results for `q` too (state, as useDoorEvents: an explicit union, one
 * AbortController per load). New filters or words start again from the top and cancel what's in flight; every
 * event read seeds the event cache, so an event page opens at once.
 */
export function useEventFeed(api: ApiClient | null, filters: EventFilters, q = ""): EventFeed {
  const [state, setState] = useState<FeedState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const query = useRef<PagedQuery | null>(null);
  const position = useRef<PagerPosition>(START);
  const moreController = useRef<AbortController | null>(null);

  // New filters or words (or another client): a fresh list, not a refresh of the old one.
  const [scope, setScope] = useState({ api, filters, q });
  if (scope.api !== api || scope.filters !== filters || scope.q !== q) {
    setScope({ api, filters, q });
    setState({ status: "loading" });
  }

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    moreController.current?.abort();
    const startedAt = Date.now();
    const current = filterQuery(filters, new Date(startedAt), q);
    loadEventPages(api, current, START, controller.signal).then(
      (load) => {
        if (controller.signal.aborted) return;
        eventCache.seedFromList(load.read, startedAt);
        query.current = current;
        position.current = load.position;
        setState(
          load.events.length === 0 && load.done
            ? { status: "empty", refreshing: false, refreshError: null }
            : { status: "ready", ...grouped(load.events, needsHere(filters), startedAt), refreshing: false, refreshError: null, next: nextOf(load), loadingMore: false, moreError: null },
        );
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        const message = loadErrorMessage(error);
        // This load cancelled any next-page read, so that read is no longer busy.
        setState((previous) =>
          previous.status === "ready"
            ? { ...previous, refreshing: false, refreshError: message, loadingMore: false }
            : previous.status === "empty"
              ? { ...previous, refreshing: false, refreshError: message }
              : { status: "error", message },
        );
      },
    );
    return () => controller.abort();
  }, [api, filters, q, attempt]);

  useEffect(() => () => moreController.current?.abort(), []);

  const reload = useCallback(() => {
    setState((previous) =>
      previous.status === "ready" || previous.status === "empty"
        ? { ...previous, refreshing: true, refreshError: null }
        : { status: "loading" },
    );
    setAttempt((n) => n + 1);
  }, []);

  const loadMore = useCallback(() => {
    const from = query.current;
    if (!api || !from || state.status !== "ready" || state.next === "end" || state.loadingMore || state.refreshing) return;
    const controller = new AbortController();
    moreController.current?.abort();
    moreController.current = controller;
    const startedAt = Date.now();
    setState({ ...state, loadingMore: true, moreError: null });
    loadEventPages(api, from, position.current, controller.signal).then(
      (load) => {
        if (controller.signal.aborted) return;
        eventCache.seedFromList(load.read, startedAt);
        position.current = load.position;
        setState((previous) =>
          previous.status === "ready"
            ? { ...previous, ...grouped(inOrder([...previous.events, ...load.events], from), needsHere(filters), startedAt), next: nextOf(load), loadingMore: false }
            : previous,
        );
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState((previous) => (previous.status === "ready" ? { ...previous, loadingMore: false, moreError: loadErrorMessage(error) } : previous));
      },
    );
  }, [api, filters, state]);

  return { state: api ? state : { status: "error", message: NO_API_MESSAGE }, reload, loadMore };
}
