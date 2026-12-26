import { randomUUID } from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getEventBySlug, isEventSlug, NotFoundError } from "~/api/events";
import type { SheltuhEvent } from "~/shared";
import { eventCache } from "./event-cache";
import { saleChanged } from "./sale-changed";
import { isAbort, loadErrorMessage, NO_API_MESSAGE } from "./load-errors";

export type EventState =
  | { status: "loading" }
  /** A 404, or a slug that isn't well formed (no request was made). */
  | { status: "not-found" }
  /** Nothing to show, and the load failed. */
  | { status: "error"; message: string }
  | {
      status: "ready";
      event: SheltuhEvent;
      refreshing: boolean;
      /** Reading it again failed: what's shown stays, with a notice. */
      refreshError: string | null;
    };

function initialState(slug: string): EventState {
  if (!isEventSlug(slug)) return { status: "not-found" };
  const cached = eventCache.get(slug);
  return cached ? { status: "ready", event: cached.event, refreshing: false, refreshError: null } : { status: "loading" };
}

export interface EventLoad {
  state: EventState;
  /**
   * Read it again now: pull to refresh and Try again show it; `silent` (back from checkout, the app back in front)
   * doesn't, and a failure then leaves what's shown as it is.
   */
  reload: (options?: { silent?: boolean }) => void;
}

/**
 * One event by slug: shown at once from the cache (the feed's copy), then read again, quietly, when that copy is
 * stale (event-cache.ts); a fresh detail isn't read twice. With nothing cached, a failed first read is the error.
 */
export function useEvent(api: ApiClient | null, slug: string): EventLoad {
  const [state, setState] = useState<EventState>(() => initialState(slug));
  const [attempt, setAttempt] = useState(0);
  // Whether the read under way was asked for silently (set by reload, read as the read starts).
  const silentRead = useRef(false);
  const [scope, setScope] = useState({ api, slug });
  if (scope.api !== api || scope.slug !== slug) {
    setScope({ api, slug });
    setState(initialState(slug));
    setAttempt(0);
  }

  useEffect(() => {
    if (!api || !isEventSlug(slug)) return;
    const cached = eventCache.get(slug);
    // What's on sale has just changed (sale-changed.ts): read past every shared copy, once any checkout has let go.
    const changed = saleChanged.recently(slug);
    if (attempt === 0 && cached && !eventCache.isStale(cached) && !changed) return;
    const controller = new AbortController();
    let startedAt = Date.now();
    // The first read behind a cached copy is quiet (spec §6.3): offline, the copy just stays, with no notice.
    const silent = attempt === 0 || silentRead.current;
    const read = async () => {
      if (!changed) return getEventBySlug(api, slug, controller.signal);
      await saleChanged.settled(slug);
      startedAt = Date.now();
      return getEventBySlug(api, slug, controller.signal, randomUUID());
    };
    read().then(
      (event) => {
        if (controller.signal.aborted) return;
        eventCache.setDetail(event, startedAt);
        setState({ status: "ready", event, refreshing: false, refreshError: null });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        if (error instanceof NotFoundError) {
          setState({ status: "not-found" });
          return;
        }
        const message = loadErrorMessage(error);
        setState((previous) =>
          previous.status === "ready" ? { ...previous, refreshing: false, refreshError: silent ? previous.refreshError : message } : { status: "error", message },
        );
      },
    );
    return () => controller.abort();
  }, [api, slug, attempt]);

  const reload = useCallback(({ silent: quiet = false }: { silent?: boolean } = {}) => {
    silentRead.current = quiet;
    if (!quiet) {
      setState((previous) =>
        previous.status === "ready" ? { ...previous, refreshing: true, refreshError: null } : previous.status === "not-found" ? previous : { status: "loading" },
      );
    }
    setAttempt((n) => n + 1);
  }, []);

  return { state: api ? state : { status: "error", message: NO_API_MESSAGE }, reload };
}
