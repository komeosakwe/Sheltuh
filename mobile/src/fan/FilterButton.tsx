import type { Ref } from "react";
import { Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { selectedLook } from "~/ui/Chip";
import { Dots } from "~/ui/Dots";
import { Icon } from "~/ui/Icon";

/**
 * Search's Filters button (docs/design/app-fan-b1.md §6.5): 48 × 48, radius 8, the `filter` mark; outlined with no
 * filters, the selected look (FanLook.selectedChip, in the look in scope) once any is set. Says how many are set.
 */
export function FilterButton({ count, onPress, ref }: { count: number; onPress: () => void; ref?: Ref<PressableInstance> }) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const set = count > 0;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel="Filters"
      accessibilityValue={{ text: set ? `${count} set` : "none" }}
      accessibilityHint="Opens filters"
      onPress={onPress}
      style={({ pressed }) => {
        if (set) {
          const look = selectedLook(fanLook, palette, pressed);
          return [styles.button, { backgroundColor: look.fill, borderColor: look.fill, opacity: look.opacity }];
        }
        return [styles.button, { borderColor: palette.foreground }, pressed && { backgroundColor: palette.hover }];
      }}
    >
      {({ pressed }) => {
        const look = selectedLook(fanLook, palette, pressed);
        return (
          <>
            {set && look.dots ? (
              <View style={styles.dots}>
                <Dots />
              </View>
            ) : null}
            <Icon name="filter" color={set ? look.ink : palette.foreground} />
          </>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: TARGET_MIN,
    height: TARGET_MIN,
    borderRadius: radius.control,
    borderWidth: strokeControl,
    alignItems: "center",
    justifyContent: "center",
  },
  // Above the mark, so the mark stays centred.
  dots: { position: "absolute", top: 5 },
});
