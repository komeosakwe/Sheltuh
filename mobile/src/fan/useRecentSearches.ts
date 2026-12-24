import { useCallback, useEffect, useState } from "react";
import type { RecentSearches } from "./recent-searches";
import { deviceRecentSearches } from "./recent-searches-file";

export interface RecentSearchesState {
  /** Newest first; empty until read. */
  recent: string[];
  add: (query: string) => void;
  /** Takes one search off the list (App v8's Remove). */
  remove: (query: string) => void;
  /** Resolves true once the list is gone from the phone, false if it's still saved. */
  clear: () => Promise<boolean>;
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
    // Cleared elsewhere (a deliberate sign-out): none shown here either.
    const stop = store.onClear(() => {
      if (live) setRecent([]);
    });
    return () => {
      live = false;
      stop();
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

  const remove = useCallback(
    (query: string) => {
      setRecent((list) => list.filter((entry) => entry !== query));
      void store.remove(query).then(setRecent);
    },
    [store],
  );

  const clear = useCallback(() => {
    const previous = recent;
    setRecent([]);
    setClearFailed(false);
    return store.clear().then(
      () => true,
      () => {
        // Still saved: shown again, so Clear is there to try again.
        setRecent(previous);
        setClearFailed(true);
        return false;
      },
    );
  }, [store, recent]);

  return { recent, add, remove, clear, clearFailed };
}
