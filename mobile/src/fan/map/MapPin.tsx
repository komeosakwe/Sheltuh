import { StyleSheet, Text, View } from "react-native";
import { brand, fonts } from "~/theme/tokens";
import { EventImage } from "../EventImage";
import type { EventCluster } from "./clusters";

/** A pin's poster (C1/C5: 44pt, the tapped one 56 with an orange edge). */
export const PIN_SIZE = 44;
const SELECTED_SIZE = 56;
/** How far each poster behind the front one shows, up and to the right. */
const STACK_STEP = 5;

/** The room a pin takes, so a map can centre it on its point: the poster, the stack behind it and the count. */
export function pinBox(cluster: EventCluster, selected: boolean): { width: number; height: number } {
  const size = selected ? SELECTED_SIZE : PIN_SIZE;
  const behind = Math.min(cluster.events.length - 1, 2) * STACK_STEP;
  return { width: size + behind + 14, height: size + behind + 14 };
}

/**
 * App v8's map pin: the first event's poster, up to two more posters stacked behind it, and a white count when
 * there's more than one (C1); the tapped one larger, edged in orange (C5). Drawn only: the map's marker is the
 * button and carries its name.
 */
export function MapPin({ cluster, selected, assetUrl }: { cluster: EventCluster; selected: boolean; assetUrl: (path: string | undefined) => string | undefined }) {
  const size = selected ? SELECTED_SIZE : PIN_SIZE;
  const shown = cluster.events.slice(0, 3);
  const box = pinBox(cluster, selected);
  const behind = (shown.length - 1) * STACK_STEP;
  return (
    <View style={[styles.box, box]} pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {shown
        .map((event, at) => (
          <View
            key={event.id}
            style={[
              styles.poster,
              { width: size, height: size, left: at * STACK_STEP, top: 14 + behind - at * STACK_STEP },
              at === 0 && selected && styles.selected,
              at > 0 && styles.back,
            ]}
          >
            <EventImage event={event} uri={assetUrl(event.imageUrl)} size={size - (at === 0 && selected ? 6 : 2)} radius={4} />
          </View>
        ))
        .reverse()}
      {cluster.events.length > 1 ? (
        <View style={[styles.count, { left: size + behind - 20 }]}>
          <Text style={styles.countText} maxFontSizeMultiplier={1.2}>
            {cluster.events.length}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: "relative" },
  poster: {
    position: "absolute",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#000000",
    backgroundColor: "#000000",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  back: { opacity: 0.85 },
  selected: { borderWidth: 3, borderColor: brand.signal },
  count: {
    position: "absolute",
    top: 0,
    minWidth: 28,
    height: 24,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#000000",
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
  },
  countText: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 18, color: "#000000" },
});
