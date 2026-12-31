import { selectionAsync } from "expo-haptics";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useRef, useState } from "react";
import { Animated, Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useFanLook } from "~/theme/fan-look";
import { brand, dark, figma, motion, radius, space, TARGET_MIN, type } from "~/theme/tokens";
import { Dots } from "./Dots";
import { Icon, type IconName } from "./Icon";
import { timing } from "./motion";
import { useReducedMotion } from "./useReducedMotion";

/** Each tab route's icon (its label is the screen's `title`, said by `tabBarAccessibilityLabel` when it has one). */
const ICONS: Record<string, IconName> = { index: "scene", search: "search", post: "post", saved: "saved", me: "me" };

/** The open tab's icon, filled where App v8 fills it. */
const OPEN_ICONS: Record<string, IconName> = { ...ICONS, index: "sceneFilled", saved: "savedFilled", me: "meFilled" };

/** The tabs App v8 shows, in order: Map, Search, Saved and Me. Post isn't a tab (posting isn't in the MVP). */
const SHOWN = new Set(["index", "search", "saved", "me"]);

/** The brand bar's selected highlight's widest. */
const HIGHLIGHT_MAX = 64;
const BAR_PADDING = space(1);

/**
 * The brand bar's selected highlight's width in a bar `barWidth` wide holding `tabs` tabs: `min(64, cell − 8)`.
 * Before the bar is measured: 64.
 */
export function highlightWidth(barWidth: number | null, tabs: number): number {
  if (barWidth === null || tabs <= 0) return HIGHLIGHT_MAX;
  const cell = (barWidth - 2 - 2 * BAR_PADDING) / tabs;
  return Math.max(0, Math.min(HIGHLIGHT_MAX, Math.floor(cell - space(1))));
}

/** The floating bar's height (App v8: 8 padding, a 40 tab, a 1pt edge), above the bottom safe area. */
export const TAB_BAR_HEIGHT = 58;
/** How far the fade behind the floating bar reaches above it. */
const FADE_ABOVE = 48;

/**
 * The space a tab screen's scrolling content leaves at its end, so its last item clears the floating bar (which
 * sits over the screen): the bar, the bottom safe area and 24 more.
 */
export function useTabBarSpace(): number {
  const insets = useSafeAreaInsets();
  const floating = useFanLook().tabBar === "floating";
  return floating ? TAB_BAR_HEIGHT + barBottom(insets.bottom) + space(3) : space(4);
}

/** The floating bar's gap below it: the home indicator's safe area, or 8 on a phone without one. */
function barBottom(insetBottom: number): number {
  return Math.max(insetBottom, space(1));
}

/** One floating tab's width in a bar `barWidth` wide holding `tabs` tabs: inside its 1pt edge and 8 of padding. */
export function tabCellWidth(barWidth: number, tabs: number): number {
  return tabs > 0 ? Math.max(0, (barWidth - 2 - 2 * BAR_PADDING) / tabs) : 0;
}

/**
 * A floating tab's face: App v8's selected square (radius 8, white-16, the whole tab) under its icon and name, and
 * the icon and name grey, with an orange copy over them while it's the tab shown. Changing tab, the old square fades
 * out where it is while the new one fades in, motion.quick with ease-out on the native driver; nothing travels (the
 * owner's 09 C, "the pill cross-fades"). The orange changes at once, on the touch. Reduce Motion: the square jumps.
 */
