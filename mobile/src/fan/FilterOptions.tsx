import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { EVENT_CATEGORIES, type EventCategory } from "~/shared";
import { space } from "~/theme/tokens";
import { Chip } from "~/ui/Chip";
import { DayStrip } from "./DayStrip";
import { dayLabel, stripDays, type WhenFilter } from "./filters";

/**
 * The filter set's When and Scene sections as option chips (docs/design/app-fan-b1.md §6.5): Scene's one-section
 * sheets and Search's Filters sheet both build from these. Price is a range (PriceRange) in both.
 */

/** A single-select group of option chips, a radiogroup named for its section. */
function OptionGroup<T>({
  name,
  options,
  isSelected,
  onSelect,
}: {
  name: string;
  options: { label: string; value: T }[];
  isSelected: (value: T) => boolean;
  onSelect: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={name} style={styles.wrap}>
      {options.map((option) => (
        <Chip key={option.label} kind="option" label={option.label} selected={isSelected(option.value)} onPress={() => onSelect(option.value)} />
      ))}
    </View>
  );
}

const CATEGORY_OPTIONS: { label: string; value: EventCategory }[] = EVENT_CATEGORIES.map((category) => ({ label: category.label, value: category.value }));

const SCENE_OPTIONS: { label: string; value: EventCategory | null }[] = [{ label: "Any", value: null }, ...CATEGORY_OPTIONS];

type DateChoice = "tonight" | "tomorrow" | "weekend" | "week" | "pick";

/**
 * App v8's Date group: Tonight, Tomorrow, This weekend, This week and Pick dates (which opens the 14-day strip).
 * Tapping the chosen one again sets any time.
 */
export function WhenOptions({ when, now, onSelect }: { when: WhenFilter; now: Date; onSelect: (when: WhenFilter) => void }) {
  const days = stripDays(now);
  const today = days[0]?.date ?? "";
  const tomorrow = days[1]?.date ?? "";
  const chosen: DateChoice | null =
    when.kind === "tonight"
      ? "tonight"
      : when.kind === "weekend"
        ? "weekend"
        : when.kind === "week"
          ? "week"
          : when.kind === "day"
            ? when.date === tomorrow
              ? "tomorrow"
              : "pick"
            : null;
  const [picking, setPicking] = useState(chosen === "pick");
  const options: { label: string; value: DateChoice }[] = [
    { label: "Tonight", value: "tonight" },
    { label: "Tomorrow", value: "tomorrow" },
    { label: "This weekend", value: "weekend" },
    { label: "This week", value: "week" },
    { label: "Pick dates", value: "pick" },
  ];
  const choose = (value: DateChoice) => {
    if (value === "pick") {
      setPicking(!picking);
      return;
    }
    setPicking(false);
    if (value === chosen) onSelect({ kind: "any" });
    else if (value === "tonight") onSelect({ kind: "tonight" });
    else if (value === "tomorrow") onSelect({ kind: "day", date: tomorrow });
    else if (value === "weekend") onSelect({ kind: "weekend" });
    else onSelect({ kind: "week", from: today });
  };
  return (
    <View style={styles.when}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Date" style={styles.wrap}>
        {options.map((option) => (
          <Chip
            key={option.value}
            kind={option.value === "pick" ? "menu" : "option"}
            label={option.value === "pick" && chosen === "pick" && when.kind === "day" ? dayLabel(when.date) : option.label}
            selected={option.value === "pick" ? chosen === "pick" || picking : chosen === option.value}
            onPress={() => choose(option.value)}
          />
        ))}
      </View>
      {picking ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Day">
          <DayStrip days={days} selected={when.kind === "day" ? when.date : null} onSelect={(date) => onSelect({ kind: "day", date })} />
        </View>
      ) : null}
    </View>
  );
}

type SceneOptionsProps = {
  category: EventCategory | null;
  /** The group's name: "Scene" in Scene's own sheet, "Scenes" in Search's. */
  name?: string;
} & (
  | { includeAny?: true; onSelect: (category: EventCategory | null) => void }
  /** Search's empty field: the categories only, each a way into results. */
  | { includeAny: false; onSelect: (category: EventCategory) => void }
);

/** Any, then each category: one at a time (API gap 3). */
export function SceneOptions(props: SceneOptionsProps) {
  const { category, name = "Scene" } = props;
  const isSelected = (value: EventCategory | null) => value === category;
  if (props.includeAny === false) {
    // Each goes to results, so they're buttons, not a radiogroup (the heading above names them).
    const { onSelect } = props;
    return (
      <View style={styles.wrap}>
        {CATEGORY_OPTIONS.map((option) => (
          <Chip key={option.label} kind="shortcut" label={option.label} selected={isSelected(option.value)} onPress={() => onSelect(option.value)} />
        ))}
      </View>
    );
  }
  return <OptionGroup name={name} options={SCENE_OPTIONS} isSelected={isSelected} onSelect={props.onSelect} />;
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  when: { rowGap: space(1.5) },
});
