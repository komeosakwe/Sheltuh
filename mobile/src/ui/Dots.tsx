import { StyleSheet, View } from "react-native";
import { brand } from "~/theme/tokens";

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
export function DotMotif({ width = 48 }: { width?: keyof typeof MOTIF }) {
  const { dot, gap, radius } = MOTIF[width];
  const square = { width: dot, height: dot, borderRadius: radius, backgroundColor: brand.signal };
  return (
    <View testID="dot-motif" style={{ flexDirection: "row", columnGap: gap }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={square} />
      <View style={square} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", columnGap: 2 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.signal },
});