function TabFace({ icon, openIcon, title, at, on, reducedMotion }: { icon: IconName; openIcon: IconName; title: string; at: number; on: boolean; reducedMotion: boolean }) {
  const [square] = useState(() => new Animated.Value(on ? 1 : 0));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    if (reducedMotion) {
      square.setValue(on ? 1 : 0);
      return undefined;
    }
    const run = timing(square, on ? 1 : 0, motion.quick, "out");
    run.start();
    return () => run.stop();
  }, [on, reducedMotion, square]);
  return (
    <>
      <Animated.View testID={`tab-square-${at}`} pointerEvents="none" style={[styles.indicator, { opacity: square }]} />
      <Icon name={icon} color={dark.muted} />
      <Text style={[type.fLabel, { color: dark.muted }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {title}
      </Text>
      <View testID={`tab-tint-${at}`} style={[styles.tint, { opacity: on ? 1 : 0 }]} pointerEvents="none">
        <Icon name={openIcon} color={brand.signal} />
        <Text style={[type.fLabel, { color: brand.signal }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {title}
        </Text>
      </View>
    </>
  );
}

/**
 * A light tick on a tab change, where the phone has haptics on. Best effort: no Taptic Engine, or haptics off,
 * simply means no tick, and that must never stop the tab changing, so a failure is dropped here on purpose.
 */
function tick() {
  selectionAsync().catch(() => undefined);
}

/** Whether the keyboard is open (Android hides the bar while it is). */
function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", () => setShown(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setShown(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return shown;
}

/**
 * The fan side's tab bar. `FanLook.tabBar` `floating` (App v8, the default): a 358-wide glass bar floating over the
 * screen, 16 from each side, radius 16, each tab its icon over its name, the selected one orange on a radius-8
 * square that cross-fades from tab to tab (it jumps with Reduce Motion on); no "+" between the tabs; a fade to black behind it so the content under it stays quiet (screens leave `useTabBarSpace()` at their
 * end). `bar` (the brand rule): full width below the screen, icons only, the selected tab white with the two dots.
 * Re-tapping the selected tab scrolls its list to the top (the screen listens for `tabPress`).
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  // The tab a touch-down already selected, so its release isn't taken as a re-tap.
  const pressedIn = useRef<string | null>(null);
  const keyboardShown = useKeyboardShown();
  const floating = useFanLook().tabBar === "floating";
  const reducedMotion = useReducedMotion();
  const [barWidth, setBarWidth] = useState<number | null>(null);
  const routes = state.routes.filter((route) => SHOWN.has(route.name));
  const selectedAt = routes.findIndex((route) => route.key === state.routes[state.index]?.key);
  // The tab the bar shows: a press shows it at once (before the navigation it starts), and every other change (a
  // link, Back) follows the selected route.
  const [shownAt, setShownAt] = useState(selectedAt);
  const [followed, setFollowed] = useState(selectedAt);
  if (followed !== selectedAt) {
    setFollowed(selectedAt);
    setShownAt(selectedAt);
  }
  if (keyboardShown) return null;
  const pillWidth = highlightWidth(barWidth, routes.length);
  const bottom = barBottom(insets.bottom);
  return (
    <View
      testID="tab-bar"
      pointerEvents="box-none"
      style={
        floating
          ? [styles.floatingStrip, { height: FADE_ABOVE + TAB_BAR_HEIGHT + bottom, paddingBottom: bottom, paddingLeft: insets.left + space(2), paddingRight: insets.right + space(2) }]
          : [styles.bar, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]
      }
    >
      {floating ? <Fade /> : null}
      <View
        testID="tab-list"
        accessibilityRole="tablist"
        style={[styles.row, floating && styles.floatingBar]}
        onLayout={(layout) => setBarWidth(layout.nativeEvent.layout.width)}
      >
        {routes.map((route, at) => {
          const selected = route.key === state.routes[state.index]?.key;
          const options = descriptors[route.key]?.options;
          const title = options?.title ?? route.name;
          const label = options?.tabBarAccessibilityLabel ?? title;
          // A tab is chosen as the finger lands (as UIKit's tab bar does): the colour changes and the squares start
          // their cross-fade (on the native driver) at once, with the tick, and the navigation follows once a frame is
          // drawn, so the screen coming in never holds them up. A screen reader's activation (no touch-down) comes
          // through onPress.
          const select = () => {
            const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (event.defaultPrevented) return;
            setShownAt(at);
            tick();
            // After the next frame is drawn (the fade's first step in it), not in it.
            requestAnimationFrame(() => setTimeout(() => navigateToTab(route.key), 0));
          };
          const onPressIn = () => {
            pressedIn.current = selected ? null : route.key;
            if (!selected) select();
          };
          const onPress = () => {
            if (pressedIn.current === route.key) {
              pressedIn.current = null;
              return;
            }
            // Re-tapping the tab showing: its screen scrolls to the top (it listens for tabPress).
            if (selected) emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            else select();
          };
          const tint = selected ? (floating ? brand.signal : dark.foreground) : dark.muted;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              accessibilityShowsLargeContentViewer
              accessibilityLargeContentTitle={title}
              onPressIn={onPressIn}
              onPress={onPress}
              onLongPress={() => emitter.emit({ type: "tabLongPress", target: route.key })}
              // The bar's 8 of padding is the floating tab's too: 56 tall to touch.
              hitSlop={floating ? { top: 8, bottom: 8 } : undefined}
              style={floating ? styles.floatingTab : styles.tab}
            >
              {({ pressed }) =>
                floating ? (
                  <View testID={`tab-mark-${route.name}`} style={styles.square}>
                    <TabFace
                      icon={ICONS[route.name] ?? "scene"}
                      openIcon={OPEN_ICONS[route.name] ?? "sceneFilled"}
                      title={title}
                      at={at}
                      on={at === shownAt}
                      reducedMotion={reducedMotion}
                    />
                  </View>
                ) : (
                  <View
                    testID={`tab-mark-${route.name}`}
                    style={[styles.mark, pressed && { backgroundColor: dark.hover }, { minWidth: pillWidth }]}
                  >
                    <Icon name={ICONS[route.name] ?? "scene"} color={tint} />
                    <View style={styles.dotSlot}>{selected ? <Dots /> : null}</View>
                  </View>
                )
              }
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** The floating bar's tabs, for a page over them. */
const TABS = [
  { name: "index", title: "Map", href: "/" },
  { name: "search", title: "Search", href: "/search" },
  { name: "saved", title: "Saved", href: "/saved" },
  { name: "me", title: "Me", href: "/me" },
] as const;

/**
 * The same bar on a page over the tabs, where App v8 draws it (U1): Map marked, as the frame has it. It's only a way back: each name
 * leaves the page for that tab, so these are links, and nothing here is "selected" to a screen reader.
 */
export function StackTabBar({ marked = "index", onOpen }: { marked?: (typeof TABS)[number]["name"]; onOpen: (href: (typeof TABS)[number]["href"]) => void }) {
  const insets = useSafeAreaInsets();
  const bottom = barBottom(insets.bottom);
  return (
    <View
      testID="stack-tab-bar"
      pointerEvents="box-none"
      style={[styles.floatingStrip, { height: FADE_ABOVE + TAB_BAR_HEIGHT + bottom, paddingBottom: bottom, paddingLeft: insets.left + space(2), paddingRight: insets.right + space(2) }]}
    >
      <Fade />
      <View style={[styles.row, styles.floatingBar]}>
        {TABS.map((tab) => {
          const tint = tab.name === marked ? brand.signal : dark.muted;
          return (
            <Pressable key={tab.name} accessibilityRole="link" accessibilityLabel={tab.title} onPress={() => onOpen(tab.href)} hitSlop={{ top: 8, bottom: 8 }} style={styles.floatingTab}>
              {({ pressed }) => (
                <View style={[styles.square, (tab.name === marked || pressed) && { backgroundColor: figma.selected }]}>
                  <Icon name={(tab.name === marked ? OPEN_ICONS : ICONS)[tab.name] ?? "scene"} color={tint} />
                  <Text style={[type.fLabel, { color: tint }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                    {tab.title}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** App v8's "Fade behind nav": clear at the top, 90% black halfway, black at the bottom. */
function Fade() {
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none" pointerEvents="none">
      <Defs>
        <LinearGradient id="tab-fade" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#000000" stopOpacity={0} />
          <Stop offset="0.5" stopColor="#000000" stopOpacity={0.9} />
          <Stop offset="1" stopColor="#000000" stopOpacity={1} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#tab-fade)" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: dark.background, borderTopWidth: 1, borderTopColor: dark.surfaceBorder },
  floatingStrip: { position: "absolute", left: 0, right: 0, bottom: 0, justifyContent: "flex-end" },
  floatingBar: {
    backgroundColor: figma.nav,
    borderWidth: 1,
    borderColor: figma.navStroke,
    borderRadius: figma.barRadius,
    padding: space(1),
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
  },
  row: { flexDirection: "row" },
  // The selected square: the whole tab, under its icon and name.
  indicator: { ...StyleSheet.absoluteFill, borderRadius: radius.control, backgroundColor: figma.selected },
  tab: { flex: 1, minHeight: TARGET_MIN, alignItems: "center", justifyContent: "center" },
  // Each tab fills its quarter; the 40 square plus the bar's 8 padding makes a 48+ target.
  floatingTab: { flex: 1, minHeight: 40 },
  tint: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  square: { flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.control, overflow: "hidden" },
  mark: { width: 48, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.control, paddingTop: space(0.5) },
  dotSlot: { width: 12, height: 4, marginTop: 6, alignItems: "center" },
});
