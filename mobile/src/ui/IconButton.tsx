import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { Animated, Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { figma, motion, radius, TARGET_MIN } from "~/theme/tokens";
import { Icon, type IconName } from "./Icon";
import { reducedFade, timing } from "./motion";
import { useReducedMotion } from "./useReducedMotion";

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
  /**
   * Save's fill settling in (the owner's 02 B): each new `key` (a tap that saved) grows the icon from 60% to full
   * inside `outline` over motion.quick with ease-settle. Reduce Motion: the icon fades in over motion.reduced instead.
   */
  settle?: { key: number; outline: IconName };
}

/** A 48pt icon button (docs/design/app-fan-b1.md §6.1, §5.5): a 24 `foreground` icon, the pressed fill radius 8. */
export function IconButton({ icon, label, onPress, selected, busy, hint, disabled, ref, compact = false, color, glass, settle }: Props) {
  const palette = usePalette();
  const size = glass === 32 ? 18 : glass === 40 ? 20 : compact === 16 ? 16 : undefined;
  const tint = disabled ? palette.muted : (color ?? palette.foreground);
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
      {settle ? (
        <SettlingIcon icon={icon} outline={settle.outline} settleKey={settle.key} size={size} color={tint} />
      ) : (
        <Icon name={icon} size={size} color={tint} />
      )}
    </Pressable>
  );
}

/** `settle`'s icon: still until its key changes, then the fill grows inside the outline (or, Reduce Motion, fades). */
function SettlingIcon({ icon, outline, settleKey, size, color }: { icon: IconName; outline: IconName; settleKey: number; size: number | undefined; color: string }) {
  const fill = useSettle(settleKey);
  return (
    <View>
      <Icon name={outline} size={size} color={color} />
      <Animated.View testID="icon-settle" style={[StyleSheet.absoluteFill, fill]}>
        <Icon name={icon} size={size} color={color} />
      </Animated.View>
    </View>
  );
}

function useSettle(key: number) {
  const reducedMotion = useReducedMotion();
  const [grow] = useState(() => new Animated.Value(1));
  const [shown] = useState(() => new Animated.Value(1));
  const last = useRef(key);
  // Before the frame is drawn, so the new fill never shows full-size first.
  useLayoutEffect(() => {
    if (key === last.current) return;
    last.current = key;
    let run: Animated.CompositeAnimation;
    if (reducedMotion) {
      grow.setValue(1);
      shown.setValue(0);
      run = reducedFade(shown, 1);
    } else {
      shown.setValue(1);
      grow.setValue(0);
      run = timing(grow, 1, motion.quick, "settle");
    }
    run.start();
    // Cut short (another tap, or leaving): straight to the end, never left part-grown.
    return () => {
      run.stop();
      grow.setValue(1);
      shown.setValue(1);
    };
  }, [key, reducedMotion, grow, shown]);
  return { opacity: shown, transform: [{ scale: grow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] };
}

const COMPACT_SLOP = (TARGET_MIN - 24) / 2;
const SMALL_SLOP = (TARGET_MIN - 16) / 2;

const styles = StyleSheet.create({
  compact: { width: 24, height: 24, alignItems: "center", justifyContent: "center", borderRadius: 4 },
  small: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  glass: { alignItems: "center", justifyContent: "center", borderRadius: radius.control, backgroundColor: figma.glass, borderWidth: 1, borderColor: figma.glassStroke },
  target: { width: TARGET_MIN, height: TARGET_MIN, alignItems: "center", justifyContent: "center", borderRadius: radius.control },
});
