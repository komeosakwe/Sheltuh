import { StyleSheet, View } from "react-native";
import { cardState, categoryLabel, type SheltuhEvent } from "~/shared";
import { radius, space, tag, type TagTone } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";

/** Each category's tag tone (the web's `[data-tag]`); anything else is neutral. */
const TONES: Record<string, TagTone> = {
  "live-music": "liveMusic",
  art: "art",
  workshop: "workshop",
  "pop-up": "popUp",
  theatre: "theatre",
  fashion: "fashion",
};

/**
 * A tag (docs/design/app-fan-b1.md §5.4): non-interactive, radius 8, its category's dark pair. Read as part of the
 * card's or row's own label, so hidden on its own.
 */
export function CategoryTag({ label, tone }: { label: string; tone: TagTone }) {
  const colours = tag[tone];
  return (
    <View style={[styles.tag, { backgroundColor: colours.tint }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <AppText variant="tag" maxFontSizeMultiplier={2} style={{ color: colours.ink }}>
        {label}
      </AppText>
    </View>
  );
}

/** The state tags a card or row shows after its category ("Sold out", "Ended", "Reserved seating"). */
export function stateTags(event: SheltuhEvent, now: Date): string[] {
  const state = cardState(event, now);
  if (state === "ended") return ["Ended"];
  if (state === "sold-out") return ["Sold out"];
  if (state === "seated") return ["Reserved seating"];
  return [];
}

/** The category tag, the state tags, then on the event page (`age`) the short age tag ("18+"), in a wrapping row. */
export function EventTags({ event, now, age }: { event: SheltuhEvent; now: Date; age?: string | null }) {
  return (
    <View style={styles.row}>
      <CategoryTag label={categoryLabel(event)} tone={TONES[event.category] ?? "neutral"} />
      {/* An ended event's photo and bar say it's over (G1). */}
      {stateTags(event, now).filter((label) => label !== "Ended").map((label) => (
        <CategoryTag key={label} label={label} tone="neutral" />
      ))}
      {age ? <CategoryTag label={age} tone="neutral" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { minHeight: 24, paddingHorizontal: space(1), paddingVertical: space(0.5), borderRadius: radius.control, justifyContent: "center" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
});
