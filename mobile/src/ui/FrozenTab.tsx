import { usePathname } from "expo-router";
import { memo, useEffect, useState, type ReactNode } from "react";
import { Freeze } from "react-freeze";

/** Each tab's path, by its route name. */
const TAB_PATHS: Record<string, string> = { index: "/", search: "/search", post: "/post", saved: "/saved", me: "/me" };

/** The tab a path shows, or null for a page that isn't a tab (an event, a host). */
export function tabAt(pathname: string): string | null {
  for (const [tab, path] of Object.entries(TAB_PATHS)) if (path === pathname) return tab;
  return null;
}

/**
 * The tabs whose native views stay up while another tab shows: the map's. Freezing hides a tab with `display: none`,
 * and on iOS (the new architecture) a hidden view isn't mounted: React Native takes its native views down and builds
 * them again on the way back, and react-native-maps drops its MKMapView with them (RNMapsMapView prepareForRecycle). So
 * every return to the map waited for a new map, its tiles, every pin and the feed under it, after the bar had moved.
 */
const KEPT_UP = new Set(["index"]);

/** Its children as they were when `held` began, until it ends: not rendered from above, still mounted and on hand. */
const Held = memo(
  function Held({ children }: { held: boolean; children: ReactNode }) {
    return children;
  },
  (_before, next) => next.held,
);

/**
 * A tab's screen, at rest while another tab is showing: it keeps its state and scroll, but doesn't render again with
 * each tab switch until it's shown. A page opened over the tabs (an event) changes nothing: the tab under it stays as
 * it was, and is shown as it was on Back.
 * - The map (KEPT_UP) is held: still mounted, so there's no new map to build on the way back. That's read from the
 *   libraries' source for iOS; how quickly it's back on Android (Google's map, which react-native-maps may pause while
 *   its screen is out of the window) hasn't been measured on a phone. What it would go on doing out of sight is stopped
 *   by the screen itself: the person's location (ShownMap) and the minute's redraw (useShownNow).
 * - The others are frozen (react-freeze, what react-native-screens' `freezeOnBlur` uses): they render nothing at all,
 *   but their native views are built again when they show, which is why the photos and logos are kept in memory too
 *   and don't fade in from a cache (ui/image-cache.ts). A tab built ahead of its first visit (the tabs layout's
 *   `lazy: false`) renders once before it freezes, so it's ready when it's tapped.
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
  const away = built && (shown ?? lastTab) !== tab;
  if (KEPT_UP.has(tab)) return <Held held={away}>{children}</Held>;
  return <Freeze freeze={away}>{children}</Freeze>;
}
