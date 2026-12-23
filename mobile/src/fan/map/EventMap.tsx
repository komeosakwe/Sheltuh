import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import MapView, { Marker, type MapStyleElement } from "react-native-maps";
import { pinLabel, START_REGION, type EventCluster, type MapRegion } from "./clusters";
import { MapPin } from "./MapPin";

export interface EventMapProps {
  clusters: EventCluster[];
  /** The tapped event's id: its pin is edged in orange (C5). */
  selectedId: string | null;
  /** Where to move the map to (a tapped stack's events); a new object moves it again. */
  focus: MapRegion | null;
  reducedMotion: boolean;
  /** The person's own dot: only once they've let the app see where they are (the locate-me button). */
  showsUser: boolean;
  onRegion: (region: MapRegion) => void;
  onPressCluster: (cluster: EventCluster) => void;
  onPressMap: () => void;
  assetUrl: (path: string | undefined) => string | undefined;
}

/**
 * Google's map on Android, drawn dark like App v8's (iOS's Apple map takes `userInterfaceStyle`): grey roads on near
 * black, no businesses or transit, the suburbs' names faint.
 */
const DARK_GOOGLE: MapStyleElement[] = [
  { elementType: "geometry", stylers: [{ color: "#141414" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#7a7a7a" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#141414" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2a2a2a" }] },
  { featureType: "road", elementType: "labels", stylers: [{ visibility: "simplified" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#333333" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0b0b0b" }] },
  { featureType: "administrative", elementType: "geometry", stylers: [{ visibility: "off" }] },
];

/** How long Android keeps redrawing new pins while their posters load. */
export const PIN_SETTLE_MS = 2500;

/**
 * C1's map of events: the phone's own map (Apple's on iOS, Google's on Android), dark, each pin a poster stack at its
 * events' own coordinates (or their suburb's centre). A pin is a button named for its events; tapping the map clears
 * the tapped stack. The feed in the sheet over it lists the same events, so the map adds no information of its own.
 */
export function EventMap({ clusters, selectedId, focus, reducedMotion, showsUser, onRegion, onPressCluster, onPressMap, assetUrl }: EventMapProps) {
  const map = useRef<MapView>(null);
  // Android draws a marker's view once it stops changing: keep redrawing while the posters load, then stop. Again for
  // each new set of pins (the map moved, more events) and each selection, whose pins are new markers.
  const [settled, setSettled] = useState<{ clusters: EventCluster[]; selectedId: string | null } | null>(null);
  const settling = settled?.clusters !== clusters || settled.selectedId !== selectedId;
  useEffect(() => {
    const timer = setTimeout(() => setSettled({ clusters, selectedId }), PIN_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [clusters, selectedId]);
  useEffect(() => {
    if (focus) map.current?.animateToRegion(focus, reducedMotion ? 0 : 450);
  }, [focus, reducedMotion]);
  return (
    <MapView
      ref={map}
      testID="event-map"
      style={StyleSheet.absoluteFill}
      initialRegion={START_REGION}
      userInterfaceStyle="dark"
      customMapStyle={Platform.OS === "android" ? DARK_GOOGLE : undefined}
      showsPointsOfInterests={false}
      showsCompass={false}
      showsUserLocation={showsUser}
      showsMyLocationButton={false}
      toolbarEnabled={false}
      pitchEnabled={false}
      rotateEnabled={false}
      onRegionChangeComplete={(region) => onRegion(region)}
      onPress={(event) => {
        // A marker's tap reaches the map too on Android: only the map's own clears the stack.
        if (event.nativeEvent.action !== "marker-press") onPressMap();
      }}
    >
      {clusters.map((cluster) => {
        const selected = selectedId !== null && cluster.events.some((event) => event.id === selectedId);
        return (
          <Marker
            key={`${cluster.key}:${cluster.events.length}:${selected ? "on" : "off"}`}
            coordinate={{ latitude: cluster.latitude, longitude: cluster.longitude }}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={settling}
            accessibilityRole="button"
            accessibilityLabel={pinLabel(cluster)}
            onPress={(event) => {
              event.stopPropagation();
              onPressCluster(cluster);
            }}
          >
            <MapPin cluster={cluster} selected={selected} assetUrl={assetUrl} />
          </Marker>
        );
      })}
    </MapView>
  );
}

