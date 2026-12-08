import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { selectedLook } from "~/ui/Chip";
import { Dots } from "~/ui/Dots";
import type { StripDay } from "./filters";

/**
 * The When section's 14 days from today (docs/design/app-fan-b1.md §6.5): radios in the When group, each "Today"
 * or its weekday over its date; the chosen day selected as the chips are (fanLook.selectedChip).
 */
export function DayStrip({ days, selected, onSelect }: { days: StripDay[]; selected: string | null; onSelect: (date: string) => void }) {
  const palette = usePalette();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      {days.map((day) => {
        const isSelected = day.date === selected;
        return (
          <Pressable
            key={day.date}
            accessibilityRole="radio"
            accessibilityLabel={day.spoken}
            accessibilityState={{ checked: isSelected }}
            onPress={() => onSelect(day.date)}
            style={({ pressed }) => {
              if (isSelected) {
                const look = selectedLook(palette, pressed);
                return [styles.cell, { backgroundColor: look.fill, borderColor: look.fill, opacity: look.opacity }];
              }
              return [styles.cell, { borderColor: palette.foreground }, pressed && { backgroundColor: palette.hover }];
            }}
          >
            {({ pressed }) => {
              const look = selectedLook(palette, pressed);
              const ink = isSelected ? look.ink : palette.foreground;
              return (
                <>
                  <View style={styles.dotSlot}>{isSelected && look.dots ? <Dots /> : null}</View>
                  <AppText variant="metaS" maxFontSizeMultiplier={2} style={{ color: isSelected ? ink : palette.muted }}>
                    {day.weekday}
                  </AppText>
                  <AppText variant="itemTitle" maxFontSizeMultiplier={2} style={[styles.date, { color: ink }]}>
                    {day.day}
                  </AppText>
                </>
              );
            }}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  strip: { columnGap: space(1) },
  cell: {
    minWidth: 48,
    minHeight: 64,
    // Radius 8 whatever the chips' shape: the Figma's day cells (A6) are rounded squares beside pill chips.
    borderRadius: radius.control,
    borderWidth: strokeControl,
    padding: space(1),
    alignItems: "center",
    justifyContent: "center",
  },
  dotSlot: { height: 4, marginBottom: 2 },
  date: { fontVariant: ["tabular-nums"] },
});
