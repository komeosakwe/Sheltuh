import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type RefObject } from "react";
import { AccessibilityInfo, Linking, Platform, Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { appleMapsHref, directionsHref, googlePlaceHref, venueLines, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon, type IconName } from "~/ui/Icon";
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
 * The Location section's card (docs/design/app-fan-b1.md §6.3 item 10): the venue and its address, opening the
 * location sheet (F2). Focus returns to it when the sheet closes.
 */
export function LocationCard({ location }: { location: VenueLocation }) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  const card = useRef<PressableInstance>(null);
  return (
    <View style={styles.section}>
      <AppText variant="heading" accessibilityRole="header">
        Location
      </AppText>
      <Pressable
        ref={card}
        accessibilityRole="button"
        accessibilityLabel={`Location, ${location.copyText}`}
        accessibilityHint="Opens location options"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.card, { borderColor: palette.foreground }, pressed && { backgroundColor: palette.hover }]}
      >
        <View style={styles.cardText}>
          <AppText variant="itemTitle">{location.title}</AppText>
          {location.address ? (
            <AppText variant="metaM" tone="muted">
              {location.address}
            </AppText>
          ) : null}
        </View>
        <Icon name="chevronRight" color={palette.foreground} />
      </Pressable>
      <LocationSheet location={location} visible={open} onClose={() => setOpen(false)} returnFocusTo={card} />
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
  section: { rowGap: space(1.5) },
  card: {
    minHeight: 72,
    padding: space(2),
    borderRadius: radius.card,
    borderWidth: strokeControl,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1.5),
  },
  cardText: { flex: 1, rowGap: 2 },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1 },
  rowLabel: { flex: 1 },
  error: { marginTop: space(1.5) },
});
