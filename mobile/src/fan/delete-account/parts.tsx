import type { ReactNode, Ref } from "react";
import { StyleSheet, View, type TextInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { useQueuedAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { upcomingLines, upcomingNote } from "./words";

/**
 * The delete screen's building blocks (docs/design/account-deletion.md §5.6): a section, a list with square markers,
 * the upcoming-tickets block and the error line.
 */

/** A section: its `heading` (header role) and, 8 below, what's in it (8 apart). */
export function Section({ title, titleRef, children }: { title: string; titleRef?: Ref<TextInstance>; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText ref={titleRef} variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {children}
    </View>
  );
}

/** A list (said as one): each item a 6×6 square (hidden from screen readers), 12 gap, its words. */
export function BulletList({ items }: { items: readonly string[] }) {
  const palette = usePalette();
  return (
    <View accessibilityRole="list" style={styles.list}>
      {items.map((item) => (
        <View key={item} style={styles.item}>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.square, { backgroundColor: palette.foreground }]}
          />
          <AppText style={styles.itemText}>{item}</AppText>
        </View>
      ))}
    </View>
  );
}

/** A block with the 2pt `foreground` rule at its left, 16 in, rows 8 apart (the web's Notice). */
export function RuledBlock({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return <View style={[styles.ruled, { borderLeftColor: palette.foreground }]}>{children}</View>;
}

/** The tickets for upcoming events, which keep working: shown only when there are any. Read in order, not an alert. */
export function UpcomingTickets({ upcoming, email }: { upcoming: { bought: number; received: number }; email: string }) {
  const lines = upcomingLines(upcoming);
  if (lines.length === 0) return null;
  return (
    <RuledBlock>
      <AppText variant="itemTitle">You have tickets for upcoming events</AppText>
      {lines.map((line) => (
        <AppText key={line} variant="metaM">
          {line}
        </AppText>
      ))}
      <AppText>{upcomingNote(email)}</AppText>
    </RuledBlock>
  );
}

/**
 * An error line: the 20pt alert icon, 8 gap, `bodyS` `danger`, role alert, said when it shows (and when it changes),
 * queued (announceQueued): these land as Apple's or Google's sheet, or the delete Alert, closes, while VoiceOver is
 * saying where its focus went back to. Nothing when `message` is empty. `announce` false: said another way (a focus
 * move, then an announcement).
 */
export function ErrorLine({ message, announce = true, testID }: { message: string | null; announce?: boolean; testID?: string }) {
  const palette = usePalette();
  useQueuedAnnouncement(announce ? message : null);
  if (!message) return null;
  return (
    <View testID={testID} accessibilityRole="alert" accessible style={styles.errorRow}>
      <View style={styles.errorIcon}>
        <Icon name="alert" size={20} color={palette.danger} />
      </View>
      <AppText variant="bodyS" tone="danger" style={styles.errorText}>
        {message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1) },
  list: { rowGap: space(1) },
  item: { flexDirection: "row", columnGap: space(1.5) },
  // Centred on the first 24pt line.
  square: { width: 6, height: 6, marginTop: 9 },
  itemText: { flex: 1 },
  ruled: { borderLeftWidth: 2, paddingLeft: space(2), rowGap: space(1) },
  errorRow: { flexDirection: "row", columnGap: space(1), alignItems: "flex-start" },
  errorIcon: { flexShrink: 0 },
  errorText: { flex: 1 },
});
