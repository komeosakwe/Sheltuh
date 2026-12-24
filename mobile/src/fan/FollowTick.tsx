import { useEffect, useState, type Ref } from "react";
import { Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { usePalette } from "~/theme/palette";
import { brand, radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { useReducedMotion } from "~/ui/useReducedMotion";

interface Props {
  following: boolean;
  /** Its words before following: "Follow", or the ended event's "Follow host". */
  words: string;
  /** `s`: the host row's 32 outline button; `l`: the ended event's 48 orange one. */
  size: "s" | "l";
  accessibilityLabel: string;
  hint?: string;
  pending: boolean;
  onPress: () => void;
  ref?: Ref<PressableInstance>;
}

/** How long the words take to close to the tick (and to open again). */
export const TICK_MS = 200;

/** `pad`: each side with the words, then with the tick alone: 48 across either way. */
const SIZES = {
  s: { height: 32, icon: 16, pad: 16, tickPad: 16, minWidth: 80, text: "fBodySStrong" },
  l: { height: TARGET_MIN, icon: 20, pad: 24, tickPad: 14, minWidth: TARGET_MIN, text: "fBodyMStrong" },
} as const;

/**
 * The event page's Follow: its words, which close down to a tick alone once the host is followed, and open again on
 * unfollowing (at once under Reduce Motion). Still a 48pt target as a tick, and still named in full ("Following
 * {host}").
 */
export function FollowTick({ following, words, size, accessibilityLabel, hint, pending, onPress, ref }: Props) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const { height, icon, pad, tickPad, minWidth, text } = SIZES[size];
  const [wordsWidth, setWordsWidth] = useState(0);
  // 1: the words; 0: the tick.
  const open = useSharedValue(following ? 0 : 1);
  useEffect(() => {
    const to = following ? 0 : 1;
    open.set(reducedMotion ? to : withTiming(to, { duration: TICK_MS }));
  }, [following, open, reducedMotion]);

  const box = useAnimatedStyle(() => {
    const at = open.get();
    return { minWidth: TARGET_MIN + (minWidth - TARGET_MIN) * at, paddingHorizontal: tickPad + (pad - tickPad) * at };
  });
  const tick = useAnimatedStyle(() => ({ width: icon * (1 - open.get()), opacity: 1 - open.get() }));
  // Until they're measured the words take their own width; from then on, always a width: a style that stops giving one
  // leaves the last (0, as the tick) where it was.
  const label = useAnimatedStyle(() => {
    const at = open.get();
    return wordsWidth === 0 && at === 1 ? { opacity: 1 } : { width: wordsWidth * at, opacity: at };
  });

  const orange = size === "l" && !following;
  const line = following ? palette.foreground : brand.signal;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={hint}
      accessibilityState={{ busy: pending }}
      onPress={onPress}
      hitSlop={{ top: (TARGET_MIN - height) / 2, bottom: (TARGET_MIN - height) / 2 }}
      style={({ pressed }) => [styles.target, { minHeight: height }, pressed && styles.pressed]}
    >
      <Animated.View testID="follow-box" style={[styles.box, { minHeight: height, borderColor: line, backgroundColor: orange ? brand.signal : "transparent" }, box]}>
        <Animated.View testID="follow-tick" style={[styles.clip, tick]}>
          <Icon name="check" size={icon} color={palette.foreground} />
        </Animated.View>
        <Animated.View testID="follow-words" style={[styles.clip, label]}>
          {/* Keeps its own width as the box closes over it, so the words are cut off rather than wrapped. */}
          <View style={[styles.words, wordsWidth > 0 && { width: wordsWidth }]}>
            <AppText variant={text} numberOfLines={1} style={{ color: orange ? brand.signalForeground : brand.signal }}>
              {words}
            </AppText>
          </View>
        </Animated.View>
      </Animated.View>
      {/* The words' own width, from a copy nobody sees: the box closing over the shown ones narrows them (to 0). */}
      <View style={styles.measure} pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.measureRow}>
          <View testID="follow-measure" style={styles.words} onLayout={({ nativeEvent }) => setWordsWidth(Math.ceil(nativeEvent.layout.width))}>
            <AppText variant={text} numberOfLines={1}>
              {words}
            </AppText>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { alignSelf: "center" },
  box: { flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: radius.control, borderWidth: 1, paddingVertical: space(0.5) },
  clip: { flexDirection: "row", overflow: "hidden" },
  words: { flexShrink: 0 },
  // No size of its own, with room inside for the longest words at the largest text.
  measure: { position: "absolute", left: 0, top: 0, width: 0, height: 0, overflow: "hidden", opacity: 0 },
  measureRow: { position: "absolute", left: 0, top: 0, width: 600, flexDirection: "row" },
  pressed: { opacity: 0.8 },
});
