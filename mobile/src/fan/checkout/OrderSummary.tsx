import { StyleSheet, View } from "react-native";
import { formatAud, formatAudExact, REFUND_ACL_STATEMENT } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { useLargeText } from "../large-text";
import { REFUND_POLICY_LABEL, YOUR_ORDER } from "./checkout-copy";
import type { SummaryFigures, SummaryLine } from "./checkout-draft";
import { feeInclusionLine } from "./selection";

/** "2 × A$24.88" ("Free" for free, " · Admits 4" for a group). */
export function lineMaths(line: SummaryLine): string {
  const unit = line.unitTotalCents === 0 ? "Free" : formatAud(line.unitTotalCents);
  return `${line.quantity} × ${unit}${line.admits ? ` · Admits ${line.admits}` : ""}`;
}

/**
 * "Your order" (docs/design/app-fan-b4.md §5.7): a row per line ("Early", "2 × A$24.88", the line's total), the
 * total under a white rule, and the booking fee stated once, as an inclusion. The figures are whatever the screen
 * passes: the draft's before the order exists, the server's once it has answered. Then the refund policy.
 */
export function OrderSummary({ figures, refundLine }: { figures: SummaryFigures; refundLine: string | null }) {
  const palette = usePalette();
  const large = useLargeText();
  const total = formatAudExact(figures.totalCents);
  return (
    <View testID="order-summary">
      <AppText variant="heading" accessibilityRole="header">
        {YOUR_ORDER}
      </AppText>
      <View style={styles.lines}>
        {figures.lines.map((line, index) => (
          <View
            key={line.key}
            accessible
            accessibilityLabel={`${line.name}, ${lineMaths(line)}${line.seats ? `, ${line.seats.join(", ")}` : ""}, ${line.lineTotalCents === 0 ? "Free" : formatAud(line.lineTotalCents)}`}
            style={[styles.line, large && styles.stacked, index > 0 && { borderTopWidth: 1, borderTopColor: palette.surfaceBorder }]}
          >
            <View style={styles.lineText}>
              <AppText variant="itemTitle">{line.name}</AppText>
              <AppText variant="metaM" tone="muted">
                {lineMaths(line)}
              </AppText>
              {line.seats?.map((seat) => (
                <AppText key={seat} variant="metaM" tone="muted">
                  {seat}
                </AppText>
              ))}
            </View>
            <AppText variant="metaM" style={styles.amount}>
              {line.lineTotalCents === 0 ? "Free" : formatAud(line.lineTotalCents)}
            </AppText>
          </View>
        ))}
      </View>
      <View style={[styles.rule, { backgroundColor: palette.foreground }]} />
      <View accessible accessibilityLabel={`Total ${total}. ${feeInclusionLine(figures)}`}>
        <View style={[styles.totalRow, large && styles.stacked]}>
          <AppText variant="heading">Total</AppText>
          <AppText variant="heading" style={[styles.amount, styles.tabular]} testID="order-total">
            {total}
          </AppText>
        </View>
        <AppText variant="metaS" tone="muted" style={styles.feeLine}>
          {feeInclusionLine(figures)}
        </AppText>
      </View>
      {refundLine ? (
        <View style={styles.refund}>
          <AppText variant="label" tone="muted">
            {REFUND_POLICY_LABEL}
          </AppText>
          <AppText variant="body">{refundLine}</AppText>
          <AppText variant="bodyS" tone="muted">
            {REFUND_ACL_STATEMENT}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { marginTop: space(1.5) },
  line: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(1.5) },
  stacked: { flexDirection: "column", alignItems: "flex-start", rowGap: space(0.5) },
  lineText: { flex: 1, rowGap: 2 },
  amount: { flexShrink: 0 },
  tabular: { fontVariant: ["tabular-nums"] },
  rule: { height: 1, marginTop: space(1.5), marginBottom: space(1.5) },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", columnGap: space(1.5) },
  feeLine: { marginTop: space(0.5) },
  refund: { marginTop: space(3), rowGap: space(0.5) },
});
