import { usePathname } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Freeze } from "react-freeze";

/** Each tab's path, by its route name. */
const TAB_PATHS: Record<string, string> = { index: "/", search: "/search", post: "/post", saved: "/saved", me: "/me" };

/** The tab a path shows, or null for a page that isn't a tab (an event, a host). */
export function tabAt(pathname: string): string | null {
  for (const [tab, path] of Object.entries(TAB_PATHS)) if (path === pathname) return tab;
  return null;
}

/**
 * A tab's screen, frozen while another tab is showing: it keeps its state, scroll and map, but doesn't render
 * again until it's shown (react-freeze, what react-native-screens' `freezeOnBlur` uses). Without it, every tab
 * switch rendered every tab visited so far, the map and its pins too. A page opened over the tabs (an event)
 * freezes nothing new: the tab under it stays as it was, and is shown as it was on Back. A tab built ahead of its
 * first visit (the tabs layout's `lazy: false`) renders once before it freezes, so it's ready when it's tapped.
 *
 * React keeps a frozen tab's state, but React Native hides it with `display: none`, and on iOS (the new architecture)
 * a hidden view isn't mounted: its native views come down and are built again when the tab shows. That's why the
 * photos and logos are kept in memory too and don't fade in from a cache (ui/image-cache.ts).
 */
export function FrozenTab({ tab, children }: { tab: string; children: ReactNode }) {
  const shown = tabAt(usePathname());
  const [lastTab, setLastTab] = useState(shown ?? tab);
  if (shown !== null && shown !== lastTab) setLastTab(shown);
  const [built, setBuilt] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setBuilt(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <Freeze freeze={built && (shown ?? lastTab) !== tab}>{children}</Freeze>;
}
