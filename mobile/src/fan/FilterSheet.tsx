import { useState, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, StyleSheet, View, type HostInstance } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Sheet } from "~/ui/Sheet";
import { filtersKey, NO_FILTERS, type EventFilters } from "./filters";
import { PriceOptions, SceneOptions, WhenOptions } from "./FilterOptions";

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
 * Search's Filters sheet (G2, docs/design/app-fan-b1.md §6.5): When (with the 14-day strip), Price and Scenes, as a
 * draft. Reset clears the draft (and says so); Show events applies it and closes; closing any other way (the scrim,
 * Android's back, VoiceOver's escape) applies it too, as Scene's sheets apply each pick at once. No counts on the
 * button (API gap 5).
 */
export function FilterSheet({ visible, filters, now, onApply, onClose, returnFocusTo }: Props) {
  const [draft, setDraft] = useState(filters);
  // Each opening starts from what's applied, not from a draft that was dropped.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setDraft(filters);
  }
  return (
    <Sheet
      visible={visible}
      title="Filters"
      onClose={() => (filtersKey(draft) === filtersKey(filters) ? onClose() : onApply(draft))}
      returnFocusTo={returnFocusTo}
      action={{
        label: "Reset",
        accessibilityLabel: "Reset filters",
        onPress: () => {
          setDraft(NO_FILTERS);
          AccessibilityInfo.announceForAccessibility("Filters reset");
        },
      }}
      footer={<Button hug variant="solid" label="Show events" onPress={() => onApply(draft)} />}
    >
      <Section label="When">
        <WhenOptions when={draft.when} now={now} onSelect={(when) => setDraft({ ...draft, when })} />
      </Section>
      <Section label="Price">
        <PriceOptions price={draft.price} onSelect={(price) => setDraft({ ...draft, price })} />
      </Section>
      <Section label="Scenes">
        <SceneOptions name="Scenes" category={draft.category} onSelect={(category) => setDraft({ ...draft, category })} />
      </Section>
    </Sheet>
  );
}

/** A section's label over its chips; the label is a heading, so a screen reader can move between sections. */
function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="label" tone="muted" accessibilityRole="header">
        {label}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1) },
});
