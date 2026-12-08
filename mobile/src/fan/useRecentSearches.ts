import { useCallback, useEffect, useState } from "react";
import type { RecentSearches } from "./recent-searches";
import { deviceRecentSearches } from "./recent-searches-file";

export interface RecentSearchesState {
  /** Newest first; empty until read. */
  recent: string[];
  add: (query: string) => void;
  clear: () => void;
  /**
   * The last clear failed: the list is still saved (and still shown, with Clear), so the screen says so. Reset by a
   * later clear that works, or a search saved since.
   */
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
      void store.add(query).then((list) => {
        setRecent(list);
        setClearFailed(false);
      });
    },
    [store],
  );

  const clear = useCallback(() => {
    const previous = recent;
    setRecent([]);
    setClearFailed(false);
    store.clear().catch(() => {
      // Still saved: shown again, so Clear is there to try again.
      setRecent(previous);
      setClearFailed(true);
    });
  }, [store, recent]);

  return { recent, add, clear, clearFailed };
}
