import { ScrollView, StyleSheet } from "react-native";
import { space } from "~/theme/tokens";
import { Chip } from "~/ui/Chip";
import { categoryName, NO_FILTERS, priceLabel, whenLabel, type EventFilters } from "./filters";

/** The active filters, one removable chip each, When then Price then Scene. */
export function activeFilterChips(filters: EventFilters): { label: string; without: EventFilters }[] {
  const chips: { label: string; without: EventFilters }[] = [];
  const when = whenLabel(filters.when);
  if (when) chips.push({ label: when, without: { ...filters, when: NO_FILTERS.when } });
  const price = priceLabel(filters.price);
  if (price) chips.push({ label: price, without: { ...filters, price: NO_FILTERS.price } });
  const scene = categoryName(filters.category);
  if (scene) chips.push({ label: scene, without: { ...filters, category: NO_FILTERS.category } });
  return chips;
}

/**
 * G3's row of active filters (docs/design/app-fan-b1.md §5.3, "Removable"): the whole chip removes its filter.
 * Nothing when no filter is set.
 */
export function FilterChips({ filters, onChange }: { filters: EventFilters; onChange: (filters: EventFilters) => void }) {
  const chips = activeFilterChips(filters);
  if (chips.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {chips.map((chip) => (
        <Chip key={chip.label} kind="remove" label={chip.label} accessibilityLabel={`Remove filter: ${chip.label}`} onPress={() => onChange(chip.without)} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: space(2), columnGap: space(1) },
});
