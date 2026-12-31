import { useEffect, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { brand, dotsJoinShift, motion } from "~/theme/tokens";
import { reducedFade, timing } from "./motion";

/**
 * The brand's two dots (two 4pt squares, radius 1, 2 apart, Signal Orange): the "selected" mark on tabs, chips and
 * day cells. Decoration: the control's state says it to a screen reader.
 */
export function Dots() {
  return (
    <View testID="dots" style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.dot} />
      <View style={styles.dot} />
    </View>
  );
}

/** App v8's `App / Dot motif`, by width: 48 (results, empty profiles) or 32 (over an event's title, empty states). */
const MOTIF = { 48: { dot: 15, gap: 18, radius: 4 }, 32: { dot: 10, gap: 12, radius: 3 } } as const;

/** The two dots drawn large, as App v8's dot motif: 48 by 15, or 32 by 10. Decoration, never read. */
export function DotMotif({ width = 48, color = brand.signal }: { width?: keyof typeof MOTIF; color?: string }) {
  const { dot, gap, radius } = MOTIF[width];
  const square = { width: dot, height: dot, borderRadius: radius, backgroundColor: color };
  return (
    <View testID="dot-motif" style={{ flexDirection: "row", columnGap: gap }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={square} />
      <View style={square} />
    </View>
  );
}

/**
 * The two dots coming together once, the brand's "connected" (the owner's 01 B and 07 D): the motif fades in (unless
 * `fade` is false, when something around it fades), then each dot slides toward the other over motion.mark with
 * ease-settle, from `joinDelay`, and holds. Under Reduce Motion the dots are joined and still, and only fade in
 * (motion.reduced). Transform and opacity on the native driver. Decoration, never read.
 */
export function JoiningDots({
  width = 48,
  color = brand.signal,
  fade = true,
  joinDelay = motion.quick,
  reducedMotion,
}: {
  width?: keyof typeof MOTIF;
  color?: string;
  fade?: boolean;
  joinDelay?: number;
  /** useMotionPreference's answer: null (not known yet) holds the dots apart, unmoving, until it is. */
  reducedMotion: boolean | null;
}) {
  const { dot, gap, radius } = MOTIF[width];
  const shift = dotsJoinShift(width);
  const [shown] = useState(() => new Animated.Value(fade ? 0 : 1));
  const [joined] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reducedMotion === null) return undefined;
    const runs: Animated.CompositeAnimation[] = [];
    if (reducedMotion) {
      joined.setValue(1);
      if (fade) runs.push(reducedFade(shown, 1));
    } else {
      if (fade) runs.push(timing(shown, 1, motion.quick, "out"));
      runs.push(timing(joined, 1, motion.mark, "settle", joinDelay));
    }
    const run = Animated.parallel(runs);
    run.start();
    return () => run.stop();
  }, [reducedMotion, fade, shown, joined, joinDelay]);
  const square = { width: dot, height: dot, borderRadius: radius, backgroundColor: color };
  const toward = (side: 1 | -1) => ({ transform: [{ translateX: joined.interpolate({ inputRange: [0, 1], outputRange: [0, side * shift] }) }] });
  return (
    <Animated.View
      testID="joining-dots"
      style={{ flexDirection: "row", columnGap: gap, opacity: shown }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View testID="joining-dot-left" style={[square, toward(1)]} />
      <Animated.View testID="joining-dot-right" style={[square, toward(-1)]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", columnGap: 2 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.signal },
});
