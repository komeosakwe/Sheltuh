import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import { brand, dark, fanLook, radius, space, TARGET_MIN } from "~/theme/tokens";
import { Dots } from "./Dots";
import { Icon, type IconName } from "./Icon";

/** Each tab route's icon (its label is the screen's `title`). */
const ICONS: Record<string, IconName> = { index: "scene", search: "search", me: "me" };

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
 * name and selected state; the selected one white with the two dots. `fanLook.tabBar` switches to the Figma's
 * floating pill bar with an orange icon on a highlight. Re-tapping the selected tab scrolls its list to the top
 * (the screen listens for `tabPress`).
 */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const keyboardShown = useKeyboardShown();
  if (keyboardShown) return null;
  const floating = fanLook.tabBar === "floating";
  return (
    <View
      style={[
        floating ? styles.floatingBar : styles.bar,
        floating ? { marginBottom: insets.bottom + space(1) } : { paddingBottom: insets.bottom },
        { paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      <View accessibilityRole="tablist" style={styles.row}>
        {state.routes.map((route, index) => {
          const selected = index === state.index;
          const options = descriptors[route.key]?.options;
          const label = options?.title ?? route.name;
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
              accessibilityLargeContentTitle={label}
              onPress={onPress}
              onLongPress={() => emitter.emit({ type: "tabLongPress", target: route.key })}
              style={styles.tab}
            >
              {({ pressed }) => (
                <View
                  style={[
                    styles.mark,
                    floating && selected && styles.pill,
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
  floatingBar: {
    backgroundColor: dark.card,
    borderWidth: 1,
    borderColor: dark.surfaceBorder,
    borderRadius: 999,
    marginHorizontal: space(2),
    paddingHorizontal: space(1),
    overflow: "hidden",
  },
  row: { flexDirection: "row", minHeight: TAB_BAR_HEIGHT },
  tab: { flex: 1, minHeight: TARGET_MIN, alignItems: "center", justifyContent: "center" },
  mark: { width: 48, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.control, paddingTop: space(0.5) },
  pill: { width: 64, borderRadius: 999, paddingTop: 0 },
  dotSlot: { width: 12, height: 4, marginTop: 6, alignItems: "center" },
});
