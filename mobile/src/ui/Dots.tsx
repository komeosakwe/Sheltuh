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

const styles = StyleSheet.create({
  row: { flexDirection: "row", columnGap: 2 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.signal },
});
