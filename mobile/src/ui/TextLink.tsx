import { Pressable, StyleSheet } from "react-native";
import { space, TARGET_MIN } from "~/theme/tokens";
import { AppText, type TextStyleName } from "./AppText";

interface Props {
  label: string;
  onPress: () => void;
  /** "link" goes somewhere (another screen, a web page); "button" acts here. */
  role?: "link" | "button";
  hint?: string;
  variant?: TextStyleName;
  /** Can't be used right now (e.g. while the form is busy): greyed out, and said as dimmed. */
  disabled?: boolean;
  /** Working on it ("Sending…"): said as busy, still focusable and never dimmed; the caller ignores taps meanwhile. */
  busy?: boolean;
}

/** Underlined words in a 48pt target: never orange (orange text fails on white). */
export function TextLink({ label, onPress, role = "link", hint, variant = "bodyS", disabled = false, busy = false }: Props) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.target, pressed && styles.pressed]}
    >
      <AppText variant={variant} tone={disabled ? "muted" : "foreground"} style={styles.underline}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { minHeight: TARGET_MIN, justifyContent: "center", alignSelf: "flex-start", paddingVertical: space(0.5) },
  pressed: { opacity: 0.7 },
  underline: { textDecorationLine: "underline" },
});
