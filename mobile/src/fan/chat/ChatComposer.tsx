import { useState, type ReactNode, type Ref, type RefObject } from "react";
import { Pressable, StyleSheet, TextInput, View, type HostInstance, type TextInputInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { fieldStroke } from "~/ui/fan-look";
import { Icon, type IconName } from "~/ui/Icon";
import { COMPOSER_PLACEHOLDER, counterLine, messageLength, SEND } from "./chat-words";

/** The field's resting height, and five lines of it before it scrolls (§5.6). */
const FIELD_MIN = 48;
const FIELD_MAX = 136;
/** Typing stops here: the API takes 500, and the counter says why the rest won't send. */
export const COMPOSER_MAX_LENGTH = 520;

/** The bar at the chat's foot: the composer, or what's there instead (§5.6, §5.7), above the home indicator or the keyboard. */
export function ComposerBar({ bottom, children }: { bottom: number; children: ReactNode }) {
  const palette = usePalette();
  return <View style={[styles.bar, { paddingBottom: bottom, backgroundColor: palette.background, borderTopColor: palette.surfaceBorder }]}>{children}</View>;
}

/** One line over the composer's row: a busy room's countdown, a failed poll, being offline (§5.7, §5.14). */
export function NoticeLine({ icon, text, strong = false }: { icon?: IconName; text: string; strong?: boolean }) {
  const palette = usePalette();
  return (
    <View testID="chat-notice" style={styles.notice}>
      {icon ? <Icon name={icon} size={16} color={strong ? palette.foreground : palette.muted} /> : null}
      <AppText variant={strong ? "bodyS" : "metaS"} tone={strong ? "foreground" : "muted"} style={styles.noticeText}>
        {text}
      </AppText>
    </View>
  );
}

/**
 * Event chat's composer (docs/design/event-chat.md §5.6): a field that grows to five lines, and Send, which is never
 * disabled or busy: a send shows at once and clears the field (the caller's `onSend`). The counter shows from 450
 * characters, in `danger` past 500; a send then keeps the text and says why.
 */
export function ChatComposer({
  value,
  onChange,
  onSend,
  eventTitle,
  notice,
  error,
  inputRef,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  eventTitle: string | null;
  /** The notice slot (NoticeLine), or null. */
  notice: ReactNode;
  /** The field's error (a send over 500 characters): said with its name. */
  error: string | null;
  inputRef?: Ref<TextInputInstance>;
}) {
  const palette = usePalette();
  const look = useFanLook();
  const [focused, setFocused] = useState(false);
  const counter = counterLine(messageLength(value));
  const stroke = error ? { borderColor: palette.danger, borderWidth: focused ? 2 : strokeControl } : fieldStroke(look, palette, focused);
  const label = `Message the ${eventTitle ?? "event"} chat`;
  return (
    <View style={styles.composer}>
      {notice}
      {counter ? (
        <AppText testID="chat-counter" variant="metaS" tone={counter.over ? "danger" : "muted"} style={styles.counter}>
          {counter.text}
        </AppText>
      ) : null}
      <View style={styles.row}>
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChange}
          multiline
          maxLength={COMPOSER_MAX_LENGTH}
          placeholder={COMPOSER_PLACEHOLDER}
          placeholderTextColor={palette.muted}
          selectionColor={palette.foreground}
          accessibilityLabel={error ? `${label}. ${error}` : label}
          aria-invalid={error ? true : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            type.body,
            styles.field,
            stroke,
            {
              color: palette.foreground,
              backgroundColor: palette.card,
              // The text stays where it is as the stroke thickens: the resting box is 48.
              paddingHorizontal: space(1.5) + strokeControl - stroke.borderWidth,
              paddingVertical: 10.5 + strokeControl - stroke.borderWidth,
            },
          ]}
        />
        <Button variant="signal" label={SEND} onPress={onSend} />
      </View>
    </View>
  );
}

/**
 * What replaces the composer when this account can't post (§5.7), in the composer bar's own box so nothing jumps; with
 * an action where there's something to do (an email to confirm: Send code). `barRef`: its words, for focus after a
 * refused send.
 */
export function ChatClosedBar({
  text,
  action,
  barRef,
}: {
  text: string;
  action?: { label: string; onPress: () => void; busy?: boolean };
  barRef?: RefObject<HostInstance | null>;
}) {
  return (
    <View testID="chat-closed-bar" style={styles.closed}>
      <View
        ref={(node) => {
          if (barRef) barRef.current = node;
        }}
        accessible
        accessibilityLabel={text}
        style={styles.closedText}
      >
        <AppText variant="bodyS" tone="muted">
          {text}
        </AppText>
      </View>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.label}
          accessibilityState={{ busy: action.busy === true }}
          onPress={action.busy ? undefined : action.onPress}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <AppText variant="label">{action.label}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: 1, paddingTop: space(1), paddingHorizontal: space(2) },
  composer: { rowGap: space(0.5) },
  notice: { flexDirection: "row", alignItems: "center", columnGap: space(1), marginBottom: space(0.5) },
  noticeText: { flex: 1 },
  counter: { textAlign: "right" },
  row: { flexDirection: "row", alignItems: "flex-end", columnGap: space(1) },
  field: { flex: 1, minHeight: FIELD_MIN, maxHeight: FIELD_MAX, borderRadius: radius.control, textAlignVertical: "top" },
  closed: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(2) },
  closedText: { flex: 1 },
  action: { minHeight: TARGET_MIN, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "center" },
  pressed: { opacity: 0.7 },
});
