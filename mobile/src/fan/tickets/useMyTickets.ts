import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getMyTickets } from "~/api/checkout";
import type { MyTicketItem, MyTicketsPage } from "~/shared";
import { isAbort } from "../load-errors";
import { failureOf, type TicketsFailure } from "./load";
import { saveTicketsAhead } from "./save-ahead";
import type { TicketsCache } from "./tickets-cache";
import { setUpcomingCount } from "./tickets-store";

export type MyTicketsState =
  | { status: "loading" }
  /** Nothing to show, and the read failed. */
  | { status: "error"; failure: TicketsFailure }
  | {
      status: "ready";
      items: MyTicketItem[];
      counts: MyTicketsPage["counts"];
      /** Where the next page starts; null at the end (and for a list from the cache). */
      nextCursor: string | null;
      refreshing: boolean;
      /** Shown from the cache (epoch ms it was saved) because the read failed or hasn't answered yet. */
      cachedAt: number | null;
      /** The last read failed: the list stays (the cache's, or the last one read). */
      refreshError: string | null;
      loadingMore: boolean;
      moreError: string | null;
      /** Bumped by each read that lands, for the one announcement per load. */
      loads: number;
    };

export interface MyTickets {
  state: MyTicketsState;
  reload: () => void;
  loadMore: () => void;
  /** When the last read landed (epoch ms), or null. */
  lastReadAt: () => number | null;
}

/**
 * The account's tickets (docs/design/app-fan-b4.md §6.7): GET /me/tickets a page at a time, with the saved first page
 * shown at once and read again silently. A stored session that couldn't be refreshed reads its own account's
 * saved copy (`account` from AuthState's offline `userId`), and none when that isn't known. A 401 goes to `onSignedOut` to check; the first page and its counts are saved.
 */
export function useMyTickets(
  api: ApiClient | null,
  account: string | null,
  cache: TicketsCache,
  { enabled, onSignedOut }: { enabled: boolean; onSignedOut: () => void },
): MyTickets {
  const [state, setState] = useState<MyTicketsState>({ status: "loading" });
  const [scope, setScope] = useState({ api, account, enabled });
  if (scope.api !== api || scope.account !== account || scope.enabled !== enabled) {
    setScope({ api, account, enabled });
    setState({ status: "loading" });
  }
  const controller = useRef<AbortController | null>(null);
  const readAt = useRef<number | null>(null);
  const signedOut = useRef(onSignedOut);
  useEffect(() => {
    signedOut.current = onSignedOut;
  }, [onSignedOut]);

  const restart = useCallback(() => {
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    return mine;
  }, []);

  const failed = useCallback((error: unknown, mine: AbortController) => {
    if (mine.signal.aborted || isAbort(error)) return;
    const failure = failureOf(error);
    if (failure.signedOut) signedOut.current();
    setState((current) =>
      current.status === "ready" && !failure.unverified
        ? { ...current, refreshing: false, refreshError: failure.message }
        : { status: "error", failure },
    );
  }, []);

  const readFirst = useCallback(
    (mine: AbortController) => {
      if (!api || !account) return;
      const since = cache.epoch();
      getMyTickets(api, { signal: mine.signal }).then((page) => {
        if (mine.signal.aborted) return;
        readAt.current = Date.now();
        setUpcomingCount(account, page.counts.upcoming);
        void cache.writeList(account, page, since).catch(() => undefined);
        // The next few events' QR codes too, for a door with no signal, even if they're never opened.
        void saveTicketsAhead(api, account, page.items, cache, since).catch(() => undefined);
        setState((current) => ({
          status: "ready",
          items: page.items,
          counts: page.counts,
          nextCursor: page.nextCursor ?? null,
          refreshing: false,
          cachedAt: null,
          refreshError: null,
          loadingMore: false,
          moreError: null,
          loads: current.status === "ready" ? current.loads + 1 : 1,
        }));
      }, (error: unknown) => failed(error, mine));
    },
    [api, account, cache, failed],
  );

  // The saved list at once, then the first page.
  useEffect(() => {
    if (!enabled) return;
    const mine = restart();
    let shownCache = false;
    void cache.readList(account).then(
      (saved) => {
        if (mine.signal.aborted || !saved) return;
        shownCache = true;
        setUpcomingCount(account, saved.counts.upcoming);
        setState((current) =>
          (current.status === "ready" && current.cachedAt === null) || (current.status === "error" && current.failure.unverified)
            ? current
            : {
                status: "ready",
                items: saved.items,
                counts: saved.counts,
                nextCursor: null,
                refreshing: false,
                cachedAt: saved.savedAt,
                refreshError: current.status === "error" ? current.failure.message : null,
                loadingMore: false,
                moreError: null,
                loads: 0,
              },
        );
      },
      () => undefined,
    );
    if (api && account) readFirst(mine);
    else {
      // No account to read for (a session that couldn't be refreshed): the saved list, or "offline".
      void cache.readList(account).then((saved) => {
        if (mine.signal.aborted || saved || shownCache) return;
        failed(new Error("offline"), mine);
      }, () => failed(new Error("offline"), mine));
    }
    return () => mine.abort();
  }, [api, account, enabled, cache, readFirst, restart, failed]);

  const reload = useCallback(() => {
    if (!enabled || !api || !account) return;
    const mine = restart();
    setState((current) =>
      current.status === "ready" ? { ...current, refreshing: true, loadingMore: false, moreError: null } : { status: "loading" },
    );
    readFirst(mine);
  }, [api, account, enabled, readFirst, restart]);

  const loadMore = useCallback(() => {
    if (!api || state.status !== "ready" || !state.nextCursor || state.loadingMore || state.refreshing) return;
    const cursor = state.nextCursor;
    const mine = new AbortController();
    controller.current = mine;
    setState((current) => (current.status === "ready" ? { ...current, loadingMore: true, moreError: null } : current));
    getMyTickets(api, { cursor, signal: mine.signal }).then(
      (page) => {
        if (mine.signal.aborted) return;
        setState((current) => {
          if (current.status !== "ready") return current;
          const seen = new Set(current.items.map((item) => (item.kind === "order" ? item.orderId : item.transferId)));
          const added = page.items.filter((item) => !seen.has(item.kind === "order" ? item.orderId : item.transferId));
          return { ...current, items: [...current.items, ...added], counts: page.counts, nextCursor: page.nextCursor ?? null, loadingMore: false };
        });
      },
      (error: unknown) => {
        if (mine.signal.aborted || isAbort(error)) return;
        const failure = failureOf(error);
        if (failure.signedOut) signedOut.current();
        setState((current) => (current.status === "ready" ? { ...current, loadingMore: false, moreError: failure.message } : current));
      },
    );
  }, [api, state]);

  const lastReadAt = useCallback(() => readAt.current, []);
  return { state, reload, loadMore, lastReadAt };
}
