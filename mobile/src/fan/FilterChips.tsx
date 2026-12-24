import { useRef, type RefObject } from "react";
import { ScrollView, StyleSheet, type HostInstance, type PressableInstance } from "react-native";
import { space } from "~/theme/tokens";
import { focusOn } from "~/ui/announce";
import { Chip } from "~/ui/Chip";
import { areaLabel, categoryName, NO_FILTERS, priceLabel, sortLabel, whenLabel, type EventFilters } from "./filters";

/** The active filters, one removable chip each, in the sheet's order: date, area, price, type, then the order. */
export function activeFilterChips(filters: EventFilters): { label: string; without: EventFilters }[] {
  const chips: { label: string; without: EventFilters }[] = [];
  const when = whenLabel(filters.when);
  if (when) chips.push({ label: when, without: { ...filters, when: NO_FILTERS.when } });
  const area = areaLabel(filters.area);
  if (area) chips.push({ label: area, without: { ...filters, area: NO_FILTERS.area } });
  const price = priceLabel(filters.price);
  if (price) chips.push({ label: price, without: { ...filters, price: NO_FILTERS.price } });
  const scene = categoryName(filters.category);
  if (scene) chips.push({ label: scene, without: { ...filters, category: NO_FILTERS.category } });
  const sort = sortLabel(filters.sort);
  if (sort) chips.push({ label: sort, without: { ...filters, sort: NO_FILTERS.sort } });
  return chips;
}

/**
 * G3's row of active filters (docs/design/app-fan-b1.md §5.3, "Removable"): the whole chip removes its filter.
 * Nothing when no filter is set. A removed chip takes VoiceOver's focus with it, so focus moves to the chip after it
 * (or before it, for the last), or to `afterLast` (the Filters button) once none is left.
 */
export function FilterChips({
  filters,
  onChange,
  afterLast,
}: {
  filters: EventFilters;
  onChange: (filters: EventFilters) => void;
  afterLast?: RefObject<HostInstance | null>;
}) {
  const refs = useRef(new Map<string, PressableInstance>());
  const chips = activeFilterChips(filters);
  if (chips.length === 0) return null;
  const remove = (index: number) => {
    const chip = chips[index];
    if (!chip) return;
    const neighbour = chips[index + 1] ?? chips[index - 1];
    onChange(chip.without);
    // Read a frame on (focusOn), once the row has re-rendered without the chip.
    if (neighbour) focusOn({ get current() { return refs.current.get(neighbour.label) ?? null; } });
    else if (afterLast) focusOn(afterLast);
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {chips.map((chip, index) => (
        <Chip
          key={chip.label}
          ref={(element) => {
            if (element) refs.current.set(chip.label, element);
            else refs.current.delete(chip.label);
          }}
          kind="remove"
          label={chip.label}
          accessibilityLabel={`Remove filter: ${chip.label}`}
          onPress={() => remove(index)}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: space(2), columnGap: space(1) },
});
