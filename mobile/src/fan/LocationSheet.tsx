import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type RefObject } from "react";
import { AccessibilityInfo, Linking, Platform, Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { appleMapsHref, directionsHref, googlePlaceHref, venueLines, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { figma, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon, type IconName } from "~/ui/Icon";
import Svg, { Path } from "react-native-svg";
import { Sheet } from "~/ui/Sheet";

/** How long "Copied" stands in for "Copy address". */
export const COPIED_MS = 2000;
export const OPEN_MAP_FAILED_MESSAGE = "Couldn’t open maps. Try again.";
export const COPY_FAILED_MESSAGE = "Couldn’t copy the address. Try again.";

/** Where the venue is and how to get there: every link from the web's lib/maps, each null when there's nothing to go to. */
export interface VenueLocation {
  /** The venue's name (or, without one, its address), then its address (or place). */
  title: string;
  address: string;
  /** What Copy puts on the clipboard: both lines, as the page shows them. */
  copyText: string;
  appleMaps: string | null;
  googleMaps: string | null;
  directions: string | null;
}

/**
 * The event's location, or null when there's nothing to route to or nothing to name it by (no venue, address or
 * suburb, even with the host's pin): then neither the card nor the sheet shows. Apple Maps only on iOS.
 */
export function venueLocation(event: SheltuhEvent, os: typeof Platform.OS = Platform.OS): VenueLocation | null {
  const directions = directionsHref(event);
  const lines = venueLines(event);
  if (!directions || !lines.first) return null;
  return {
    title: lines.first,
    address: lines.second,
    copyText: [lines.first, lines.second].filter(Boolean).join(", "),
    appleMaps: os === "ios" ? appleMapsHref(event) : null,
    googleMaps: googlePlaceHref(event),
    directions,
  };
}

/**
 * The Location section (App v8 E1): "Location", then a 120-tall map tile: the venue's pin over its name, on a plain
 * drawing of streets (not a live map). It opens the location sheet: the address, Copy, and every maps link.
 */
export function LocationCard({ location }: { location: VenueLocation }) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  const tile = useRef<PressableInstance>(null);
  return (
    <View style={styles.section}>
      <AppText variant="fH4" accessibilityRole="header">
        Location
      </AppText>
      <Pressable
        ref={tile}
        accessibilityRole="button"
        accessibilityLabel={`Map, ${location.copyText}`}
        accessibilityHint="Opens the address, directions and maps"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.map, pressed && { opacity: 0.8 }]}
      >
        <MapDrawing />
        <Icon name="scene" color={palette.foreground} />
        <View style={styles.venue}>
          <AppText variant="fBodyS" numberOfLines={1}>
            {location.title}
          </AppText>
        </View>
      </Pressable>
      <LocationSheet location={location} visible={open} onClose={() => setOpen(false)} returnFocusTo={tile} />
    </View>
  );
}

/** E1's map tile: a few street lines on #1a1a1a (decorative). */
function MapDrawing() {
  return (
    // Hidden on a View around it: react-native-svg would hand the props to the web's <svg> (src/ui/Icon.tsx).
    <View style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" viewBox="0 0 342 120" preserveAspectRatio="none">
        <Path d="M0 32L342 28M0 88L342 92M80 0L96 120M230 0L214 120" stroke="#333333" strokeWidth={1} fill="none" />
      </Svg>
    </View>
  );
}

interface SheetProps {
  location: VenueLocation;
  visible: boolean;
  onClose: () => void;
  returnFocusTo?: RefObject<PressableInstance | null>;
}

/**
 * The location sheet (docs/design/app-fan-b1.md §6.4, F2): Copy address, Apple Maps (iOS), Google Maps (a linked
 * place only) and Get directions, each omitted when its link is null; Close at the foot. The maps links open the
 * Maps app where it handles them, the browser otherwise, and close the sheet once it has opened; a failure stays
 * in the sheet, shown and said.
 */
export function LocationSheet({ location, visible, onClose, returnFocusTo }: SheetProps) {
  const { appleMaps, googleMaps, directions } = location;
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Shown, and said each time (iOS has no live regions, least of all in a modal; a repeat leaves the text as it was).
  const fail = (message: string) => {
    setError(message);
    AccessibilityInfo.announceForAccessibility(message);
  };

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  // Closed: the next opening starts afresh (no "Copied", no error).
  const [shownVisible, setShownVisible] = useState(visible);
  if (shownVisible !== visible) {
    setShownVisible(visible);
    if (!visible) {
      setCopied(false);
      setError(null);
    }
  }

  const copy = () => {
    setError(null);
    // It resolves false when the clipboard refused the text, as well as rejecting.
    Clipboard.setStringAsync(location.copyText).then(
      (done) => {
        if (!done) {
          fail(COPY_FAILED_MESSAGE);
          return;
        }
        setCopied(true);
        AccessibilityInfo.announceForAccessibility("Address copied");
      },
      () => fail(COPY_FAILED_MESSAGE),
    );
  };
  const openMap = (url: string) => {
    setError(null);
    Linking.openURL(url).then(
      () => onClose(),
      () => fail(OPEN_MAP_FAILED_MESSAGE),
    );
  };

  return (
    <Sheet
      visible={visible}
      title={location.title}
      subtitle={location.address || undefined}
      onClose={onClose}
      headerClose={false}
      returnFocusTo={returnFocusTo}
      footer={<Button hug variant="outline" label="Close" onPress={onClose} />}
    >
      <View>
        <SheetRow icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy address"} onPress={copy} />
        {appleMaps ? <SheetRow icon="map" label="Open in Apple Maps" onPress={() => openMap(appleMaps)} /> : null}
        {googleMaps ? <SheetRow icon="map" label="Open in Google Maps" onPress={() => openMap(googleMaps)} /> : null}
        {directions ? <SheetRow icon="directions" label="Get directions" onPress={() => openMap(directions)} /> : null}
        {error ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.error}>
            {error}
          </AppText>
        ) : null}
      </View>
    </Sheet>
  );
}

function SheetRow({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} color={palette.foreground} />
      <AppText style={styles.rowLabel}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(2) },
  // E1: the pin 44 from the top, the name's label 8 under it.
  map: { height: 120, rowGap: space(1), paddingTop: 20, borderRadius: radius.control, overflow: "hidden", backgroundColor: "#1a1a1a", alignItems: "center", justifyContent: "center" },
  venue: { maxWidth: "90%", minHeight: 26, justifyContent: "center", paddingHorizontal: space(1), borderRadius: radius.control, backgroundColor: figma.raised },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1 },
  rowLabel: { flex: 1 },
  error: { marginTop: space(1.5) },
});
