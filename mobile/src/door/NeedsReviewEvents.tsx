import { Pressable, StyleSheet, View } from "react-native";
import { formatDayTime, PLATFORM_TIME_ZONE } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { reviewBadge } from "./DoorEventList";
import type { ReviewEvent } from "./offline/store";
import { doorWhen, type DoorEvent } from "./picker";

/** A row's name and when: the event's own (from a list this phone loaded), or "Event" and when the first was let in. */
export function reviewEventLines(item: ReviewEvent, event: DoorEvent | undefined, now: Date): { title: string; when: string } {
  if (event) return { title: event.title || "Untitled event", when: doorWhen(event) };
  return { title: "Event", when: `Let in offline ${formatDayTime(new Date(item.firstAt).toISOString(), now, PLATFORM_TIME_ZONE)}` };
}

/**
 * The picker's Needs review section, below the open doors: every event of this account with offline let-ins
 * that still need review, open or closed, each opening its review list directly (so a closed event's are still
 * reachable).
 */
export function NeedsReviewEvents({
  items,
  events,
  onOpen,
}: {
  items: ReviewEvent[];
  /** Events this phone knows, by id, for their names. */
  events: Map<string, DoorEvent>;
  onOpen: (eventId: string) => void;
}) {
  const palette = usePalette();
  if (items.length === 0) return null;
  const now = new Date();
  return (
    <View style={styles.section}>
      <AppText variant="heading" accessibilityRole="header">
        Needs review
      </AppText>
      {items.map((item) => {
        const { title, when } = reviewEventLines(item, events.get(item.eventId), now);
        const badge = reviewBadge(item.count) ?? "";
        return (
          <Pressable
            key={item.eventId}
            accessibilityRole="link"
            accessibilityLabel={`${title}. ${when}. Offline let-ins: ${badge}`}
            accessibilityHint="Opens its offline let-ins to review"
            onPress={() => onOpen(item.eventId)}
            style={({ pressed }) => [styles.row, { borderColor: palette.surfaceBorder, backgroundColor: pressed ? palette.surface : palette.card }]}
          >
            <AppText variant="subheading">{title}</AppText>
            <AppText variant="bodyS" tone="muted">
              {when}
            </AppText>
            <View style={[styles.tag, { borderColor: palette.danger }]}>
              <AppText variant="label" tone="danger">
                {badge}
              </AppText>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1.5), marginTop: space(2) },
  row: { minHeight: TARGET_MIN, borderWidth: strokeControl, borderRadius: radius.card, padding: space(2), rowGap: space(0.5) },
  tag: { alignSelf: "flex-start", borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space(1), marginTop: space(0.5) },
});
