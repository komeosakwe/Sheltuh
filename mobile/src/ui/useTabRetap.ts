import { useNavigation } from "expo-router";
import { useEffect, useEffectEvent } from "react";

/** What of a tab's navigation this needs (expo-router's `useNavigation` doesn't know which navigator it's in). */
interface TabNavigation {
  isFocused: () => boolean;
  addListener: (type: "tabPress", listener: () => void) => () => void;
}

/**
 * Runs `onRetap` when the tab showing is pressed again (the screen scrolls its list to the top). expo-router's
 * useScrollToTop does the same but reads the tab bar's state, which renders the whole screen again on every tab switch;
 * this only listens, so the map's screen isn't drawn again as another tab comes or goes.
 */
export function useTabRetap(onRetap: () => void): void {
  const navigation = useNavigation<TabNavigation>();
  const retapped = useEffectEvent(onRetap);
  useEffect(
    () =>
      navigation.addListener("tabPress", () => {
        if (navigation.isFocused()) requestAnimationFrame(() => retapped());
      }),
    [navigation],
  );
}
