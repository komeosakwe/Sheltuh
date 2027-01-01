import { Image } from "expo-image";
import { useEffect, useState, type Ref } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, View, type HostInstance } from "react-native";
import { albumFailureText, type AlbumUploadItem, type AlbumUploadSnapshot } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { useReducedMotion } from "~/ui/useReducedMotion";
import { addedText, addingText, CANCEL, DETAILS, doneText, failedText, ofText, TRY_AGAIN } from "./album-words";
import type { PickedPhoto } from "./upload-queue";

/** How long "7 photos added" stays before the tray folds away. */
export const DONE_SHOWN_MS = 4_000;

/** A failed photo that Try again can mend (not the file, a cap, a rule or a review). */
const canRetry = (item: AlbumUploadItem<PickedPhoto>) => item.status === "failed" && !item.failure?.final;

interface Props {
  uploads: AlbumUploadSnapshot<PickedPhoto>;
  onCancel: () => void;
  /** One photo (its id) or, with none, every one that can be tried again. */
  onRetry: (id?: string) => void;
  /** Folded away: done (after 4 s) or closed after failures. */
  onDismiss: () => void;
  /** The tray's title, for focus after Cancel. */
  titleRef?: Ref<HostInstance | null>;
}

/**
 * The upload tray (docs/design/event-chat.md §5.10 Upload), at the top of the album while photos are being added (the
 * shared queue, lib/event-album-upload-queue.ts): "Adding 7 photos" and how many are done, a 4pt bar across the batch
 * (a progress bar a screen reader can read at any time: "3 of 7"), each photo's thumbnail with its state under it
 * (nothing, a check, or the alert mark), and Cancel, Details (each failure's reason, with Try again where it can help)
 * and Try again. Done with nothing failed, it says "7 photos added" for 4 s and folds away.
 */
export function UploadTray({ uploads, onCancel, onRetry, onDismiss, titleRef }: Props) {
  const palette = usePalette();
  const reducedMotion = useReducedMotion();
  const [details, setDetails] = useState(false);
  const { items, done, running } = uploads;
  const failed = items.filter((item) => item.status === "failed");
  const settled = !running;
  const retryable = failed.some(canRetry);
  const allDone = settled && failed.length === 0 && items.length > 0;

  // The bar: scaleX from the left, 150 ms a step (jumps under Reduce Motion).
  const progress = uploads.fraction;
  const [scale] = useState(() => new Animated.Value(progress));
  useEffect(() => {
    if (reducedMotion) {
      scale.setValue(progress);
      return;
    }
    const animation = Animated.timing(scale, { toValue: progress, duration: 150, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress, reducedMotion, scale]);

  // Done: shown for 4 s, then gone.
  useEffect(() => {
    if (!allDone) return;
    const timer = setTimeout(onDismiss, DONE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [allDone, onDismiss]);

  if (items.length === 0) return null;

  return (
    <View testID="upload-tray" style={[styles.box, { borderColor: palette.surfaceBorder, backgroundColor: palette.card }]}>
      <View style={styles.head}>
        {allDone ? <Icon name="check" size={20} color={palette.foreground} /> : null}
        <AppText ref={titleRef} variant="itemTitle" accessibilityRole="header" style={styles.title}>
          {allDone ? addedText(done) : addingText(items.length)}
        </AppText>
        {allDone ? null : (
          <AppText variant="metaM" tone="muted">
            {doneText(done)}
          </AppText>
        )}
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={addingText(items.length)}
        accessibilityValue={{ min: 0, max: items.length, now: done, text: ofText(done, items.length) }}
        style={[styles.track, { backgroundColor: palette.surface }]}
      >
        <Animated.View style={[styles.fill, { backgroundColor: palette.foreground, transform: [{ scaleX: scale }] }]} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs} accessible={false}>
        {items.map((item) => (
          <View key={item.id} style={styles.thumbColumn} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Image source={item.preview ? { uri: item.preview } : null} style={[styles.thumb, { backgroundColor: palette.surface }]} contentFit="cover" />
            <View style={styles.glyph}>
              {item.status === "done" ? <Icon name="check" size={16} color={palette.foreground} /> : null}
              {item.status === "failed" ? <Icon name="alert" size={16} color={palette.danger} /> : null}
            </View>
          </View>
        ))}
      </ScrollView>
      {failed.length > 0 && settled ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {failedText(failed.length)}
        </AppText>
      ) : null}
      {details && failed.length > 0 ? (
        <View accessibilityRole="list" style={styles.details}>
          {failed.map((item) => {
            const why = item.failure ? albumFailureText(item.failure) : "";
            return (
              <View key={item.id} style={styles.detail}>
                <Image source={item.preview ? { uri: item.preview } : null} style={[styles.detailThumb, { backgroundColor: palette.surface }]} contentFit="cover" accessible={false} />
                <AppText variant="bodyS" tone="danger" style={styles.detailText} accessibilityLabel={`Photo ${item.n}: ${why}`}>
                  {why}
                </AppText>
                {canRetry(item) ? <TextButton label={TRY_AGAIN} a11y={`Try photo ${item.n} again`} onPress={() => onRetry(item.id)} /> : null}
              </View>
            );
          })}
        </View>
      ) : null}
      <View style={styles.actions}>
        {!settled ? <TextButton label={CANCEL} a11y="Cancel adding photos" onPress={onCancel} /> : null}
        {failed.length > 0 ? <TextButton label={DETAILS} expanded={details} onPress={() => setDetails((open) => !open)} /> : null}
        {settled && retryable ? <TextButton label={TRY_AGAIN} a11y="Try the photos that failed again" onPress={() => onRetry()} /> : null}
        {settled && failed.length > 0 ? <TextButton label="Close" a11y="Close the upload tray" onPress={onDismiss} /> : null}
      </View>
    </View>
  );
}

/** The tray's text buttons: underlined words in a 48pt target. */
function TextButton({ label, a11y, expanded, onPress }: { label: string; a11y?: string; expanded?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress} style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}>
      <AppText variant="bodyS" style={styles.underline}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.card, padding: space(2), rowGap: space(1.5) },
  head: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  title: { flex: 1 },
  track: { height: 4, borderRadius: 2, overflow: "hidden", marginTop: -space(0.5) },
  fill: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, transformOrigin: "left" },
  thumbs: { columnGap: space(1) },
  thumbColumn: { alignItems: "center", rowGap: space(0.5) },
  thumb: { width: 56, height: 56, borderRadius: radius.control },
  glyph: { width: 16, height: 16 },
  details: { rowGap: space(1) },
  detail: { flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  detailThumb: { width: 40, height: 40, borderRadius: radius.control },
  detailText: { flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", columnGap: space(2), marginTop: -space(1) },
  textButton: { minHeight: TARGET_MIN, justifyContent: "center" },
  pressed: { opacity: 0.7 },
  underline: { textDecorationLine: "underline" },
});
