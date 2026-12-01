import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { checkedInPercent, DOOR_TIMING, eventZone, formatEventTime, type CheckInSummary } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { announceQueued } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { TextLink } from "~/ui/TextLink";

/** A changed count isn't said this soon after a result (the result's own announcement comes first). */
export const COUNT_QUIET_AFTER_RESULT_MS = 4000;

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
  lastResultAt = -Infinity,
}: {
  /** When the latest result appeared (epoch ms): the count isn't said within 4 s of it. */
  lastResultAt?: number;
  summary: CheckInSummary;
  updatedAt: string | null;
  refreshFailed: boolean;
  /** This phone's offline let-ins for the event that haven't synced. */
  unsynced: number;
}) {
  const palette = usePalette();
  const { checkedIn, ticketsSold, capacity } = summary;
  const toCome = Math.max(0, ticketsSold - checkedIn);
  // The count VoiceOver last heard (the first one shown counts as heard: nothing is said on load). A count still
  // waiting to be said is rescheduled when anything else changes, rather than lost with its timer.
  const heard = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (heard.current === undefined) heard.current = checkedIn;
    if (heard.current === checkedIn) return;
    const timer = setTimeout(() => {
      // Within 4 s of a result its own announcement covers it: this count stays unsaid (and isn't retried).
      heard.current = checkedIn;
      if (Date.now() - lastResultAt < COUNT_QUIET_AFTER_RESULT_MS) return;
      announceQueued(`${count(checkedIn)} of ${count(ticketsSold)} checked in.`);
    }, DOOR_TIMING.countAnnounceDebounceMs);
    return () => clearTimeout(timer);
  }, [checkedIn, ticketsSold, lastResultAt]);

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

/**
 * No counts yet: Sheltüh couldn't be reached when the door opened. The door still works (typing, the camera, the
 * Offline door); the counts come when it answers (back online, or Try again).
 */
export function CountsUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.box}>
      <View accessible accessibilityLabel="Counts unavailable: Sheltüh can’t be reached." style={styles.row}>
        <AppText variant="numeral" tone="muted">
          —
        </AppText>
        <View style={styles.labels}>
          <AppText variant="bodyS">Counts unavailable: Sheltüh can’t be reached</AppText>
        </View>
      </View>
      <TextLink label="Try again" role="button" onPress={onRetry} />
    </View>
  );
}
