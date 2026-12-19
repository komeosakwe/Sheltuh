import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { U_MARK_PATH, U_MARK_VIEW_BOX } from "~/brand/u-mark-path";
import { brand } from "~/theme/tokens";
import { useReducedMotion } from "./useReducedMotion";

/**
 * The launch wink's options (the owner picks one): `wink`, the right dot winks once; `pop`, the Ü gives a small hop
 * then winks; `double`, a quick wink then a slower one. Change this to switch.
 */
export type WinkVariant = "wink" | "pop" | "double";
export const WINK_VARIANT: WinkVariant = "wink";

/**
 * The supplied Ü (src/brand/u-mark-path.ts, public/brand/sheltuh-u.svg) in its three parts, unchanged: the U, the
 * right dot and the left dot. Only the dot's own path moves, so the mark is never redrawn.
 */
export function markParts(path: string = U_MARK_PATH): { body: string; rightDot: string; leftDot: string } {
  const parts = path.split(/(?= M )/);
  // The artwork's subpaths: a stray move, the U, the right dot, the left dot, a stray move.
  return { body: parts.slice(0, 2).join(""), rightDot: parts[2] ?? "", leftDot: parts.slice(3).join("") };
}

/** Where the dots' middle sits down the mark (their centre line at y 282.4 of the 100.391-tall view box). */
const DOT_LINE = "9.75%";
/** The splash draws the Ü 140pt tall (scripts/make-icons.mjs: 560 of a 576 square, at 144): the same here. */
export const WINK_MARK_HEIGHT = 140;
const MARK_WIDTH = (WINK_MARK_HEIGHT * 66.741) / 100.391;

interface Track {
  /** Times, 0 to 1 of the whole run. */
  at: number[];
  values: number[];
}

/** One option's run: how long it takes, the winking dot's height (1 open, 0.1 a line), the Ü's size and the fade. */
export interface WinkRun {
  duration: number;
  eye: Track;
  mark: Track;
  fade: Track;
}

/** Each option's keyframes, as fractions of its run (the fade out at the end shows the map). */
export const WINK_RUNS: Record<WinkVariant, WinkRun> = {
  wink: {
    duration: 1100,
    eye: { at: [0, 0.25, 0.33, 0.4, 0.55, 1], values: [1, 1, 0.1, 0.1, 1, 1] },
    mark: { at: [0, 1], values: [1, 1] },
    fade: { at: [0, 0.78, 1], values: [1, 1, 0] },
  },
  pop: {
    duration: 1300,
    eye: { at: [0, 0.4, 0.47, 0.53, 0.66, 1], values: [1, 1, 0.1, 0.1, 1, 1] },
    mark: { at: [0, 0.12, 0.24, 0.32, 1], values: [1, 1.08, 0.98, 1, 1] },
    fade: { at: [0, 0.8, 1], values: [1, 1, 0] },
  },
  double: {
    duration: 1500,
    eye: { at: [0, 0.18, 0.23, 0.3, 0.42, 0.49, 0.56, 0.68, 1], values: [1, 1, 0.1, 1, 1, 0.1, 0.1, 1, 1] },
    mark: { at: [0, 1], values: [1, 1] },
    fade: { at: [0, 0.84, 1], values: [1, 1, 0] },
  },
};

/** A track's value at `t` (0 to 1), straight between its keyframes: for still frames and tests. */
export function valueAt(track: Track, t: number): number {
  const { at, values } = track;
  if (t <= (at[0] ?? 0)) return values[0] ?? 1;
  for (let i = 1; i < at.length; i += 1) {
    const [from, to] = [at[i - 1] ?? 0, at[i] ?? 1];
    if (t <= to) return (values[i - 1] ?? 1) + ((values[i] ?? 1) - (values[i - 1] ?? 1)) * ((t - from) / Math.max(to - from, 1e-6));
  }
  return values[values.length - 1] ?? 1;
}

/** The Ü in signal orange, its right dot `eye` tall (1 open) and the whole `mark` size, as numbers or animated. */
export function WinkMark({ eye, mark }: { eye: number | Animated.AnimatedInterpolation<number>; mark: number | Animated.AnimatedInterpolation<number> }) {
  const parts = markParts();
  const layer = (d: string) => (
    <Svg width={MARK_WIDTH} height={WINK_MARK_HEIGHT} viewBox={U_MARK_VIEW_BOX} fill={brand.signal}>
      <Path d={d} />
    </Svg>
  );
  return (
    <Animated.View style={[styles.mark, { transform: [{ scale: mark }] }]}>
      <View style={StyleSheet.absoluteFill}>{layer(`${parts.body}${parts.leftDot}`)}</View>
      <Animated.View testID="wink-eye" style={[StyleSheet.absoluteFill, { transformOrigin: `50% ${DOT_LINE}`, transform: [{ scaleY: eye }] }]}>
        {layer(parts.rightDot)}
      </Animated.View>
    </Animated.View>
  );
}

/**
 * The launch: the static splash (expo-splash-screen) hands over to the same Ü in the same place, which winks and
 * fades to show the map underneath, already loading. With Reduce Motion on, no wink: the Ü holds a moment and goes.
 * Drawn over everything, it never takes a touch and screen readers skip it.
 */
export function LaunchWink({ variant = WINK_VARIANT, onDone }: { variant?: WinkVariant; onDone: () => void }) {
  const reducedMotion = useReducedMotion();
  const run = WINK_RUNS[variant];
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reducedMotion) {
      const timer = setTimeout(onDone, 400);
      return () => clearTimeout(timer);
    }
    const play = Animated.timing(t, { toValue: 1, duration: run.duration, easing: Easing.linear, useNativeDriver: true });
    play.start(({ finished }) => {
      if (finished) onDone();
    });
    return () => play.stop();
  }, [t, run, reducedMotion, onDone]);
  const track = (values: Track) => t.interpolate({ inputRange: values.at, outputRange: values.values });
  return (
    <Animated.View
      testID="launch-wink"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // The splash goes once this is on screen, so there's no gap between them.
      onLayout={() => {
        // It rejects only when there's no native splash to hide (Expo Go's own, the web): nothing to do then.
        SplashScreen.hideAsync().catch(() => undefined);
      }}
      style={[styles.cover, { opacity: reducedMotion ? 1 : track(run.fade) }]}
    >
      <WinkMark eye={reducedMotion ? 1 : track(run.eye)} mark={reducedMotion ? 1 : track(run.mark)} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "#000000", alignItems: "center", justifyContent: "center" },
  mark: { width: MARK_WIDTH, height: WINK_MARK_HEIGHT },
});
