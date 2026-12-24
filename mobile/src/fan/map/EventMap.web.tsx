import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { pinLabel, START_REGION, type MapRegion } from "./clusters";
import type { EventMapProps } from "./EventMap";
import { MapPin, pinBox } from "./MapPin";

/** Faint streets, so the web preview reads as a map: fractions of the box, as [x1, y1, x2, y2]. */
const STREETS: [number, number, number, number][] = [
  [0, 0.12, 1, 0.2],
  [0, 0.42, 1, 0.36],
  [0, 0.7, 1, 0.78],
  [0.18, 0, 0.12, 1],
  [0.46, 0, 0.5, 1],
  [0.78, 0, 0.74, 1],
];

/**
 * The web's stand-in for the phone's map (react-native-maps has no web map): the same pins on a dark ground with
 * faint streets, placed by their coordinates in the region shown. It only serves previews; the app runs on phones.
 */
export function EventMap({ clusters, selectedId, focus, onRegion, onPressCluster, onPressMap, assetUrl }: EventMapProps) {
  // No panning on the web: the start, or a tapped stack's events.
  const region: MapRegion = focus ?? START_REGION;
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    onRegion(region);
  }, [region, onRegion]);
  // Square cells on screen: the region's height follows the box's shape.
  const latSpan = box.width > 0 ? (region.longitudeDelta * box.height) / box.width : region.latitudeDelta;
  return (
    <Pressable
      testID="event-map"
      accessible={false}
      style={[StyleSheet.absoluteFill, styles.ground]}
      onLayout={(layout) => setBox({ width: layout.nativeEvent.layout.width, height: layout.nativeEvent.layout.height })}
      onPress={onPressMap}
    >
      {STREETS.map(([x1, y1, x2, y2], at) => {
        const [ax, ay, bx, by] = [x1 * box.width, y1 * box.height, x2 * box.width, y2 * box.height];
        const length = Math.hypot(bx - ax, by - ay);
        const angle = Math.atan2(by - ay, bx - ax);
        return (
          <View
            key={at}
            style={[
              styles.street,
              { width: length, left: (ax + bx) / 2 - length / 2, top: (ay + by) / 2, transform: [{ rotate: `${angle}rad` }] },
            ]}
          />
        );
      })}
      {box.width > 0
        ? clusters.map((cluster) => {
            const selected = selectedId !== null && cluster.places.some((event) => event.id === selectedId);
            const size = pinBox(cluster, selected);
            const x = ((cluster.longitude - (region.longitude - region.longitudeDelta / 2)) / region.longitudeDelta) * box.width;
            const y = (((region.latitude + latSpan / 2) - cluster.latitude) / latSpan) * box.height;
            return (
              <Pressable
                key={cluster.key}
                accessibilityRole="button"
                accessibilityLabel={pinLabel(cluster)}
                onPress={() => onPressCluster(cluster)}
                style={[styles.pin, { left: x - size.width / 2, top: y - size.height / 2 }]}
              >
                <MapPin cluster={cluster} selected={selected} assetUrl={assetUrl} />
              </Pressable>
            );
          })
        : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ground: { backgroundColor: "#161616", overflow: "hidden" },
  street: { position: "absolute", height: 3, backgroundColor: "#262626" },
  pin: { position: "absolute" },
});
