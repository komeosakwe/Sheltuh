import { Image } from "expo-image";
import type { RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { EVENT_ALBUM_CAPTION_MAX_LENGTH } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Sheet } from "~/ui/Sheet";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { addCountText, CAPTION_HELP, CAPTION_LABEL, captionLabel, REMOVE, REVIEW_NOTE } from "./album-words";
import type { PickedPhoto } from "./upload-queue";

interface Props {
  photos: readonly PickedPhoto[] | null;
  /** A line over the rows ("Only the first 10 are added…"), when the picker gave more than can be added. */
  notice: string | null;
  onChange: (photos: PickedPhoto[]) => void;
  onAdd: () => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}

/**
 * The photos just picked, before they're added (docs/design/event-chat.md §5.10 Review): each with its 72 thumbnail, an
 * optional caption (200 characters, the photo's alt text) and Remove, then who can see them, and "Add 7 photos" pinned at
 * the foot. Removing the last closes it.
 */
export function ReviewSheet({ photos, notice, onChange, onAdd, onClose, returnFocusTo }: Props) {
  const palette = usePalette();
  const shown = photos ?? [];
  const title = addCountText(shown.length);
  return (
    <Sheet visible={photos !== null && shown.length > 0} title={title} onClose={onClose} keyboard returnFocusTo={returnFocusTo} primary={{ label: title, onPress: onAdd }} primaryFull>
      {notice ? (
        <AppText variant="bodyS" tone="muted" accessibilityRole="alert">
          {notice}
        </AppText>
      ) : null}
      {shown.map((photo, at) => (
        <View key={photo.uri} style={[styles.row, at > 0 && [styles.divided, { borderTopColor: palette.surfaceBorder }]]}>
          <Image
            source={{ uri: photo.uri }}
            style={[styles.thumb, { backgroundColor: palette.surface }]}
            contentFit="cover"
            accessible
            accessibilityRole="image"
            accessibilityLabel={`Photo ${at + 1} of ${shown.length}`}
          />
          <View style={styles.column}>
            <TextField
              label={CAPTION_LABEL}
              accessibilityLabel={captionLabel(at + 1, shown.length)}
              help={CAPTION_HELP}
              value={photo.caption}
              onChangeText={(caption) => onChange(shown.map((other, i) => (i === at ? { ...other, caption: caption.replace(/[\r\n]+/g, " ") } : other)))}
              maxLength={EVENT_ALBUM_CAPTION_MAX_LENGTH}
              multiline
              subtle
            />
            <TextLink label={REMOVE} role="button" hint={`Removes photo ${at + 1} from the ones to add`} onPress={() => onChange(shown.filter((_, i) => i !== at))} />
          </View>
        </View>
      ))}
      <AppText variant="bodyS" tone="muted" style={styles.note}>
        {REVIEW_NOTE}
      </AppText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", columnGap: space(1.5), paddingVertical: space(1.5) },
  divided: { borderTopWidth: 1 },
  thumb: { width: 72, height: 72, borderRadius: radius.control },
  column: { flex: 1, rowGap: space(0.5) },
  note: { marginTop: space(1) },
});
