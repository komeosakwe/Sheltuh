import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { brand, dark, radius, space, TARGET_MIN } from "~/theme/tokens";
import { Dots } from "./Dots";
import { Icon, type IconName } from "./Icon";

/** Each tab route's icon (its label is the screen's `tabBarAccessibilityLabel`, else its `title`). */
const ICONS: Record<string, IconName> = { index: "scene", search: "search", post: "post", saved: "saved", me: "me" };

/** The floating bar's own side padding (inside its 1pt border). */
const BAR_PADDING = space(1);
/** The selected highlight's widest. */
const HIGHLIGHT_MAX = 64;

/**
 * The selected highlight's width in a floating bar `barWidth` wide holding `tabs` tabs: `min(64, cell − 8)`, so it
 * fits five tabs at 320 (a 54.4 cell: 46). Before the bar is measured: 64.
 */
export function highlightWidth(barWidth: number | null, tabs: number): number {
  if (barWidth === null || tabs <= 0) return HIGHLIGHT_MAX;
  const cell = (barWidth - 2 - 2 * BAR_PADDING) / tabs;
  return Math.max(0, Math.min(HIGHLIGHT_MAX, Math.floor(cell - space(1))));
}

/** The bar's row height, above the bottom safe area. */
export const TAB_BAR_HEIGHT = 56;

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
 * The fan side's tab bar (docs/design/app-fan-b1.md §5.2): icon-only tabs at least 48pt, each a "tab" with its
 * name and selected state. `FanLook.tabBar` (the look in scope; the owner keeps the floating bar everywhere): the Figma's floating pill bar, the selected tab an orange icon on a
 * highlight; or a full-width bar, the selected tab white with the two dots. Either way the bar sits below the
 * screen, not over it (the tabs lay it out after the screen), so nothing scrolls behind it; the floating pill
 * keeps its own black strip around it down to the bottom safe area. Re-tapping the selected tab scrolls its list to
 * the top (the screen listens for `tabPress`).
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const keyboardShown = useKeyboardShown();
  const floating = useFanLook().tabBar === "floating";
  const [barWidth, setBarWidth] = useState<number | null>(null);
  if (keyboardShown) return null;
  const pillWidth = highlightWidth(barWidth, state.routes.length);
  return (
    <View
      testID="tab-bar"
      style={
        floating
          ? [styles.floatingStrip, { paddingBottom: insets.bottom + space(1), paddingLeft: insets.left + space(2), paddingRight: insets.right + space(2) }]
          : [styles.bar, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]
      }
    >
      <View
        testID="tab-list"
        accessibilityRole="tablist"
        style={[styles.row, floating && styles.floatingBar]}
        onLayout={(layout) => setBarWidth(layout.nativeEvent.layout.width)}
      >
        {state.routes.map((route, index) => {
          const selected = index === state.index;
          const options = descriptors[route.key]?.options;
          const title = options?.title ?? route.name;
          const label = options?.tabBarAccessibilityLabel ?? title;
          const onPress = () => {
            const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!selected && !event.defaultPrevented) navigateToTab(route.key);
          };
          const iconColor = selected ? (floating ? brand.signal : dark.foreground) : dark.muted;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              accessibilityShowsLargeContentViewer
              accessibilityLargeContentTitle={title}
              onPress={onPress}
              onLongPress={() => emitter.emit({ type: "tabLongPress", target: route.key })}
              style={styles.tab}
            >
              {({ pressed }) => (
                <View
                  testID={`tab-mark-${route.name}`}
                  style={[
                    styles.mark,
                    floating && selected && [styles.pill, { width: pillWidth }],
                    (pressed || (floating && selected)) && { backgroundColor: dark.hover },
                  ]}
                >
                  <Icon name={ICONS[route.name] ?? "scene"} color={iconColor} />
                  {floating ? null : <View style={styles.dotSlot}>{selected ? <Dots /> : null}</View>}
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: dark.background, borderTopWidth: 1, borderTopColor: dark.surfaceBorder },
  floatingStrip: { backgroundColor: dark.background, paddingTop: space(1) },
  floatingBar: {
    backgroundColor: dark.card,
    borderWidth: 1,
    borderColor: dark.surfaceBorder,
    borderRadius: 999,
    paddingHorizontal: BAR_PADDING,
    overflow: "hidden",
  },
  row: { flexDirection: "row", minHeight: TAB_BAR_HEIGHT },
  tab: { flex: 1, minHeight: TARGET_MIN, alignItems: "center", justifyContent: "center" },
  mark: { width: 48, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.control, paddingTop: space(0.5) },
  pill: { borderRadius: 999, paddingTop: 0 },
  dotSlot: { width: 12, height: 4, marginTop: 6, alignItems: "center" },
});
