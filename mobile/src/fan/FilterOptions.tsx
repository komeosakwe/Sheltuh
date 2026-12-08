import { StyleSheet, View } from "react-native";
import { EVENT_CATEGORIES, type EventCategory } from "~/shared";
import { space } from "~/theme/tokens";
import { Chip } from "~/ui/Chip";
import { DayStrip } from "./DayStrip";
import { stripDays, UNDER_PRICE_LABEL, type PriceFilter, type WhenFilter } from "./filters";

/**
 * The filter set's sections as option chips (docs/design/app-fan-b1.md §6.5): Scene's one-section sheets and
 * Search's Filters sheet both build from these.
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

const WHEN_OPTIONS: { label: string; value: WhenFilter }[] = [
  { label: "Any", value: { kind: "any" } },
  { label: "Tonight", value: { kind: "tonight" } },
  { label: "This weekend", value: { kind: "weekend" } },
];

const PRICE_OPTIONS: { label: string; value: PriceFilter }[] = [
  { label: "Any", value: "any" },
  { label: "Free", value: "free" },
  { label: UNDER_PRICE_LABEL, value: "under25" },
];

const CATEGORY_OPTIONS: { label: string; value: EventCategory }[] = EVENT_CATEGORIES.map((category) => ({ label: category.label, value: category.value }));

const SCENE_OPTIONS: { label: string; value: EventCategory | null }[] = [{ label: "Any", value: null }, ...CATEGORY_OPTIONS];

/** Any, Tonight, This weekend, then the 14-day strip: picking a day unselects the others, and the other way round. */
export function WhenOptions({ when, now, onSelect }: { when: WhenFilter; now: Date; onSelect: (when: WhenFilter) => void }) {
  return (
    <View style={styles.when}>
      <OptionGroup name="When" options={WHEN_OPTIONS} isSelected={(value) => value.kind === when.kind} onSelect={onSelect} />
      <View accessibilityRole="radiogroup" accessibilityLabel="Day">
        <DayStrip days={stripDays(now)} selected={when.kind === "day" ? when.date : null} onSelect={(date) => onSelect({ kind: "day", date })} />
      </View>
    </View>
  );
}

/** Any, Free, Under A$25 (checked on the all-inclusive price). */
export function PriceOptions({ price, onSelect }: { price: PriceFilter; onSelect: (price: PriceFilter) => void }) {
  return <OptionGroup name="Price" options={PRICE_OPTIONS} isSelected={(value) => value === price} onSelect={onSelect} />;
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
