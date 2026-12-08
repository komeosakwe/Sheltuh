import { useCallback, useEffect, useState } from "react";
import type { RecentSearches } from "./recent-searches";
import { deviceRecentSearches } from "./recent-searches-file";

export interface RecentSearchesState {
  /** Newest first; empty until read. */
  recent: string[];
  add: (query: string) => void;
  clear: () => void;
  /** Clear failed: the list would come back next time, so the screen says so. */
  clearFailed: boolean;
}

/** The recent searches for a screen: read once, then kept in step with each add and clear. */
export function useRecentSearches(store: RecentSearches = deviceRecentSearches()): RecentSearchesState {
  const [recent, setRecent] = useState<string[]>([]);
  const [clearFailed, setClearFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void store.list().then((list) => {
      if (live) setRecent(list);
    });
    return () => {
      live = false;
    };
  }, [store]);

  const add = useCallback(
    (query: string) => {
      void store.add(query).then(setRecent);
    },
    [store],
  );

  const clear = useCallback(() => {
    setRecent([]);
    setClearFailed(false);
    store.clear().catch(() => setClearFailed(true));
  }, [store]);

  return { recent, add, clear, clearFailed };
}
