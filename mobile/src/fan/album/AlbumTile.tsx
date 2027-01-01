import { Image } from "expo-image";
import { memo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type AccessibilityActionEvent, type HostInstance } from "react-native";
import type { EventPhoto } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { IMAGE_CACHE, imageFade } from "~/ui/image-cache";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { HIDDEN_TILE, OPENS_PHOTO, TILE_FAILED, TILE_RETRY_HINT, tileLabel } from "./album-words";
import { ALBUM_GRID } from "./options";
import type { PhotoAction, PhotoActionId } from "./photo-actions";

interface Props {
  photo: EventPhoto;
  /** Its place in the album (1 is the newest shown) and how many there are, for its label. */
  index: number;
  total: number;
  side: number;
  /** The host's view: a hidden photo shows as the Hidden face, not the image. */
  actions: PhotoAction[];
  onOpen: (from: HostInstance | null) => void;
  onMenu: (from: HostInstance | null) => void;
  onAction: (id: PhotoActionId, from: HostInstance | null) => void;
  /**
   * The thumbnail didn't load (its link may have run out): its links are read again (the feed's linkFailed). `fromUser`:
   * a tap on the tile asked for it.
   */
  onLinkFailed: (fromUser: boolean) => void;
  tileRef?: (node: HostInstance | null) => void;
}

/**
 * One tile of the album's grid (docs/design/event-chat.md §4.2, §5.9): the 480 px thumbnail, square and cropped to fill,
 * on `surface` while it loads (fading in over 150 ms, at once from the cache), kept by the photo's id so fresh links
 * never load it again. Nothing is drawn on a photo. A hidden one (the host's view) shows the hide mark and "Hidden"
 * instead; one that didn't load shows the alert mark and asks for fresh links (a new link tries again by itself), and a
 * tap tries again at once. A tap opens the viewer; a long press (and the
 * screen reader's actions) the photo's options.
 */
export const AlbumTile = memo(function AlbumTile({ photo, index, total, side, actions, onOpen, onMenu, onAction, onLinkFailed, tileRef }: Props) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A new link (the album read again) is another try.
  const broken = failed === photo.thumbUrl;
  const node = useRef<HostInstance | null>(null);
  const label = broken ? `${tileLabel(photo, index, total)}. ${TILE_FAILED}` : tileLabel(photo, index, total);
  return (
    <Pressable
      ref={(instance) => {
        node.current = instance;
        tileRef?.(instance);
      }}
      testID={`album-tile-${photo.photoId}`}
      accessibilityRole={Platform.OS === "ios" ? "imagebutton" : "button"}
      accessibilityLabel={label}
      accessibilityHint={broken ? TILE_RETRY_HINT : OPENS_PHOTO}
      accessibilityActions={actions.map((action) => ({ name: action.id, label: action.label }))}
      onAccessibilityAction={(event: AccessibilityActionEvent) => {
        const chosen = actions.find((action) => action.id === event.nativeEvent.actionName);
        if (chosen) onAction(chosen.id, node.current);
      }}
      onPress={() => {
        if (broken) {
          setFailed(null);
          setAttempt((n) => n + 1);
          onLinkFailed(true);
          return;
        }
        onOpen(node.current);
      }}
      onLongPress={() => onMenu(node.current)}
      delayLongPress={400}
      style={({ pressed }) => [
        styles.tile,
        { width: side, height: side, backgroundColor: palette.surface },
        ALBUM_GRID === "inset" && styles.inset,
        pressed && styles.pressed,
      ]}
    >
      {photo.hidden ? (
        <View style={styles.face}>
          <Icon name="hide" size={24} color={palette.muted} />
          <AppText variant="metaS" tone="muted">
            {HIDDEN_TILE}
          </AppText>
        </View>
      ) : broken ? (
        <View style={styles.face}>
          <Icon name="alert" size={20} color={palette.muted} />
        </View>
      ) : (
        <Image
          key={attempt}
          testID={`album-thumb-${photo.photoId}`}
          source={{ uri: photo.thumbUrl, cacheKey: `${photo.photoId}-thumb` }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={imageFade(reducedMotion)}
          cachePolicy={IMAGE_CACHE}
          recyclingKey={photo.photoId}
          accessible={false}
          onError={() => {
            setFailed(photo.thumbUrl);
            onLinkFailed(false);
          }}
        />
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: { overflow: "hidden" },
  inset: { borderRadius: radius.control },
  // A press cue only: photos at rest are never dimmed.
  pressed: { opacity: 0.85 },
  face: { flex: 1, alignItems: "center", justifyContent: "center", rowGap: space(0.5) },
});
