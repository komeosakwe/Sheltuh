import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brand, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "./AppText";
import { UMark } from "./UMark";

interface Props {
  /** The screen's name, read first by VoiceOver (a header). */
  title: string;
  /** Shown as "‹ {label}" before the mark; omitted on the first screen. */
  back?: { label: string; onPress: () => void };
  /** One action at the end of the bar (e.g. Sign out). */
  action?: { label: string; onPress: () => void; hint?: string };
  children?: ReactNode;
}

/**
 * The black bar every screen starts with (the web's header is an ink section in both themes): the ü mark, the
 * screen's title, and at most a way back and one action, each at least 48pt. No orange here: a screen's one
 * orange action is in its content.
 */
export function AppHeader({ title, back, action }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={styles.row}>
        {back ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={back.label}
            onPress={back.onPress}
            hitSlop={4}
            style={({ pressed }) => [styles.target, pressed && styles.pressed]}
          >
            <AppText variant="button" style={styles.ink}>
              ‹ {back.label}
            </AppText>
          </Pressable>
        ) : (
          <View style={styles.mark} accessible accessibilityRole="image" accessibilityLabel="Sheltüh">
            <UMark size={28} color={brand.paper} />
          </View>
        )}
        <View style={styles.titleBox}>
          <AppText accessibilityRole="header" variant="subheading" style={styles.ink} numberOfLines={2}>
            {title}
          </AppText>
        </View>
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            accessibilityHint={action.hint}
            onPress={action.onPress}
            hitSlop={4}
            style={({ pressed }) => [styles.target, styles.actionTarget, pressed && styles.pressed]}
          >
            <AppText variant="button" style={[styles.ink, styles.underline]}>
              {action.label}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: brand.ink },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    paddingHorizontal: space(2),
    paddingVertical: space(0.5),
    columnGap: space(1.5),
  },
  mark: { minHeight: TARGET_MIN, justifyContent: "center" },
  titleBox: { flexShrink: 1, flexGrow: 1, paddingVertical: space(0.5) },
  target: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center" },
  actionTarget: { alignItems: "flex-end" },
  pressed: { opacity: 0.7 },
  ink: { color: brand.paper },
  underline: { textDecorationLine: "underline" },
});
