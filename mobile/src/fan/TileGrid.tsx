import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SheltuhEvent } from "~/shared";
import { space } from "~/theme/tokens";
import { EventTile } from "./EventTile";

/** An event tile's width: two to a column at most 560 wide, 16 apart. */
export function useTileWidth(): number {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  return (Math.min(width - insets.left - insets.right, 560 + space(4)) - space(4) - space(2)) / 2;
}

interface Props {
  assetUrl: (path: string | undefined) => string | undefined;
  events: readonly SheltuhEvent[];
  now: Date;
  onEvent: (event: SheltuhEvent) => void;
}

/** App v8's two columns of event tiles, 16 apart (G3, U1), each opening its event. */
export function TileGrid({ assetUrl, events, now, onEvent }: Props) {
  const width = useTileWidth();
  return (
    <View style={styles.grid}>
      {events.map((event) => (
        <View key={event.id} style={{ width }}>
          <EventTile
            event={event}
            imageUri={assetUrl(event.imageUrl)}
            logoUri={assetUrl(event.organiserLogoThumbUrl)}
            now={now}
            onPress={() => onEvent(event)}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), rowGap: space(3) },
});
