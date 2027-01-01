import { StyleSheet, useWindowDimensions, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { LOADING_PHOTOS } from "./album-words";
import { ALBUM_GRID, TILE_GAP, tileSide } from "./options";

/** The album while nothing's there to show (§5.14: 06 D, the flat skeleton): 12 static `surface` tiles, said as "Loading photos". */
export function AlbumSkeleton() {
  const palette = usePalette();
  const { width } = useWindowDimensions();
  const side = tileSide(width);
  return (
    <View
      testID="album-skeleton"
      accessible
      accessibilityLabel={LOADING_PHOTOS}
      accessibilityState={{ busy: true }}
      style={[styles.grid, ALBUM_GRID === "inset" && styles.inset]}
    >
      {Array.from({ length: 12 }, (_, at) => (
        <View key={at} style={{ width: side, height: side, backgroundColor: palette.surface }} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: TILE_GAP, paddingTop: space(2) },
  inset: { paddingHorizontal: space(2) },
});
