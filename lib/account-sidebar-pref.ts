import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether the account sidebar is tucked in (the icon rail) or out (Latte's "User / Sidebar · 1201": expanded, as
 * every page frame draws it), remembered in this browser's localStorage. Storage can be unavailable (private
 * modes, blocked storage, a full quota): then the choice lasts as long as the page, and the sidebar starts
 * expanded.
 */
export const ACCOUNT_SIDEBAR_KEY = "sheltuh:account-sidebar";

type SidebarPref = "collapsed" | "expanded";

const listeners = new Set<() => void>();
/** The choice made on this page when storage couldn't keep it. */
let memory: SidebarPref | null = null;

function read(): SidebarPref {
  try {
    const stored = window.localStorage.getItem(ACCOUNT_SIDEBAR_KEY);
    if (stored === "collapsed" || stored === "expanded") return stored;
  } catch {
    // No storage: the choice made on this page, if any.
  }
  return memory ?? "expanded";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab's choice.
  const onStorage = (event: StorageEvent) => {
    if (event.key === ACCOUNT_SIDEBAR_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function write(pref: SidebarPref) {
  memory = pref;
  try {
    window.localStorage.setItem(ACCOUNT_SIDEBAR_KEY, pref);
  } catch {
    // Kept in memory for this page instead (above).
  }
  listeners.forEach((listener) => listener());
}

/** [collapsed, toggle]: expanded on the server and on first paint, then this browser's choice. */
export function useAccountSidebarCollapsed(): [boolean, () => void] {
  const pref = useSyncExternalStore(subscribe, read, () => "expanded" as const);
  const toggle = useCallback(() => write(read() === "collapsed" ? "expanded" : "collapsed"), []);
  return [pref === "collapsed", toggle];
}
