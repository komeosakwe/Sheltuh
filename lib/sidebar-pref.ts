import { useCallback, useSyncExternalStore } from "react";

type SidebarPref = "collapsed" | "expanded";

/**
 * A desktop sidebar's tucked-in / out choice, remembered in this browser's localStorage under `key` (the account
 * sidebar's, lib/account-sidebar-pref.ts, and the organiser's, lib/organiser-sidebar-pref.ts). Storage can be
 * unavailable (private modes, blocked storage, a full quota): then the choice lasts as long as the page, and the
 * sidebar starts expanded. Another tab's choice is picked up too.
 *
 * Returns the hook: [collapsed, toggle], expanded on the server and on first paint, then this browser's choice.
 */
export function createSidebarPref(key: string): () => [boolean, () => void] {
  const listeners = new Set<() => void>();
  /** The choice made on this page when storage couldn't keep it (null once storage has kept one). */
  let memory: SidebarPref | null = null;

  function read(): SidebarPref {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored === "collapsed" || stored === "expanded") return stored;
    } catch {
      // No storage: the choice made on this page, if any (below).
    }
    return memory ?? "expanded";
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }

  function write(pref: SidebarPref) {
    try {
      window.localStorage.setItem(key, pref);
      memory = null;
    } catch {
      // Kept in memory for this page instead (read, above).
      memory = pref;
    }
    listeners.forEach((listener) => listener());
  }

  return function useSidebarCollapsed(): [boolean, () => void] {
    const pref = useSyncExternalStore(subscribe, read, () => "expanded" as const);
    const toggle = useCallback(() => write(read() === "collapsed" ? "expanded" : "collapsed"), []);
    return [pref === "collapsed", toggle];
  };
}
