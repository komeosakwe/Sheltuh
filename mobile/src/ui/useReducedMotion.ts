import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether the phone asks for less motion (Reduce Motion, Remove animations), kept current as it changes; null until
 * the phone has said (a moment after mounting). A one-off that plays as something appears waits for the answer, so
 * it never starts moving for someone who asked for less.
 */
export function useMotionPreference(): boolean | null {
  const [reduced, setReduced] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (enabled) => {
        if (live) setReduced(enabled);
      },
      // Unknown: the system's own (short) animations.
      () => {
        if (live) setReduced((known) => known ?? false);
      },
    );
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

/** Whether the phone asks for less motion (Reduce Motion, Remove animations), kept current as it changes. */
export function useReducedMotion(): boolean {
  return useMotionPreference() === true;
}
