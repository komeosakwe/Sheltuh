import type { Ref } from "react";
import { Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { figma, radius, TARGET_MIN } from "~/theme/tokens";
import { selectedLook } from "~/ui/Chip";
import { Dots } from "~/ui/Dots";
import { Icon } from "~/ui/Icon";

/**
 * App v8's filter button (`Filter` in the top bar): a 32 glass square, radius 8, the 18pt sliders mark, its touch
 * area grown to 48; the selected look (FanLook.selectedChip) once any filter is set. Says how many are set.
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
      hitSlop={SLOP}
      style={({ pressed }) => {
        if (set) {
          const look = selectedLook(fanLook, palette, pressed);
          return [styles.button, { backgroundColor: look.fill, borderColor: look.fill, opacity: look.opacity }];
        }
        return [styles.button, { backgroundColor: figma.glass, borderColor: figma.glassStroke }, pressed && { backgroundColor: palette.hover }];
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
            <Icon name="filter" size={18} color={set ? look.ink : palette.foreground} />
          </>
        );
      }}
    </Pressable>
  );
}

const SIZE = 32;
const SLOP = (TARGET_MIN - SIZE) / 2;

const styles = StyleSheet.create({
  button: {
    width: SIZE,
    height: SIZE,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  // Above the mark, so the mark stays centred.
  dots: { position: "absolute", top: 2 },
});
