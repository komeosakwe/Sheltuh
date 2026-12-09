import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";

/**
 * Two buttons side by side (docs/design/app-fan-b1.md §5.8; each a `paired` Button): a wrapping row, gap 16 (8 in a
 * sheet), so two sit side by side in a 358 column (390 wide) and stack in a 288 one (320), or sooner for a longer
 * label (`paired={189}`: "Create an account"); `paired="full"` stacks them full width at large text.
 */
export function ButtonPair({ children, gap = space(2) }: { children: ReactNode; gap?: number }) {
  return <View style={[styles.row, { columnGap: gap, rowGap: gap }]}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap" },
});
