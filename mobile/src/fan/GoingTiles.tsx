import { StyleSheet, View } from "react-native";
import { brand, dark, figma, space } from "~/theme/tokens";
import { UMark } from "~/ui/UMark";

/** A tile's side: App v8's avatar stack square (24), each 8 over the last, edged in the page's black. */
export const GOING_TILE_SIZE = 24;

/**
 * The going row's three squares as brand tiles (the owner's option B, 21 Dec 2026): the Ü in black on signal orange,
 * plain cream, then the two-dot mark in black on white. They fill the slots that have no real face, which on the
 * event page is all of them: the public going count carries no faces (and below 3 not even a number), so these are
 * never people, real or made up. Decoration only: the row's own label says what it means.
 */
export function GoingTiles() {
  return (
    <View testID="going-tiles" style={styles.stack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View testID="going-tile-u" style={[styles.tile, { backgroundColor: brand.signal }]}>
        <UMark size={14} color={brand.signalForeground} />
      </View>
      <View testID="going-tile-cream" style={[styles.tile, styles.overlap, { backgroundColor: figma.cream }]} />
      <View testID="going-tile-dots" style={[styles.tile, styles.overlap, styles.dots, { backgroundColor: brand.paper }]}>
        <View style={styles.dot} />
        <View style={styles.dot} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { flexDirection: "row" },
  tile: {
    width: GOING_TILE_SIZE,
    height: GOING_TILE_SIZE,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: dark.background,
    alignItems: "center",
    justifyContent: "center",
  },
  overlap: { marginLeft: -space(1) },
  // The account screens' two-dot mark (two squares a side apart, radius a quarter of the side), at tile size.
  dots: { flexDirection: "row", columnGap: 3 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.ink },
});
