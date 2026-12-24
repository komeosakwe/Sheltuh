import { useState, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, StyleSheet, View, type HostInstance } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { space, type FanLook } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Sheet } from "~/ui/Sheet";
import { filtersKey, NO_FILTERS, type EventFilters } from "./filters";
import { AreaOptions, SortOptions, TypeOptions, WhenOptions } from "./FilterOptions";
import { PriceRange } from "./PriceRange";

interface Props {
  visible: boolean;
  /** What's applied now: the sheet starts from it each time it opens. */
  filters: EventFilters;
  now: Date;
  /** Applies the draft and closes: Show events, or any other close once the draft differs. */
  onApply: (filters: EventFilters) => void;
  /** Closes with nothing to apply (the draft is what's applied already). */
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}

/**
 * App v8's Filters sheet (D1), from the filter button on Scene and Search: Date, Area, Price, Type and Sort by, as a
 * draft. (The API has no area or order of its own: the phone checks and sorts what it reads, filters.ts.) Show events applies it and closes; closing any other way (the scrim,
 * the close button, Android's back, VoiceOver's escape) applies it too, as Scene's sheets apply each pick at once. The draft's clearing action, which
 * says so: the Figma's outline "Clear" beside an orange Show events (FanLook.sheetFooter `pair`), or "Reset" in the
 * header over one centred Show events (`single`). Either only clears the draft: the sheet stays open. No counts on
 * the button (API gap 5).
 */
export function FilterSheet({ visible, filters, now, onApply, onClose, returnFocusTo }: Props) {
  const look = useFanLook();
  const [draft, setDraft] = useState(filters);
  // Each opening starts from what's applied, not from a draft that was dropped.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setDraft(filters);
  }
  const clear = CLEAR[look.sheetFooter];
  return (
    <Sheet
      visible={visible}
      title="Filters"
      head="display"
      onClose={() => (filtersKey(draft) === filtersKey(filters) ? onClose() : onApply(draft))}
      returnFocusTo={returnFocusTo}
      action={{
        label: clear.label,
        accessibilityLabel: clear.accessibilityLabel,
        onPress: () => {
          setDraft(NO_FILTERS);
          AccessibilityInfo.announceForAccessibility(clear.said);
        },
      }}
      primary={{ label: "Done", accessibilityLabel: "Done, show events", onPress: () => onApply(draft) }}
    >
      <Section label="Date">
        <WhenOptions when={draft.when} now={now} onSelect={(when) => setDraft({ ...draft, when })} />
      </Section>
      <Section label="Area">
        <AreaOptions area={draft.area} onSelect={(change) => setDraft((current) => ({ ...current, ...change }))} />
      </Section>
      <Section label="Price" wide>
        <PriceRange value={draft.price} onChange={(price) => setDraft({ ...draft, price })} />
      </Section>
      <Section label="Type">
        <TypeOptions category={draft.category} onSelect={(category) => setDraft({ ...draft, category })} />
      </Section>
      <Section label="Sort by">
        <SortOptions sort={draft.sort} onSelect={(change) => setDraft((current) => ({ ...current, ...change }))} />
      </Section>
    </Sheet>
  );
}

/** The draft's clearing action, by the footer: the Figma's Clear in the pair, or the header's Reset. */
const CLEAR = {
  pair: { label: "Clear", accessibilityLabel: "Clear all filters", said: "Filters cleared" },
  single: { label: "Reset", accessibilityLabel: "Reset filters", said: "Filters reset" },
} as const satisfies Record<FanLook["sheetFooter"], { label: string; accessibilityLabel: string; said: string }>;

/** A section's label over its chips; the label is a heading, so a screen reader can move between sections. */
function Section({ label, wide = false, children }: { label: string; /** 16 to its content rather than 8 (Price). */ wide?: boolean; children: ReactNode }) {
  return (
    <View style={[styles.section, wide && styles.wide]}>
      <AppText variant="fBodySStrong" accessibilityRole="header">
        {label}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1) },
  wide: { rowGap: space(2) },
});
