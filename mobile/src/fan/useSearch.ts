import { useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { listUpcomingEvents } from "~/api/events";
import { capSearchWords, MAX_SEARCH_LENGTH } from "~/api/search-words";
import type { SheltuhEvent } from "~/shared";
import { eventCache } from "./event-cache";
import { filterQuery, filtersKey, NO_FILTERS, type EventFilters } from "./filters";
import { isAbort, loadErrorMessage, NO_API_MESSAGE } from "./load-errors";
import { PAGE_SIZE } from "./paged-events";

/**
 * Search as you type (plan §2.3, API gap 12: `/api/events` has no rate limit and a search isn't cached, so the app
 * keeps its requests few). Nothing is asked until the words are MIN_QUERY_LENGTH characters long; then only once
 * typing has paused for DEBOUNCE_MS; each new keystroke cancels the request still out, and an answer for older
 * words is never shown. One request per pause: `GET /events?upcoming=1&q=…&limit=SUGGESTION_LIMIT`, with the filters
 * the server takes (Free, a scene, a day) as the results ask for them; the phone's own checks (Tonight, This weekend,
 * Under A$25) are run on that one page, never by reading more.
 */

export const MIN_QUERY_LENGTH = 2;
export const DEBOUNCE_MS = 300;
export const SUGGESTION_LIMIT = 20;
/** As the field and the server take them. */
export const MAX_QUERY_LENGTH = MAX_SEARCH_LENGTH;

/** The words a search asks for: trimmed, at most MAX_QUERY_LENGTH, never half an emoji. */
export function searchTerm(text: string): string {
  return capSearchWords(text);
}

export interface Suggestions {
  /** The words these events answer, or null before any answer. */
  term: string | null;
  events: SheltuhEvent[];
  /** A request is out: the previous suggestions stay on screen meanwhile. */
  busy: boolean;
  /**
   * The last request failed (an offline phone, the server): said under the groups. The events (and the hosts from
   * them) are dropped then, as they answered earlier words.
   */
  error: string | null;
  /** Asks again for the same words and filters (after an error). */
  retry: () => void;
}

type Answer = Omit<Suggestions, "retry"> & { /** The filters the events answer. */ filters: string | null };

const NONE: Answer = { term: null, filters: null, events: [], busy: false, error: null };

export function useSearchSuggestions(api: ApiClient | null, text: string, filters: EventFilters = NO_FILTERS): Suggestions {
  const term = searchTerm(text);
  const asks = api !== null && term.length >= MIN_QUERY_LENGTH;
  const [state, setState] = useState<Answer>(NONE);
  const [attempt, setAttempt] = useState(0);
  const key = filtersKey(filters);
  // The filters as of the last change of key, so a new object with the same filters doesn't ask again.
  const [scope, setScope] = useState({ key, filters });
  if (scope.key !== key) setScope({ key, filters });

  // Too short to ask: nothing to suggest from the server (what was there belonged to other words).
  if (!asks && state !== NONE) setState(NONE);

  useEffect(() => {
    if (!api || term.length < MIN_QUERY_LENGTH) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const startedAt = Date.now();
      setState((previous) => ({ ...previous, busy: true }));
      // As the results ask (filterQuery), on one page only.
      const query = filterQuery(scope.filters, new Date(startedAt), term);
      listUpcomingEvents(api, { ...query.params, limit: SUGGESTION_LIMIT }, controller.signal).then(
        (page) => {
          if (controller.signal.aborted) return;
          eventCache.seedFromList(page.events, startedAt);
          const events = query.predicate ? page.events.filter(query.predicate) : page.events;
          setState({ term, filters: scope.key, events, busy: false, error: null });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setState((previous) => ({ ...previous, events: [], busy: false, error: loadErrorMessage(error) }));
        },
      );
    }, DEBOUNCE_MS);
    // New words (or the screen went): the pause starts again, and the request still out is cancelled.
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, term, scope, attempt]);

  const retry = () => {
    setState((previous) => ({ ...previous, busy: true, error: null }));
    setAttempt((n) => n + 1);
  };
  // An answer for other filters isn't an answer for these words now.
  const { filters: answeredFilters, ...answer } = state;
  return { ...answer, term: answeredFilters === key ? answer.term : null, retry };
}

/** How many events the empty field's "Coming up" shows. */
export const COMING_UP_COUNT = 3;

export type ComingUp = { status: "loading" } | { status: "ready"; events: SheltuhEvent[] } | { status: "error"; message: string };

/**
 * The empty field's "Coming up": the next COMING_UP_COUNT upcoming events, read once when Search opens. It asks
 * exactly what the Scene feed's first unfiltered page does (`GET /events?upcoming=1&limit=PAGE_SIZE`, which the
 * server lets the CDN keep for a minute) and shows the first COMING_UP_COUNT. `retry` reads it again.
 */
export function useComingUp(api: ApiClient | null): { state: ComingUp; retry: () => void } {
  const [state, setState] = useState<ComingUp>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    const startedAt = Date.now();
    listUpcomingEvents(api, { limit: PAGE_SIZE }, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        eventCache.seedFromList(page.events, startedAt);
        setState({ status: "ready", events: page.events.slice(0, COMING_UP_COUNT) });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState({ status: "error", message: loadErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [api, attempt]);
  const retry = () => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  };
  return { state: api ? state : { status: "error", message: NO_API_MESSAGE }, retry };
}
