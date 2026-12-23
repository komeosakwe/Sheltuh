import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, isRouteMissing } from "~/api/client";
import type { ListPage } from "~/api/profile";
import { isAbort, loadErrorMessage } from "./load-errors";

export type PagedListState<T> =
  | { status: "loading" }
  /** Nothing loaded, and the read failed. `code`: the API's status (0: no answer). `missing`: the server has no such list. */
  | { status: "error"; message: string; code: number; missing: boolean }
  | {
      status: "ready";
      items: T[];
      nextCursor: string | null;
      loadingMore: boolean;
      /** The next page failed: the list stays, with Try again under it. */
      moreError: string | null;
    };

export interface PagedList<T> {
  state: PagedListState<T>;
  /** From the top again (Try again). */
  reload: () => void;
  loadMore: () => void;
  /** Takes a row out (unblocked, blocked): no read. */
  remove: (key: string) => void;
}

const codeOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);

/**
 * A list the API pages by cursor (followed hosts, blocked people, who's going), for as long as `load` is the same
 * function (memoise it; null: nothing to read yet). A new `load` starts again from nothing, so one account's or one
 * event's rows never show for another. Rows are told apart by `keyOf`: a page that overlaps the last adds each once.
 */
export function usePagedList<T>(
  load: ((cursor: string | null, signal: AbortSignal) => Promise<ListPage<T>>) | null,
  keyOf: (item: T) => string,
): PagedList<T> {
  const [state, setState] = useState<PagedListState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState(() => load);
  if (scope !== load) {
    setScope(() => load);
    setState({ status: "loading" });
  }
  const key = useRef(keyOf);
  useEffect(() => {
    key.current = keyOf;
  }, [keyOf]);
  const more = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    load(null, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) setState({ status: "ready", items: page.items, nextCursor: page.nextCursor, loadingMore: false, moreError: null });
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error)) setState({ status: "error", message: loadErrorMessage(error), code: codeOf(error), missing: isRouteMissing(error) });
      },
    );
    return () => {
      controller.abort();
      more.current?.abort();
    };
  }, [load, attempt]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  const loadMore = useCallback(() => {
    if (!load || state.status !== "ready" || !state.nextCursor || state.loadingMore) return;
    const controller = new AbortController();
    more.current = controller;
    setState({ ...state, loadingMore: true, moreError: null });
    load(state.nextCursor, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        setState((current) => {
          if (current.status !== "ready") return current;
          const seen = new Set(current.items.map(key.current));
          return { ...current, items: [...current.items, ...page.items.filter((item) => !seen.has(key.current(item)))], nextCursor: page.nextCursor, loadingMore: false };
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState((current) => (current.status === "ready" ? { ...current, loadingMore: false, moreError: loadErrorMessage(error) } : current));
      },
    );
  }, [load, state]);

  const remove = useCallback((gone: string) => {
    setState((current) => (current.status === "ready" ? { ...current, items: current.items.filter((item) => key.current(item) !== gone) } : current));
  }, []);

  return { state, reload, loadMore, remove };
}
