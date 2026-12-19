import type { Ref } from "react";
import { Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";

/** The count's cell: at least this wide, growing with large text (the − and + 32 squares, 48 to touch). */
const COUNT_MIN_WIDTH = 24;
/** The count grows with the phone's text size up to this, then stops (docs/design/app-fan-b4.md §2.2). */
const COUNT_MAX_SCALE = 2;

interface Props {
  /** The ticket type's name, for the buttons' labels ("Add one Early"). */
  name: string;
  count: number;
  /** The count as a screen reader says it: "2", or "1 group" for a group ticket. */
  countWords: string;
  /** − at 0, + at the cap: the glyph dims and a press changes nothing (the panel says why). */
  atMin: boolean;
  atMax: boolean;
  /** The limit line ("Up to 8 per booking.", "Only 3 left."), as +'s hint. */
  limitHint?: string;
  onStep: (delta: 1 | -1) => void;
  /** For moving focus to + ("Choose a ticket first."). */
  plusRef?: Ref<PressableInstance>;
}

/**
 * A ticket type's − n + (App v8 E3): two 32pt outline squares (radius 8, touch areas 48 by slop) with the count
 * between them. The − and + are separate
 * buttons carrying the count as their value; the count itself is hidden from screen readers. At a limit a button
 * stays pressable (only said disabled), so a press can say why nothing changed.
 */
export function QuantityStepper({ name, count, countWords, atMin, atMax, limitHint, onStep, plusRef }: Props) {
  return (
    <View style={styles.control}>
      <StepButton label={`Remove one ${name}`} icon="minus" value={countWords} atLimit={atMin} onPress={() => onStep(-1)} />
      <View
        style={styles.count}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AppText variant="fBodyM" maxFontSizeMultiplier={COUNT_MAX_SCALE} style={styles.countText}>
          {count}
        </AppText>
      </View>
      <StepButton
        label={`Add one ${name}`}
        icon="plus"
        value={countWords}
        atLimit={atMax}
        hint={limitHint}
        onPress={() => onStep(1)}
        buttonRef={plusRef}
      />
    </View>
  );
}

function StepButton({
  label,
  icon,
  value,
  atLimit,
  hint,
  onPress,
  buttonRef,
}: {
  label: string;
  icon: "minus" | "plus";
  value: string;
  atLimit: boolean;
  hint?: string;
  onPress: () => void;
  buttonRef?: Ref<PressableInstance>;
}) {
  const palette = usePalette();
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      accessibilityState={{ disabled: atLimit }}
      accessibilityHint={hint}
      onPress={onPress}
      hitSlop={(TARGET_MIN - CELL) / 2}
      style={({ pressed }) => [styles.cell, { borderColor: atLimit ? palette.disabled : palette.foreground }, pressed && { backgroundColor: palette.hover }]}
    >
      <Icon name={icon} size={18} color={atLimit ? palette.disabled : palette.foreground} />
    </Pressable>
  );
}

/** App v8's stepper square. */
const CELL = 32;

const styles = StyleSheet.create({
  control: { flexDirection: "row", flexShrink: 0, alignItems: "center", columnGap: space(1) },
  cell: { width: CELL, height: CELL, borderWidth: strokeControl, borderRadius: radius.control, alignItems: "center", justifyContent: "center" },
  count: { minWidth: COUNT_MIN_WIDTH, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" },
  countText: { fontVariant: ["tabular-nums"], textAlign: "center" },
});
