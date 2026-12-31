import { Animated, Easing, type EasingFunction } from "react-native";
import { easing, motion } from "~/theme/tokens";

/** A token curve (tokens.ts `easing`) as an Easing function. */
export function curve(name: keyof typeof easing): EasingFunction {
  const [x1, y1, x2, y2] = easing[name];
  return Easing.bezier(x1, y1, x2, y2);
}

/**
 * One value to `toValue` over `duration` on the native driver (the app's motion is transform and opacity only, so
 * every animation can run there). Nothing overshoots: these are timings, never springs.
 */
export function timing(
  value: Animated.Value,
  toValue: number,
  duration: number,
  curveName: keyof typeof easing,
  delay = 0,
): Animated.CompositeAnimation {
  return Animated.timing(value, { toValue, duration, delay, easing: curve(curveName), useNativeDriver: true });
}

/** Under Reduce Motion: a short fade to `toValue` (motion.reduced), the only movement left. */
export function reducedFade(value: Animated.Value, toValue: number): Animated.CompositeAnimation {
  return timing(value, toValue, motion.reduced, "out");
}
