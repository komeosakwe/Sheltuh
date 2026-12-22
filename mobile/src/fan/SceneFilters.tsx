import { useRef, useState, type RefObject } from "react";
import { ScrollView, StyleSheet, View, type PressableInstance } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Chip } from "~/ui/Chip";
import { Sheet } from "~/ui/Sheet";
import { FilterButton } from "./FilterButton";
import { ANY_PRICE, filtersKey, hasFilters, isAnyPrice, NO_FILTERS, priceLabel, priceSpoken, whenLabel, type EventFilters, type PriceFilter } from "./filters";
import { WhenOptions } from "./FilterOptions";
import { FilterSheet } from "./FilterSheet";
import { PriceRange } from "./PriceRange";

type Section = "when" | "area" | "price" | "all";

/** The area the feed covers: Sheltüh is Melbourne-only for now (App v8's Melbourne chip). */
export const AREA = "Melbourne";
export const AREA_NOTE = "Sheltüh is in Melbourne for now.";

/**
 * App v8's top-bar chips (`App / Top bar · Map`): the filter button (all filters, D1), then Date and Price, each
 * opening its own sheet. A chip shows its value and the On look once set. Choosing a date applies it and closes the
 * sheet (the feed reloads from the top); the Price sheet's slider is a draft until Done applies it (Reset puts it
 * back to any price; closing the sheet any other way discards it). Between them, App v8's Melbourne (area) chip: the
 * feed is Melbourne's (Sheltüh's only city for now, so the API has no area filter), and its sheet says so, with
 * Melbourne as the one choice, already chosen.
 */
export function SceneFilters({
  filters,
  onChange,
  now,
  filtersButton,
}: {
  filters: EventFilters;
  onChange: (filters: EventFilters) => void;
  now: Date;
  /** The filter button, for a screen that moves VoiceOver's focus to it (Search, when what it was on goes). */
  filtersButton?: RefObject<PressableInstance | null>;
}) {
  const [open, setOpen] = useState<Section | null>(null);
  const [priceDraft, setPriceDraft] = useState<PriceFilter>(filters.price);
  // Each sheet hands screen-reader focus back to what opened it.
  const ownButton = useRef<PressableInstance>(null);
  const allButton = filtersButton ?? ownButton;
  const whenChip = useRef<PressableInstance>(null);
  const priceChip = useRef<PressableInstance>(null);
  const areaChip = useRef<PressableInstance>(null);
  const whenValue = whenLabel(filters.when);
  const priceValue = priceLabel(filters.price);
  const setCount = [filters.when.kind !== "any", !isAnyPrice(filters.price), filters.category !== null].filter(Boolean).length;
  const apply = (next: EventFilters) => {
    setOpen(null);
    // Re-picking what's already chosen just closes the sheet: no reload.
    if (filtersKey(next) !== filtersKey(filters)) onChange(next);
  };
  const close = () => setOpen(null);

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        <FilterButton ref={allButton} count={setCount} onPress={() => setOpen("all")} />
        <Chip
          ref={whenChip}
          kind="menu"
          label={whenValue ?? "Date"}
          selected={whenValue !== null}
          accessibilityLabel={`Date, ${whenValue ?? "any"}`}
          hint="Opens date options"
          onPress={() => setOpen("when")}
        />
        <Chip
          ref={areaChip}
          kind="menu"
          label={AREA}
          accessibilityLabel={`Area, ${AREA}`}
          hint="Opens area options"
          onPress={() => setOpen("area")}
        />
        <Chip
          ref={priceChip}
          kind="menu"
          label={priceValue ?? "Price"}
          selected={priceValue !== null}
          accessibilityLabel={`Price, ${priceSpoken(filters.price)}`}
          hint="Opens price options"
          onPress={() => {
            setPriceDraft(filters.price);
            setOpen("price");
          }}
        />
        {hasFilters(filters) ? <Chip kind="plain" label="Clear" accessibilityLabel="Clear all filters" onPress={() => onChange(NO_FILTERS)} /> : null}
      </ScrollView>

      <FilterSheet visible={open === "all"} filters={filters} now={now} onApply={apply} onClose={close} returnFocusTo={allButton} />

      <Sheet visible={open === "when"} title="Date" onClose={close} returnFocusTo={whenChip}>
        <WhenOptions when={filters.when} now={now} onSelect={(when) => apply({ ...filters, when })} />
      </Sheet>

      <Sheet visible={open === "area"} title="Area" onClose={close} returnFocusTo={areaChip}>
        <View style={styles.area}>
          <View style={styles.areaChoice}>
            <Chip kind="option" label={AREA} selected onPress={close} />
          </View>
          <AppText variant="fBodyS" tone="muted">
            {AREA_NOTE}
          </AppText>
        </View>
      </Sheet>

      <Sheet
        visible={open === "price"}
        title="Price"
        onClose={close}
        returnFocusTo={priceChip}
        action={{ label: "Reset", accessibilityLabel: "Reset price", onPress: () => setPriceDraft(ANY_PRICE) }}
        primary={{
          label: "Done",
          accessibilityLabel: `Done, ${isAnyPrice(priceDraft) ? "any price" : priceSpoken(priceDraft)}`,
          onPress: () => apply({ ...filters, price: priceDraft }),
        }}
        oneButton
      >
        <PriceRange value={priceDraft} onChange={setPriceDraft} />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: space(2), columnGap: space(1), alignItems: "center" },
  area: { rowGap: space(2) },
  areaChoice: { flexDirection: "row" },
});
