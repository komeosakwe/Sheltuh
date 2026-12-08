import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { Icon } from "~/ui/Icon";

interface Props {
  onBack: () => void;
  /** The header's one action at the right (Share, B1.2). */
  share?: { label: string; onPress: () => void };
  /** The content has scrolled under it: a 1pt line shows. */
  divided?: boolean;
}

/**
 * A fan stack screen's header (docs/design/app-fan-b1.md §6.1): Back at the left, at most Share at the right, no
 * title (the screen's own heading follows).
 */
export function FanHeader({ onBack, share, divided = false }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: insets.top, backgroundColor: palette.background, borderBottomColor: divided ? palette.surfaceBorder : palette.background },
      ]}
    >
      <View style={[styles.row, { paddingLeft: space(1) + insets.left, paddingRight: space(1) + insets.right }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          style={({ pressed }) => [styles.target, pressed && { backgroundColor: palette.hover }]}
        >
          <Icon name="back" color={palette.foreground} />
        </Pressable>
        {share ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={share.label}
            onPress={share.onPress}
            style={({ pressed }) => [styles.target, pressed && { backgroundColor: palette.hover }]}
          >
            <Icon name="share" color={palette.foreground} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1 },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  target: { width: TARGET_MIN, height: TARGET_MIN, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});
