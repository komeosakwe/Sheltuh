import { Image } from "expo-image";
import { useRef, useState } from "react";
import { AccessibilityInfo, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SheltuhEvent } from "~/shared";
import { PaletteScope, usePalette } from "~/theme/palette";
import { dark, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { IconButton } from "~/ui/IconButton";
import { imageFade } from "~/ui/image-cache";
import { topBarTop } from "~/ui/Screen";
import { useReducedMotion } from "~/ui/useReducedMotion";

export const MORE_PHOTOS = "More photos";
export const PHOTO_FAILED = "Couldn’t load the photo.";

interface Shown {
  photoId: string;
  uri: string;
  alt: string;
}

/**
 * "More photos" on the event page (the web's components/events/EventExtraPhotos.tsx): the event's extra photos, in
 * order, as square crops two across. Each opens whole over the page, so a portrait poster can be read in full. One that
 * doesn't load is left out; nothing without any. Kept in memory only, so one that's taken down is gone from the phone.
 */
export function EventExtraPhotos({ photos, title, assetUrl }: { photos: SheltuhEvent["extraPhotos"]; title: string; assetUrl: (path: string | undefined) => string | undefined }) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [open, setOpen] = useState<Shown | null>(null);
  const opener = useRef<PressableInstance | null>(null);
  const close = () => {
    setOpen(null);
    if (opener.current) AccessibilityInfo.sendAccessibilityEvent(opener.current, "focus");
  };
  const shown = (photos ?? []).flatMap((photo, index): Shown[] => {
    const uri = assetUrl(photo.url);
    if (!uri || failed.includes(photo.photoId)) return [];
    return [{ photoId: photo.photoId, uri, alt: photo.description ?? `${title}, extra photo ${index + 1}` }];
  });
  if (shown.length === 0) return null;
  return (
    <View testID="extra-photos" style={styles.section}>
      <AppText variant="fTitleAbout" accessibilityRole="header">
        {MORE_PHOTOS}
      </AppText>
      {rowsOf(shown).map((row) => (
        <View key={row[0].photoId} style={styles.row}>
          {row.map((photo) => (
            <Tile
              key={photo.photoId}
              photo={photo}
              colour={palette.surface}
              fade={imageFade(reducedMotion)}
              onFailed={() => setFailed((was) => [...was, photo.photoId])}
              onOpen={(from) => {
                opener.current = from;
                setOpen(photo);
              }}
            />
          ))}
          {row.length === 1 ? <View style={styles.tile} /> : null}
        </View>
      ))}
      <PhotoViewer photo={open} onClose={close} />
    </View>
  );
}

/** Two across: every row the same squares, an odd last one on its own at the left. */
function rowsOf(shown: Shown[]): [Shown, ...Shown[]][] {
  const rows: [Shown, ...Shown[]][] = [];
  shown.forEach((photo, index) => {
    const row = rows[rows.length - 1];
    if (index % 2 === 1 && row) row.push(photo);
    else rows.push([photo]);
  });
  return rows;
}

function Tile({ photo, colour, fade, onFailed, onOpen }: { photo: Shown; colour: string; fade: ReturnType<typeof imageFade>; onFailed: () => void; onOpen: (from: PressableInstance | null) => void }) {
  const self = useRef<PressableInstance>(null);
  return (
    <Pressable
      ref={self}
      accessibilityRole="imagebutton"
      accessibilityLabel={photo.alt}
      accessibilityHint="Opens the whole photo"
      onPress={() => onOpen(self.current)}
      style={({ pressed }) => [styles.tile, { backgroundColor: colour }, pressed && styles.pressed]}
    >
      <Image testID="extra-photo" source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={fade} cachePolicy="memory" onError={onFailed} />
    </Pressable>
  );
}

/** One photo, whole, on black. Pinch to look closer on iPhone; Close, Android's back or VoiceOver's escape puts it away. */
function PhotoViewer({ photo, onClose }: { photo: Shown | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Modal visible={photo !== null} transparent statusBarTranslucent animationType={reducedMotion ? "none" : "fade"} onRequestClose={onClose}>
      <PaletteScope palette={dark}>
        <View testID="photo-viewer" accessibilityViewIsModal onAccessibilityEscape={onClose} style={styles.viewer}>
          {photo && failed !== photo.photoId ? (
            <ScrollView maximumZoomScale={4} centerContent bouncesZoom showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
              <Image
                testID="whole-photo"
                source={{ uri: photo.uri }}
                style={{ width, height }}
                contentFit="contain"
                cachePolicy="memory"
                accessible
                accessibilityRole="image"
                accessibilityLabel={photo.alt}
                onError={() => setFailed(photo.photoId)}
              />
            </ScrollView>
          ) : photo ? (
            <View style={styles.failed}>
              <AppText variant="fBodyM" accessibilityRole="alert">
                {PHOTO_FAILED}
              </AppText>
            </View>
          ) : null}
          <View style={[styles.close, { top: topBarTop(insets.top), right: space(2) + insets.right }]}>
            <IconButton glass={40} icon="close" label="Close" onPress={onClose} />
          </View>
        </View>
      </PaletteScope>
    </Modal>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1) },
  row: { flexDirection: "row", columnGap: space(1) },
  tile: { flex: 1, aspectRatio: 1, borderRadius: radius.control, overflow: "hidden" },
  pressed: { opacity: 0.7 },
  viewer: { flex: 1, backgroundColor: dark.background },
  failed: { flex: 1, alignItems: "center", justifyContent: "center", padding: space(3) },
  close: { position: "absolute" },
});
