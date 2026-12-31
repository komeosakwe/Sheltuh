import { useEffect, useRef, useState } from "react";
import { Animated, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { motion } from "~/theme/tokens";
import { reducedFade, timing } from "./motion";
import { useReducedMotion } from "./useReducedMotion";

/** A sheet's closing: quicker than its opening (motion.quick against motion.base). */
const CLOSE = motion.quick;

/**
 * A bottom sheet's own motion (the owner's 11 B, "slides up"), for a Modal with `animationType="none"` (the system's
 * "slide" would move the scrim too): opening, the scrim fades in over motion.quick while the panel slides up from
 * below its own height over motion.base, both ease-out; closing, both go over motion.quick, ease-in, and only then
 * does the Modal go (`mounted`). Reduce Motion: the scrim and the panel only fade, over motion.reduced each way.
 * Nothing waits on it: focus moves as the sheet opens or closes, and a sheet that's closing takes no touches.
 */
export function useSheetMotion(visible: boolean): {
  /** Whether the Modal is up: from opening to the end of closing. */
  mounted: boolean;
  /** Closing: the sheet takes no touches. */
  closing: boolean;
  /**
   * Which opening this is: a key for what's inside, so each opening starts afresh (as when the Modal unmounted its
   * content the moment it closed), even one that comes while the last is still sliding away.
   */
  opening: number;
  scrim: Animated.WithAnimatedValue<object>;
  panel: Animated.WithAnimatedValue<object>;
  onPanelLayout: (event: LayoutChangeEvent) => void;
} {
  const reducedMotion = useReducedMotion();
  const window = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const [height, setHeight] = useState<number | null>(null);
  const [scrim] = useState(() => new Animated.Value(visible ? 1 : 0));
  const [panel] = useState(() => new Animated.Value(visible ? 1 : 0));
  if (visible && !mounted) setMounted(true);
  const [opening, setOpening] = useState(visible ? 1 : 0);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setOpening((n) => n + 1);
  }
  // Up at all since it last went: a sheet that was never opened has nothing to close.
  const up = useRef(visible);
  useEffect(() => {
    if (visible) up.current = true;
    else if (!up.current) return undefined;
    if (visible) {
      const run = reducedMotion
        ? Animated.parallel([reducedFade(scrim, 1), reducedFade(panel, 1)])
        : Animated.parallel([timing(scrim, 1, motion.quick, "out"), timing(panel, 1, motion.base, "out")]);
      run.start();
      return () => run.stop();
    }
    const run = reducedMotion
      ? Animated.parallel([reducedFade(scrim, 0), reducedFade(panel, 0)])
      : Animated.parallel([timing(scrim, 0, CLOSE, "in"), timing(panel, 0, CLOSE, "in")]);
    let gone = false;
    run.start(({ finished }) => {
      if (!finished || gone) return;
      up.current = false;
      setMounted(false);
    });
    return () => {
      gone = true;
      run.stop();
    };
  }, [visible, reducedMotion, scrim, panel]);
  const distance = height ?? window.height;
  return {
    mounted,
    closing: mounted && !visible,
    opening,
    scrim: { opacity: scrim },
    panel: reducedMotion
      ? { opacity: panel }
      : { transform: [{ translateY: panel.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }] },
    onPanelLayout: (event) => setHeight(event.nativeEvent.layout.height),
  };
}
