import type { Ref } from "react";
import { Pressable, StyleSheet, View, type AccessibilityRole, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { useFanLook } from "~/theme/fan-look";
import { brand, figma, light, space, strokeControl, TARGET_MIN, type FanLook, type Palette } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Dots } from "./Dots";
import { chipRadius } from "./fan-look";
import { Icon } from "./Icon";

/** App v8's chip height. */
export const CHIP_HEIGHT = 32;

/**
 * A selected chip's fill, label colour and whether it shows the two dots (FanLook.selectedChip): the Figma's orange
 * fill with black words and no dots, or `foreground` (white on the dark side, black on the light sheet) with
 * `background` words and the dots. Day cells and the filter button share it.
 */
export function selectedLook(
  look: FanLook,
  palette: Palette,
  pressed: boolean,
): { fill: string; ink: string; dots: boolean; opacity: number } {
  return look.selectedChip === "signal"
    ? { fill: brand.signal, ink: brand.signalForeground, dots: false, opacity: pressed ? 0.85 : 1 }
    : { fill: palette.foreground, ink: palette.background, dots: true, opacity: pressed ? 0.85 : 1 };
}

interface Props {
  label: string;
  onPress: () => void;
  selected?: boolean;
  /**
   * `check`: one of several that can be chosen together (a checkbox).
   * `option`: one of a single-select group (a radio). `menu`: opens a sheet (no chevron in App v8). `remove`: removes
   * an active filter (a trailing ✕, always selected-looking). `plain`: an outline action ("Clear"). `shortcut`: looks
   * like an option but goes somewhere (Search's scenes, which open results): a button, selected-looking when `selected`.
   */
  kind: "check" | "option" | "menu" | "remove" | "plain" | "shortcut";
  accessibilityLabel?: string;
  hint?: string;
  disabled?: boolean;
  /** App v8 S1's shelves: the chosen one looks like the others (a screen reader hears which). */
  quiet?: boolean;
  ref?: Ref<PressableInstance>;
}

/**
 * A chip, as App v8's `App / Chip`: 32pt tall (its touch area reaches 48 with hit slop), radius 8, 12 in from each
 * side, a glass fill with a 1pt light edge when unselected; selected per the look in scope (`useFanLook()`: orange
 * with black words, or white with the two dots). Its label may wrap to 2 lines at large text; it never grows wider
 * than its row.
 */
export function Chip({ label, onPress, selected = false, kind, accessibilityLabel, hint, disabled = false, quiet = false, ref }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const corners = chipRadius(fanLook);
  const showSelected = kind === "remove" || (selected && kind !== "plain" && !quiet);
  const role: AccessibilityRole = kind === "option" ? "radio" : kind === "check" ? "checkbox" : "button";
  return (
    <Pressable
      ref={ref}
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={kind === "option" || kind === "check" ? { checked: selected, disabled } : kind === "shortcut" ? { selected, disabled } : { disabled }}
      disabled={disabled}
      hitSlop={CHIP_SLOP}
      onPress={onPress}
      style={({ pressed }) => {
        if (showSelected) {
          const look = selectedLook(fanLook, palette, pressed);
          return [styles.chip, { borderRadius: corners, backgroundColor: look.fill, borderColor: look.fill, opacity: look.opacity }];
        }
        return [
          styles.chip,
          // On the light sheet the glass would be a grey slab under black words: the outline instead.
          palette === light
            ? { borderRadius: corners, borderWidth: strokeControl, borderColor: disabled ? palette.disabled : palette.foreground }
            : { borderRadius: corners, backgroundColor: figma.glass, borderColor: disabled ? palette.disabled : figma.glassStroke },
          pressed && !disabled && { backgroundColor: palette.hover },
        ];
      }}
    >
      {({ pressed }) => {
        const look = selectedLook(fanLook, palette, pressed);
        const ink = showSelected ? look.ink : disabled ? palette.disabled : palette.foreground;
        return (
          <View style={styles.inner}>
            {showSelected && look.dots && kind !== "remove" ? <Dots /> : null}
            <AppText variant="fLabel" maxFontSizeMultiplier={2} numberOfLines={2} style={[styles.label, { color: ink }]}>
              {label}
            </AppText>
            {kind === "remove" ? <Icon name="close" size={14} color={ink} /> : null}
          </View>
        );
      }}
    </Pressable>
  );
}

/** A 32 chip's touch area, grown to 48 tall. */
const CHIP_SLOP = { top: (TARGET_MIN - CHIP_HEIGHT) / 2, bottom: (TARGET_MIN - CHIP_HEIGHT) / 2 };

const styles = StyleSheet.create({
  chip: {
    minHeight: CHIP_HEIGHT,
    paddingHorizontal: 12.5,
    paddingVertical: space(0.5),
    borderWidth: 1,
    justifyContent: "center",
    maxWidth: "100%",
  },
  inner: { flexDirection: "row", alignItems: "center", columnGap: space(0.5) },
  label: { flexShrink: 1 },
});
