import { StyleSheet, View } from "react-native";
import { DEFAULT_REFUND_POLICY, eventZone, hasEnded, REFUND_ACL_STATEMENT, refundTermsLine, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { useLargeText } from "./large-text";

export interface GoodToKnowRow {
  label: string;
  value: string;
}

/**
 * Refunds matter only where someone can pay on Sheltüh, as on the web: a paid tier, not ended. An external event's
 * own site has its terms; nothing is refunded on a free-only event. The line is the web's refundTermsLine (the date
 * refunds close, or that they have).
 */
export function refundLine(event: SheltuhEvent, now: Date): string | null {
  if (event.ticketingMode === "external" || hasEnded(event, now)) return null;
  if (!event.ticketTypes.some((ticket) => ticket.priceCents > 0)) return null;
  return refundTermsLine(event.refundPolicy ?? DEFAULT_REFUND_POLICY, event.refundDays, event.startsAt, { timeZone: eventZone(event.timeZone), now });
}

/** The section's rows: the host's "Before you go" rows as they wrote them, then Refunds. Only rows with data. */
export function goodToKnowRows(event: SheltuhEvent, now: Date): GoodToKnowRow[] {
  const rows = (event.beforeYouGo ?? []).filter((row) => row.label.trim() && row.value.trim());
  const refunds = refundLine(event, now);
  return refunds ? [...rows, { label: "Refunds", value: refunds }] : rows;
}

/**
 * Good to know (docs/design/app-fan-b1.md §6.3 item 8): label and value rows with dividers, the label in a 96-wide
 * column (above the value at large text), then, with a refund row, the Australian Consumer Law line that always
 * applies. Nothing at all when there are no rows.
 */
export function GoodToKnow({ event, now }: { event: SheltuhEvent; now: Date }) {
  const palette = usePalette();
  const large = useLargeText();
  const rows = goodToKnowRows(event, now);
  if (rows.length === 0) return null;
  const refunds = refundLine(event, now) !== null;
  return (
    <View style={styles.section}>
      <AppText variant="heading" accessibilityRole="header">
        Good to know
      </AppText>
      <View>
        {rows.map((row, index) => (
          <View
            key={`${index}-${row.label}`}
            accessible
            accessibilityLabel={`${row.label}: ${row.value}`}
            style={[styles.row, large && styles.stacked, { borderBottomColor: palette.surfaceBorder }]}
          >
            <AppText variant="metaS" tone="muted" style={large ? undefined : styles.label}>
              {row.label}
            </AppText>
            <AppText style={large ? undefined : styles.value}>{row.value}</AppText>
          </View>
        ))}
      </View>
      {refunds ? (
        <AppText variant="bodyS" tone="muted">
          {REFUND_ACL_STATEMENT}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1.5) },
  row: { flexDirection: "row", columnGap: space(2), paddingVertical: space(2), borderBottomWidth: 1 },
  stacked: { flexDirection: "column", rowGap: space(0.5) },
  label: { width: 96, paddingTop: 4 },
  value: { flex: 1 },
});
