import { useState, type ReactNode, type RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Sheet } from "~/ui/Sheet";
import { NO_FILTERS, type EventFilters } from "./filters";
import { PriceOptions, SceneOptions, WhenOptions } from "./FilterOptions";

interface Props {
  visible: boolean;
  /** What's applied now: the sheet starts from it each time it opens. */
  filters: EventFilters;
  now: Date;
  onApply: (filters: EventFilters) => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HostInstance | null>;
}

/**
 * Search's Filters sheet (G2, docs/design/app-fan-b1.md §6.5): When (with the 14-day strip), Price and Scenes, as a
 * draft. Reset clears the draft; Show events applies it and closes; closing any other way (the scrim, Android's
 * back, VoiceOver's escape) drops it. No counts on the button (API gap 5).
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
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      action={{ label: "Reset", accessibilityLabel: "Reset filters", onPress: () => setDraft(NO_FILTERS) }}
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
