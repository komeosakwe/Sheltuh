import { useWindowDimensions } from "react-native";

/** At or above this text scale, layouts reflow (docs/design/app-fan-b1.md §2.2, "large text"). */
export const LARGE_TEXT_SCALE = 1.35;

export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
}
