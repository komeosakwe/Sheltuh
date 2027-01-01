import type { Ref, RefObject } from "react";
import { Pressable, StyleSheet, View, type HostInstance, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLargeText } from "~/fan/large-text";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { IconButton } from "~/ui/IconButton";
import { PHOTOS } from "~/fan/album/album-words";
import { CHAT_OPTIONS } from "./chat-words";

/**
 * The chat's header (docs/design/event-chat.md §5.3): Back; the event's title over "128 members · Live", a link to the
 * event; Photos (the album, when there's one for this account); and Chat options. 56 under the status bar, a 1pt line
 * under it always (the list scrolls under it).
 */
export function ChatHeader({
  title,
  meta,
  onBack,
  onEvent,
  onPhotos = null,
  onOptions,
  titleRef,
  optionsRef,
}: {
  title: string;
  /** "128 members · Live"; null for nothing to say yet. */
  meta: string | null;
  onBack: () => void;
  /** Opens the event's page; null when it can't be (not read). */
  onEvent: (() => void) | null;
  /** Opens the album; null (the default) when there's none for this account. */
  onPhotos?: (() => void) | null;
  /** Null: no options yet (not in the chat). */
  onOptions: (() => void) | null;
  titleRef: RefObject<HostInstance | null>;
  optionsRef?: Ref<PressableInstance>;
}) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const large = useLargeText();
  const label = [title, meta?.replace(" · ", ", ")].filter(Boolean).join(", ");
  const words = (
    <>
      <AppText variant="itemTitle" numberOfLines={large ? 2 : 1}>
        {title}
      </AppText>
      {meta ? (
        <AppText variant="metaS" tone="muted" numberOfLines={1}>
          {meta}
        </AppText>
      ) : null}
    </>
  );
  return (
    <View style={[styles.bar, { paddingTop: insets.top, backgroundColor: palette.background, borderBottomColor: palette.surfaceBorder }]}>
      <View style={[styles.row, { paddingLeft: space(1) + insets.left, paddingRight: space(1) + insets.right }]}>
        <IconButton icon="back" label="Back" onPress={onBack} />
        {onEvent ? (
          <Pressable
            ref={(node) => {
              titleRef.current = node;
            }}
            accessibilityRole="link"
            accessibilityLabel={label}
            accessibilityHint="Opens the event"
            onPress={onEvent}
            style={({ pressed }) => [styles.title, pressed && { backgroundColor: palette.hover }]}
          >
            {words}
          </Pressable>
        ) : (
          <View
            ref={(node) => {
              titleRef.current = node;
            }}
            accessible
            accessibilityRole="header"
            accessibilityLabel={label}
            style={styles.title}
          >
            {words}
          </View>
        )}
        {onPhotos ? <IconButton icon="photos" label={PHOTOS} hint="Opens the photos" onPress={onPhotos} /> : null}
        {onOptions ? <IconButton ref={optionsRef} icon="more" label={CHAT_OPTIONS} onPress={onOptions} /> : <View style={styles.balance} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1 },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center" },
  title: { flex: 1, minHeight: TARGET_MIN, justifyContent: "center", paddingLeft: space(0.5), paddingRight: space(1), borderRadius: radius.control },
  balance: { width: TARGET_MIN },
});
