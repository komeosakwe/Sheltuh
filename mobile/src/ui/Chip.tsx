import type { Ref } from "react";
import { Pressable, StyleSheet, View, type AccessibilityRole, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { useFanLook } from "~/theme/fan-look";
import { brand, space, strokeControl, TARGET_MIN, type FanLook, type Palette } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Dots } from "./Dots";
import { chipRadius } from "./fan-look";
import { Icon } from "./Icon";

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
   * `option`: one of a single-select group (a radio). `menu`: opens a sheet (a trailing chevron). `remove`: removes
   * an active filter (a trailing ✕, always selected-looking). `plain`: an outline action ("Clear"). `shortcut`: looks
   * like an option but goes somewhere (Search's scenes, which open results): a button, selected-looking when `selected`.
   */
  kind: "option" | "menu" | "remove" | "plain" | "shortcut";
  accessibilityLabel?: string;
  hint?: string;
  disabled?: boolean;
  ref?: Ref<PressableInstance>;
}

/**
 * A chip (docs/design/app-fan-b1.md §5.3): 48pt tall, a 1.5 stroke when unselected; its corners and selected
 * look per the look in scope (`useFanLook()`). Its label may wrap to 2 lines at large text; it never grows wider than its row.
 */
export function Chip({ label, onPress, selected = false, kind, accessibilityLabel, hint, disabled = false, ref }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const corners = chipRadius(fanLook);
  const showSelected = kind === "remove" || (selected && kind !== "plain");
  const role: AccessibilityRole = kind === "option" ? "radio" : "button";
  return (
    <Pressable
      ref={ref}
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={kind === "option" ? { checked: selected, disabled } : kind === "shortcut" ? { selected, disabled } : { disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => {
        if (showSelected) {
          const look = selectedLook(fanLook, palette, pressed);
          return [styles.chip, { borderRadius: corners, backgroundColor: look.fill, borderColor: look.fill, opacity: look.opacity }];
        }
        return [
          styles.chip,
          { borderRadius: corners, borderColor: disabled ? palette.disabled : palette.foreground },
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
            <AppText variant="button" maxFontSizeMultiplier={2} numberOfLines={2} style={[styles.label, { color: ink }]}>
              {label}
            </AppText>
            {kind === "menu" ? <Icon name="chevronDown" size={16} color={ink} /> : null}
            {kind === "remove" ? <Icon name="close" size={16} color={ink} /> : null}
          </View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: TARGET_MIN,
    paddingHorizontal: space(2),
    borderWidth: strokeControl,
    justifyContent: "center",
    maxWidth: "100%",
  },
  inner: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  label: { flexShrink: 1 },
});
