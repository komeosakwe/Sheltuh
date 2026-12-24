import type { Ref } from "react";
import { Pressable, StyleSheet, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { figma, radius, TARGET_MIN } from "~/theme/tokens";
import { Icon, type IconName } from "./Icon";

interface Props {
  icon: IconName;
  /** What a screen reader calls it ("Back", "Share Neon Static"). */
  label: string;
  onPress: () => void;
  /** A toggle's state (Save): said as "Selected". */
  selected?: boolean;
  /** A request is out (said as busy; taps still reach `onPress`). */
  busy?: boolean;
  hint?: string;
  /** Can't be used right now (the delete screen's Back while deleting): dimmed, said as dimmed, taps ignored. */
  disabled?: boolean;
  /** For giving focus back to it (a sheet it opened). */
  ref?: Ref<PressableInstance>;
  /** App v8's bare row icons (a feed post's heart and share, 16 apart): a 24 box, its touch area 48 by hit slop; 16: an event tile's heart. */
  compact?: boolean | 16;
  /** The icon's colour (default `foreground`). */
  color?: string;
  /**
   * App v8's square glass icon button (`App / Icon button`, radius 8, glass fill, 1pt white-16 stroke): 32 with an
   * 18 icon on a tile's photo or in a chip row, 40 with a 20 icon over a page's photo. Its touch area is 48 by slop.
   */
  glass?: 32 | 40;
}

/** A 48pt icon button (docs/design/app-fan-b1.md §6.1, §5.5): a 24 `foreground` icon, the pressed fill radius 8. */
export function IconButton({ icon, label, onPress, selected, busy, hint, disabled, ref, compact = false, color, glass }: Props) {
  const palette = usePalette();
  const state = selected === undefined && busy === undefined && disabled === undefined ? undefined : { selected, busy, disabled };
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={state}
      disabled={disabled}
      onPress={onPress}
      hitSlop={glass ? (TARGET_MIN - glass) / 2 : compact === 16 ? SMALL_SLOP : compact ? COMPACT_SLOP : undefined}
      style={({ pressed }) => [
        glass ? [styles.glass, { width: glass, height: glass }] : compact === 16 ? styles.small : compact ? styles.compact : styles.target,
        pressed && { backgroundColor: palette.hover },
      ]}
    >
      <Icon name={icon} size={glass === 32 ? 18 : glass === 40 ? 20 : compact === 16 ? 16 : undefined} color={disabled ? palette.muted : (color ?? palette.foreground)} />
    </Pressable>
  );
}

const COMPACT_SLOP = (TARGET_MIN - 24) / 2;
const SMALL_SLOP = (TARGET_MIN - 16) / 2;

const styles = StyleSheet.create({
  compact: { width: 24, height: 24, alignItems: "center", justifyContent: "center", borderRadius: 4 },
  small: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  glass: { alignItems: "center", justifyContent: "center", borderRadius: radius.control, backgroundColor: figma.glass, borderWidth: 1, borderColor: figma.glassStroke },
  target: { width: TARGET_MIN, height: TARGET_MIN, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});
