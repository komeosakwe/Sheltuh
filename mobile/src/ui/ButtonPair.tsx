import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";

/**
 * Two buttons side by side (docs/design/app-fan-b1.md §5.8; each a `paired` Button): a wrapping row, gap 16 (8 in a
 * sheet), so two sit side by side in a 288 column and stack only when narrower, or when a label wraps at large text.
 */
export function ButtonPair({ children, gap = space(2) }: { children: ReactNode; gap?: number }) {
  return <View style={[styles.row, { columnGap: gap, rowGap: gap }]}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap" },
});
