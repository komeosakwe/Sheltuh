import type { Ref } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { brand, radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Icon, type IconName } from "./Icon";

interface Props {
  label: string;
  onPress: () => void;
  /**
   * `signal`: the screen's one primary action (orange, black label); `solid`: black (white in Dark and at the
   * door); `outline`: the 1.5pt stroke; `danger`: the 1.5pt stroke and label in `danger`, filled `danger` while
   * pressed (docs/design/account-deletion.md §5.5). `danger` is only ever for deleting, or asking to delete.
   */
  /** `outlineSignal`: App v8's Follow, an orange line and orange words. */
  variant?: "signal" | "solid" | "outline" | "outlineSignal" | "danger";
  busy?: boolean;
  /** Said while busy ("Signing in…"); the label otherwise. */
  busyLabel?: string;
  disabled?: boolean;
  hint?: string;
  /** What VoiceOver calls it, when the visible label needs its context ("Undo check-in, General admission…"). */
  accessibilityLabel?: string;
  /** For moving VoiceOver's focus to it (`focusOn`). */
  ref?: Ref<PressableInstance>;
  /**
   * As wide as its label (at least 160), never wider than the column: centred (a screen's single button), or at the
   * start ("start": Me's Sign out).
   */
  hug?: boolean | "start";
  /**
   * One of a pair (ButtonPair): grows to share the row, 144 at least before the pair stacks (a number: that width
   * instead, for a longer label; "full": always stacked full width, at large text, §5.8).
   */
  paired?: boolean | number | "full";
  /** A 20pt icon (16 on an `s` button, App v8's Going) before the label, in the label's colour ("Share", "Going"). */
  icon?: IconName;
  /** Waiting on something, but still tappable (Follow before the followed hosts are read): said as busy. */
  pending?: boolean;
  /**
   * App v8's sizes: `l` 48 (main actions), `m` 40 (inline, next to fields), `s` 32 with 16 each side (in rows: Follow, I'm going; its
   * touch area reaches 48 with hit slop).
   */
  size?: "l" | "m" | "s";
  /** S only: 12 in from each side instead of 16 (F2's Change photo). */
  tight?: boolean;
}

const HEIGHTS = { l: TARGET_MIN, m: 40, s: 32 } as const;

/** A paired button's width before its pair stacks: two sit side by side at 390, stack at 320. */
const PAIRED_MIN = 144;

/** App v8's `App / Button` (radius 8, Label/Button words), its label free to wrap at large text sizes. */
export function Button({
  label,
  onPress,
  variant = "solid",
  busy = false,
  busyLabel,
  disabled = false,
  hint,
  accessibilityLabel,
  ref,
  hug = false,
  paired = false,
  icon,
  pending = false,
  size = "l",
  tight = false,
}: Props) {
  const palette = usePalette();
  const fill =
    variant === "signal" ? brand.signal : variant === "solid" ? palette.accent : "transparent";
  const ink =
    variant === "signal"
      ? brand.signalForeground
      : variant === "solid"
        ? palette.accentForeground
        : variant === "danger"
          ? palette.danger
          : variant === "outlineSignal"
            ? brand.signal
            : palette.foreground;
  const inactive = disabled || busy;
  const shown = busy && busyLabel ? busyLabel : label;
  const danger = variant === "danger";
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={busy ? shown : (accessibilityLabel ?? shown)}
      accessibilityHint={hint}
      accessibilityState={{ disabled: inactive, busy: busy || pending }}
      disabled={inactive}
      onPress={onPress}
      hitSlop={size === "l" ? undefined : { top: (TARGET_MIN - HEIGHTS[size]) / 2, bottom: (TARGET_MIN - HEIGHTS[size]) / 2 }}
      style={({ pressed }) => [
        styles.button,
        { minHeight: HEIGHTS[size], paddingVertical: size === "l" ? space(1.5) : space(0.5), paddingHorizontal: tight ? 11.5 : size === "s" || size === "m" || paired !== false ? space(2) : space(3) },
        hug === true && styles.hug,
        hug === "start" && styles.hugStart,
        paired !== false && [styles.paired, { flexBasis: paired === "full" ? "100%" : typeof paired === "number" ? paired : PAIRED_MIN }],
        { backgroundColor: disabled ? palette.surface : fill },
        variant === "outlineSignal" && { minWidth: 80, borderWidth: 1, borderColor: disabled ? palette.disabled : brand.signal },
        variant === "outline" && { borderWidth: 1, borderColor: palette.foreground },
        danger && { borderWidth: strokeControl, borderColor: palette.danger },
        // Danger fills red instead of fading (its label turns dangerForeground below).
        pressed && (danger ? { backgroundColor: palette.danger } : styles.pressed),
      ]}
    >
      {({ pressed }) => {
        const colour = disabled ? palette.disabled : danger && pressed ? palette.dangerForeground : ink;
        return (
          <View style={styles.inner}>
            {busy ? (
              <ActivityIndicator color={colour} />
            ) : icon ? (
              // Never squeezed by a label that's short of room: the label wraps instead.
              <View style={styles.icon}>
                <Icon name={icon} size={size === "s" ? 16 : 20} color={colour} />
              </View>
            ) : null}
            <AppText variant={size === "s" ? "fBodySStrong" : "fBodyMStrong"} style={[styles.label, { color: colour }]}>
              {shown}
            </AppText>
          </View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: TARGET_MIN,
    borderRadius: radius.control,
    paddingHorizontal: space(3),
    paddingVertical: space(1.5),
    justifyContent: "center",
  },
  // App v8 buttons hug their label.
  hug: { alignSelf: "center", maxWidth: "100%" },
  hugStart: { alignSelf: "flex-start", maxWidth: "100%" },
  paired: { flexGrow: 1 },
  icon: { flexShrink: 0 },
  inner: { flexDirection: "row", alignItems: "center", justifyContent: "center", columnGap: space(1) },
  // Shrinks beside the spinner, so a long label wraps at large text instead of overflowing.
  label: { flexShrink: 1, textAlign: "center" },
  pressed: { opacity: 0.8 },
});
