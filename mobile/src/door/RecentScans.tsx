import type { RefObject } from "react";
import { StyleSheet, Text, View, type TextInstance } from "react-native";
import { eventZone, formatEventTime, formatMessageTime, formatSeatLine, recentRow, speakSeatLine, type CheckInLogEntry } from "~/shared";
import { usePalette } from "~/theme/palette";
import { doorTones, space, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { DoorIcon } from "./DoorIcon";

/** What Undo's button says to VoiceOver: "Undo check-in, General admission, code ends 2HXD, 8:42 pm". */
export function undoLabel(entry: CheckInLogEntry, timeZone: string): string {
  return [
    "Undo check-in",
    entry.ticketTypeName,
    entry.codeLast4 ? `code ends ${entry.codeLast4}` : null,
    entry.seat ? speakSeatLine(entry.seat) : null,
    formatEventTime(entry.at, timeZone),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The newest 20 log entries (the web's RecentScans, docs/design/check-in.md §5.A9), with Undo on admissions that
 * can still be undone. Every server result lands here, which is what lets result panels go by themselves.
 */
export function RecentScans({
  entries,
  refreshing,
  refreshFailed,
  onRefresh,
  onUndo,
  timeZone,
  headerRef,
}: {
  /** The heading, for VoiceOver focus after an undo. */
  headerRef?: RefObject<TextInstance | null>;
  entries: CheckInLogEntry[];
  refreshing: boolean;
  refreshFailed: boolean;
  onRefresh: () => void;
  onUndo: (entry: CheckInLogEntry) => void;
  timeZone?: string;
}) {
  const palette = usePalette();
  const zone = eventZone(timeZone);
  const iconColour = { check: doorTones.admit, cross: palette.danger, undo: palette.foreground } as const;
  return (
    <View style={[styles.section, { borderTopColor: palette.foreground }]}>
      <View style={styles.head}>
        {/* Plain Text (it takes a ref), in the heading style. */}
        <Text ref={headerRef} accessibilityRole="header" style={[type.heading, styles.title, { color: palette.foreground }]}>
          Recent scans
        </Text>
        <Button label="Refresh" busyLabel="Refreshing…" busy={refreshing} variant="outline" onPress={onRefresh} />
      </View>
      {refreshFailed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          Couldn’t refresh the list. It updates again when you’re back online.
        </AppText>
      ) : null}
      {entries.length === 0 ? (
        <AppText variant="bodyS" tone="muted">
          No scans yet. Scanned tickets show here.
        </AppText>
      ) : (
        <View accessibilityRole="list">
          {entries.slice(0, 20).map((entry) => {
            const row = recentRow(entry);
            const detail = [row.detail, entry.seat ? formatSeatLine(entry.seat) : null].filter(Boolean).join(" · ");
            const time = formatMessageTime(entry.at, new Date(), zone);
            return (
              <View key={entry.checkInId} style={[styles.row, { borderBottomColor: palette.surfaceBorder }]}>
                <DoorIcon name={row.icon} size={20} color={iconColour[row.icon]} />
                <View style={styles.text}>
                  <View accessible accessibilityLabel={[row.label, detail, time].filter(Boolean).join(". ")}>
                    <View style={styles.labelRow}>
                      <AppText variant="label" style={styles.flexText}>
                        {row.label}
                      </AppText>
                      <AppText variant="bodyS" tone="muted">
                        {time}
                      </AppText>
                    </View>
                    {detail ? (
                      <AppText variant="bodyS" tone="muted">
                        {detail}
                      </AppText>
                    ) : null}
                  </View>
                  {entry.undoable ? (
                    <View style={styles.undo}>
                      <Button label="Undo" variant="outline" accessibilityLabel={undoLabel(entry, zone)} onPress={() => onUndo(entry)} />
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { borderTopWidth: 1, paddingTop: space(2), rowGap: space(1) },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", columnGap: space(1.5), flexWrap: "wrap" },
  title: { flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(1.5), borderBottomWidth: 1 },
  text: { flex: 1, rowGap: space(0.5) },
  labelRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", columnGap: space(1.5) },
  flexText: { flexShrink: 1 },
  undo: { alignSelf: "flex-start", marginTop: space(0.5) },
});
