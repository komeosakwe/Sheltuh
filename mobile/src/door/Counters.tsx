import { useEffect, useRef } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { checkedInPercent, DOOR_TIMING, eventZone, formatEventTime, type CheckInSummary } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";

const count = (n: number) => n.toLocaleString("en-AU");

/**
 * The live count (the web's CheckInCounters, docs/design/check-in.md §5.A2): checked in of sold, to come, capacity
 * and a bar. VoiceOver hears a changed count once it settles (1.5 s), never on load. The counts are Sheltüh's:
 * let-ins on this phone that haven't synced aren't in them, so they're named underneath.
 */
export function Counters({
  summary,
  updatedAt,
  refreshFailed,
  unsynced,
}: {
  summary: CheckInSummary;
  updatedAt: string | null;
  refreshFailed: boolean;
  /** This phone's offline let-ins for the event that haven't synced. */
  unsynced: number;
}) {
  const palette = usePalette();
  const { checkedIn, ticketsSold, capacity } = summary;
  const toCome = Math.max(0, ticketsSold - checkedIn);
  const previous = useRef<number | undefined>(undefined);

  useEffect(() => {
    const before = previous.current;
    previous.current = checkedIn;
    if (before === undefined || before === checkedIn) return;
    const timer = setTimeout(
      () => AccessibilityInfo.announceForAccessibility(`${count(checkedIn)} of ${count(ticketsSold)} checked in.`),
      DOOR_TIMING.countAnnounceDebounceMs,
    );
    return () => clearTimeout(timer);
  }, [checkedIn, ticketsSold]);

  return (
    <View style={styles.box}>
      <View
        accessible
        accessibilityLabel={`${count(checkedIn)} of ${count(ticketsSold)} checked in. ${count(toCome)} to come. Capacity ${count(capacity)}.`}
        style={styles.row}
      >
        <AppText variant="numeral">{count(checkedIn)}</AppText>
        <View style={styles.labels}>
          <AppText variant="bodyS">{`of ${count(ticketsSold)} checked in`}</AppText>
          <AppText variant="bodyS" tone="muted">
            {ticketsSold > 0 ? `${count(toCome)} to come · capacity ${count(capacity)}` : `Capacity ${count(capacity)}`}
          </AppText>
        </View>
      </View>
      <View style={[styles.track, { backgroundColor: palette.surfaceBorder }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.fill, { width: `${checkedInPercent(checkedIn, ticketsSold)}%`, backgroundColor: palette.foreground }]} />
      </View>
      {ticketsSold === 0 ? (
        <AppText variant="bodyS" tone="muted">
          No tickets have been sold for this event yet.
        </AppText>
      ) : null}
      {unsynced > 0 ? (
        <AppText variant="bodyS">
          {unsynced === 1
            ? "Plus 1 let in offline on this phone: not counted until it syncs."
            : `Plus ${count(unsynced)} let in offline on this phone: not counted until they sync.`}
        </AppText>
      ) : null}
      {refreshFailed && updatedAt ? (
        <AppText variant="bodyS" tone="muted">
          {`Counts last updated ${formatEventTime(updatedAt, eventZone(summary.event.timeZone))}. Retrying…`}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { rowGap: space(1) },
  row: { flexDirection: "row", alignItems: "flex-end", flexWrap: "wrap", columnGap: space(1.5) },
  labels: { flexShrink: 1, paddingBottom: space(0.5) },
  track: { height: 4, width: "100%" },
  fill: { height: 4 },
});
