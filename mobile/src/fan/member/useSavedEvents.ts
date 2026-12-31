import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getSavedEvents, MemberError, type SavedEvent } from "~/api/member";
import { eventCache } from "../event-cache";
import { isAbort } from "../load-errors";

export type SavedState =
  | { status: "loading" }
  /** Nothing loaded, and the read failed. `unverified`: the API wants a confirmed email first (403). */
  | { status: "error"; message: string; unverified: boolean }
  | {
      status: "ready";
      items: SavedEvent[];
      /** Where the next page starts; null at the end. */
      nextCursor: string | null;
      refreshing: boolean;
      /** A refresh failed: the list stays, with a notice. */
      refreshError: string | null;
      loadingMore: boolean;
      /** The next page failed: the list stays, with Try again under it. */
      moreError: string | null;
    };

export interface SavedEvents {
  state: SavedState;
  /** From the top, keeping what's shown until the answer (pull to refresh, Try again, coming back to the tab). */
  reload: () => void;
  /** The next page (the list's end). */
  loadMore: () => void;
}

function messageOf(error: unknown): string {
  return error instanceof MemberError && error.message ? error.message : "Something went wrong. Try again.";
}

/**
 * The account's saved events (docs/design/app-fan-b1.md §6.8): GET /favourites, 20 a page, newest saved first. Only
 * for `account` (null: signed out, nothing is read); another account starts again from nothing. A read refused with
 * a 401 hands the session to `onSignedOut` to check. Each page seeds the event cache, so an event opens at once,
 * and its event ids go to `onPage` (the provider marks them saved: its ids may be older, or not read yet).
 */
export function useSavedEvents(
  api: ApiClient | null,
  account: string | null,
  onSignedOut: () => void,
  onPage?: (eventIds: string[]) => void,
): SavedEvents {
  const [state, setState] = useState<SavedState>({ status: "loading" });
  const [scope, setScope] = useState({ api, account });
  if (scope.api !== api || scope.account !== account) {
    setScope({ api, account });
    setState({ status: "loading" });
  }
  const controller = useRef<AbortController | null>(null);
  const signedOut = useRef(onSignedOut);
  const pageIn = useRef(onPage);
  useEffect(() => {
    signedOut.current = onSignedOut;
    pageIn.current = onPage;
  }, [onSignedOut, onPage]);

  const failed = useCallback((error: unknown) => {
    if (error instanceof MemberError && error.kind === "signed-out") signedOut.current();
  }, []);

  /** Reads the first page into the list (the answer only: whoever starts it says it's loading). */
  const readFirst = useCallback(
    (mine: AbortController) => {
      if (!api) return;
      const startedAt = Date.now();
      getSavedEvents(api, null, mine.signal).then(
        (page) => {
          if (mine.signal.aborted) return;
          eventCache.seedFromList(
            page.items.map((item) => item.event),
            startedAt,
          );
          pageIn.current?.(page.items.map((item) => item.event.id));
          setState({ status: "ready", items: page.items, nextCursor: page.nextCursor, refreshing: false, refreshError: null, loadingMore: false, moreError: null });
        },
        (error: unknown) => {
          if (mine.signal.aborted || isAbort(error)) return;
          failed(error);
          const message = messageOf(error);
          setState((current) =>
            current.status === "ready"
              ? { ...current, refreshing: false, refreshError: message }
              : { status: "error", message, unverified: error instanceof MemberError && error.kind === "unverified" },
          );
        },
      );
    },
    [api, failed],
  );

  const restart = useCallback(() => {
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    return mine;
  }, []);

  // The first read, for this account (the state is already "loading").
  useEffect(() => {
    if (!api || !account) return;
    readFirst(restart());
    return () => controller.current?.abort();
  }, [api, account, readFirst, restart]);

  const reload = useCallback(() => {
    if (!api || !account) return;
    // From the top: a next page in flight is abandoned (restart aborts it), so the list isn't left loading more.
    const mine = restart();
    setState((current) => (current.status === "ready" ? { ...current, refreshing: true, refreshError: null, loadingMore: false, moreError: null } : { status: "loading" }));
    readFirst(mine);
  }, [api, account, readFirst, restart]);

  const loadMore = useCallback(() => {
    if (!api || state.status !== "ready" || !state.nextCursor || state.loadingMore || state.refreshing) return;
    const cursor = state.nextCursor;
    const mine = new AbortController();
    controller.current = mine;
    setState((current) => (current.status === "ready" ? { ...current, loadingMore: true, moreError: null } : current));
    const startedAt = Date.now();
    getSavedEvents(api, cursor, mine.signal).then(
      (page) => {
        if (mine.signal.aborted) return;
        eventCache.seedFromList(
          page.items.map((item) => item.event),
          startedAt,
        );
        pageIn.current?.(page.items.map((item) => item.event.id));
        setState((current) => {
          if (current.status !== "ready") return current;
          // A page can overlap the last one (an event saved meanwhile moves the rest along): each event once.
          const seen = new Set(current.items.map((item) => item.event.id));
          const added = page.items.filter((item) => !seen.has(item.event.id));
          return { ...current, items: [...current.items, ...added], nextCursor: page.nextCursor, loadingMore: false };
        });
      },
      (error: unknown) => {
        if (mine.signal.aborted || isAbort(error)) return;
        failed(error);
        const message = messageOf(error);
        setState((current) => (current.status === "ready" ? { ...current, loadingMore: false, moreError: message } : current));
      },
    );
  }, [api, state, failed]);

  return { state, reload, loadMore };
}
