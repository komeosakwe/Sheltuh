import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type PressableInstance } from "react-native";
import { EVENT_CATEGORIES, type EventCategory } from "~/shared";
import { space } from "~/theme/tokens";
import { Chip } from "~/ui/Chip";
import { Sheet } from "~/ui/Sheet";
import { DayStrip } from "./DayStrip";
import {
  ANY_PRICE,
  categoryName,
  filtersKey,
  hasFilters,
  isAnyPrice,
  NO_FILTERS,
  priceLabel,
  priceRangeTitle,
  priceSpoken,
  stripDays,
  whenLabel,
  type EventFilters,
  type PriceFilter,
  type WhenFilter,
} from "./filters";
import { PriceRange } from "./PriceRange";

type Section = "when" | "price" | "scene";

const NAMES: Record<Section, string> = { when: "When", price: "Price", scene: "Scene" };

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

const SCENE_OPTIONS: { label: string; value: EventCategory | null }[] = [
  { label: "Any", value: null },
  ...EVENT_CATEGORIES.map((category) => ({ label: category.label, value: category.value })),
];

/**
 * Scene's filter row (docs/design/app-fan-b1.md §6.2): When, Price and Scene menu chips, each opening its sheet,
 * and Clear once any is set. Choosing an option applies it and closes the sheet (the feed reloads from the top);
 * the Price sheet's slider is a draft until its button applies it (Reset puts it back to any price, and closing the
 * sheet any other way discards it).
 */
export function SceneFilters({ filters, onChange, now }: { filters: EventFilters; onChange: (filters: EventFilters) => void; now: Date }) {
  const [open, setOpen] = useState<Section | null>(null);
  const [priceDraft, setPriceDraft] = useState<PriceFilter>(filters.price);
  // Each sheet hands screen-reader focus back to the chip that opened it.
  const whenChip = useRef<PressableInstance>(null);
  const priceChip = useRef<PressableInstance>(null);
  const sceneChip = useRef<PressableInstance>(null);
  const values: Record<Section, string | null> = {
    when: whenLabel(filters.when),
    price: priceLabel(filters.price),
    scene: categoryName(filters.category),
  };
  const spoken: Record<Section, string> = { when: values.when ?? "any", price: priceSpoken(filters.price), scene: values.scene ?? "any" };
  const openSection = (section: Section) => {
    if (section === "price") setPriceDraft(filters.price);
    setOpen(section);
  };
  const apply = (next: EventFilters) => {
    setOpen(null);
    // Re-picking what's already chosen just closes the sheet: no reload.
    if (filtersKey(next) !== filtersKey(filters)) onChange(next);
  };
  const close = () => setOpen(null);
  const selectedDay = filters.when.kind === "day" ? filters.when.date : null;

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {(Object.keys(NAMES) as Section[]).map((section) => (
          <Chip
            key={section}
            ref={section === "when" ? whenChip : section === "price" ? priceChip : sceneChip}
            kind="menu"
            label={values[section] ?? NAMES[section]}
            selected={values[section] !== null}
            accessibilityLabel={`${NAMES[section]}, ${spoken[section]}`}
            hint={`Opens ${NAMES[section].toLowerCase()} options`}
            onPress={() => openSection(section)}
          />
        ))}
        {hasFilters(filters) ? <Chip kind="plain" label="Clear" accessibilityLabel="Clear all filters" onPress={() => onChange(NO_FILTERS)} /> : null}
      </ScrollView>

      <Sheet visible={open === "when"} title="When" onClose={close} returnFocusTo={whenChip}>
        <OptionGroup
          name="When"
          options={WHEN_OPTIONS}
          isSelected={(value) => value.kind === filters.when.kind}
          onSelect={(when) => apply({ ...filters, when })}
        />
        <View accessibilityRole="radiogroup" accessibilityLabel="Day">
          <DayStrip days={stripDays(now)} selected={selectedDay} onSelect={(date) => apply({ ...filters, when: { kind: "day", date } })} />
        </View>
      </Sheet>

      <Sheet
        visible={open === "price"}
        title="Price"
        onClose={close}
        returnFocusTo={priceChip}
        action={{ label: "Reset", accessibilityLabel: "Reset price", onPress: () => setPriceDraft(ANY_PRICE) }}
        primary={{
          label: priceRangeTitle(priceDraft),
          accessibilityLabel: `Show events, ${isAnyPrice(priceDraft) ? "any price" : priceSpoken(priceDraft)}`,
          onPress: () => apply({ ...filters, price: priceDraft }),
        }}
        oneButton
      >
        <PriceRange value={priceDraft} onChange={setPriceDraft} />
      </Sheet>

      <Sheet visible={open === "scene"} title="Scene" onClose={close} returnFocusTo={sceneChip}>
        <OptionGroup
          name="Scene"
          options={SCENE_OPTIONS}
          isSelected={(value) => value === filters.category}
          onSelect={(category) => apply({ ...filters, category })}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: space(2), columnGap: space(1) },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
});
