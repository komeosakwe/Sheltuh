import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useReducedMotion, Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming, type DerivedValue, type SharedValue } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { U_MARK_HEIGHT, U_MARK_PATH, U_MARK_VIEW_BOX, U_MARK_WIDTH } from "~/brand/u-mark-path";
import { brand, space } from "~/theme/tokens";

/**
 * The supplied Ü (src/brand/u-mark-path.ts, public/brand/sheltuh-u-upper.svg) in its three parts, unchanged: the U, the
 * right dot and the left dot. Only the dot's own path moves, so the mark is never redrawn.
 */
export function markParts(path: string = U_MARK_PATH): { body: string; rightDot: string; leftDot: string } {
  const parts = path.split(/(?= M )/);
  // The artwork's subpaths: the glyph's empty origin move, the U, the right dot, the left dot.
  return { body: parts.slice(0, 2).join(""), rightDot: parts[2] ?? "", leftDot: parts.slice(3).join("") };
}

/** Where the dots' middle sits down the mark (their centre line at y 211.8, 7.5 below the view box's top at 204.325, of its 98.749). */
const DOT_LINE = "7.58%";

export interface Track {
  /** Times, 0 to 1 of the whole run. */
  at: number[];
  values: number[];
}

/**
 * The wink, as fractions of its 0.8s: the right dot's height (1 open, 0.1 a line) holds, closes, stays shut a beat
 * and opens again. The same wink everywhere: the opening page's Ü and the sign-in screens' two dots.
 */
export const WINK = {
  duration: 800,
  eye: { at: [0, 0.3, 0.42, 0.52, 0.72, 1], values: [1, 1, 0.1, 0.1, 1, 1] },
} satisfies { duration: number; eye: Track };

/** A track's value at `t` (0 to 1), straight between its keyframes (on the UI thread, and for still frames and tests). */
export function valueAt(track: Track, t: number): number {
  "worklet";
  const { at, values } = track;
  if (t <= (at[0] ?? 0)) return values[0] ?? 1;
  for (let i = 1; i < at.length; i += 1) {
    const from = at[i - 1] ?? 0;
    const to = at[i] ?? 1;
    if (t <= to) return (values[i - 1] ?? 1) + ((values[i] ?? 1) - (values[i - 1] ?? 1)) * ((t - from) / Math.max(to - from, 1e-6));
  }
  return values[values.length - 1] ?? 1;
}

/** The right dot's style while a wink runs (`progress` 0 to 1): squashed towards its own middle. */
function useEye(progress: SharedValue<number> | DerivedValue<number>) {
  return useAnimatedStyle(() => ({ transform: [{ scaleY: valueAt(WINK.eye, progress.value) }] }));
}

/** The Ü in signal orange, `height` tall, its right dot winking as `progress` runs 0 to 1. */
export function WinkMark({ height, progress }: { height: number; progress: SharedValue<number> | DerivedValue<number> }) {
  const parts = markParts();
  const width = (height * U_MARK_WIDTH) / U_MARK_HEIGHT;
  const eye = useEye(progress);
  const layer = (d: string) => (
    <Svg width={width} height={height} viewBox={U_MARK_VIEW_BOX} fill={brand.signal}>
      <Path d={d} />
    </Svg>
  );
  return (
    <View style={{ width, height }}>
      <View style={StyleSheet.absoluteFill}>{layer(`${parts.body}${parts.leftDot}`)}</View>
      <Animated.View testID="wink-eye" style={[StyleSheet.absoluteFill, { transformOrigin: `50% ${DOT_LINE}` }, eye]}>
        {layer(parts.rightDot)}
      </Animated.View>
    </View>
  );
}

/** How long the sign-in screens' dots wait before they wink (the screen settles first). */
export const DOTS_WINK_DELAY = 400;

/**
 * The account screens' two-dot mark (A2–A6: two 16 squares, radius 4, 16 apart, signal orange), the right one winking
 * once as the screen opens: the opening page's wink. No wink with Reduce Motion on (read as it opens, Reanimated's own
 * reading). Decoration: screen readers skip it.
 */
export function WinkingDots() {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) {
      progress.set(0);
      return;
    }
    progress.set(withDelay(DOTS_WINK_DELAY, withTiming(1, { duration: WINK.duration, easing: Easing.linear })));
  }, [progress, reducedMotion]);
  const eye = useEye(progress);
  return (
    <View testID="two-dots" style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.dot} />
      <Animated.View testID="two-dots-eye" style={[styles.dot, eye]} />
    </View>
  );
}

const styles = StyleSheet.create({
  dots: { flexDirection: "row", columnGap: space(2), marginBottom: space(2) },
  dot: { width: 16, height: 16, borderRadius: 4, backgroundColor: brand.signal },
});
