import { useNavigation } from "expo-router";
import { useEffect, useState } from "react";

/**
 * The time now (ms), moving on every `everyMs`, so what depends on it stays current: the door's On now / Today /
 * Later and its window, and the fan side's Tonight, Ended and Get tickets.
 */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** How long after its screen shows again a time that's gone stale moves on: the switch to it is drawn first. */
export const SHOWN_AGAIN_MS = 500;

/** What of a screen's navigation useShownNow needs (as ui/useTabRetap.ts). */
interface ShownNavigation {
  isFocused: () => boolean;
  addListener: (type: "focus" | "blur", listener: () => void) => () => void;
}

/**
 * useNow for a tab that stays mounted while another shows (the map, ui/FrozenTab.tsx): it stands still while the screen
 * is away, so nothing out of sight is drawn again each minute, and catches up just after the screen is back.
 */
export function useShownNow(everyMs = 60_000): number {
  const navigation = useNavigation<ShownNavigation>();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        last = Date.now();
        setNow(last);
        later(everyMs);
      }, ms);
    };
    const shown = () => later(Math.max(SHOWN_AGAIN_MS, last + everyMs - Date.now()));
    const stopFocus = navigation.addListener("focus", shown);
    const stopBlur = navigation.addListener("blur", () => clearTimeout(timer));
    if (navigation.isFocused()) shown();
    return () => {
      clearTimeout(timer);
      stopFocus();
      stopBlur();
    };
  }, [navigation, everyMs]);
  return now;
}
