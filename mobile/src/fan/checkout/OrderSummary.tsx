import { StyleSheet, View } from "react-native";
import { formatAudExact } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { useLargeText } from "../large-text";
import { FEE_ROW_LABEL, TOTAL, YOUR_ORDER } from "./checkout-copy";
import type { SummaryFigures, SummaryLine } from "./checkout-draft";

/** One row of "Your order": "2 × Second release" and its amount before the booking fee. */
export interface OrderRow {
  key: string;
  label: string;
  amountCents: number;
  seats?: string[];
}

export interface OrderRows {
  rows: OrderRow[];
  /** The booking fee row's amount; null when there's none, or the lines' fees can't be told apart (each line then shows its all-in amount). */
  feeCents: number | null;
  /** The promo code's row: what it takes off, or null when only the code is known (the rows are then already less it). */
  promo: { code: string; discountCents: number | null } | null;
  totalCents: number;
}

/** "2 × Second release" (a group ticket's count is its groups). */
export function rowLabel(line: Pick<SummaryLine, "quantity" | "name">): string {
  return `${line.quantity} × ${line.name}`;
}

/** A line's booking fee when it's known: the draft's own figure (lib/fees.ts), none for a free or host-pays line. */
function lineFee(line: SummaryLine): number | null {
  if (line.feeCents !== undefined) return line.feeCents;
  if (line.buyerPaysFee === false || line.unitTotalCents === 0) return 0;
  return null;
}

/**
 * "Your order" as App v8 E4 draws it: each line before its booking fee, then the booking fee (the order's own figure)
 * on its own row, then the total. A line's fee is the draft's (lib/fees.ts); one line whose fee isn't known has the rest
 * of the order's fee. If they still don't add up to the order's fee, the lines show their all-in amounts and there's no
 * fee row (the total is the order's either way). Nothing here works a fee out of a price.
 */
export function orderRows(figures: SummaryFigures): OrderRows {
  const fees = figures.lines.map(lineFee);
  const unknown = fees.filter((fee) => fee === null).length;
  const sumKnown = fees.reduce<number>((total, fee) => total + (fee ?? 0), 0);
  if (unknown === 1 && figures.buyerFeeCents >= sumKnown) fees[fees.indexOf(null)] = figures.buyerFeeCents - sumKnown;
  const sum = fees.reduce<number>((total, fee) => total + (fee ?? 0), 0);
  const known = fees.every((fee) => fee !== null) && sum === figures.buyerFeeCents;
  // Each row before the code, and the code's row what it takes off, as long as every line's share is known.
  const discount = known ? figures.lines.reduce((total, line) => total + (line.discountCents ?? 0), 0) : 0;
  const promo = figures.promoCode ? { code: figures.promoCode, discountCents: discount > 0 ? discount : null } : null;
  const discountOf = (line: SummaryLine) => (promo?.discountCents ? (line.discountCents ?? 0) : 0);
  return {
    rows: figures.lines.map((line, index) => ({
      key: line.key,
      label: rowLabel(line),
      amountCents: known ? line.lineTotalCents - (fees[index] ?? 0) + discountOf(line) : line.lineTotalCents,
      ...(line.seats ? { seats: line.seats } : {}),
    })),
    feeCents: known && figures.buyerFeeCents > 0 ? figures.buyerFeeCents : null,
    promo,
    totalCents: figures.totalCents,
  };
}

/** "A$46.00", or "Free". */
function amount(cents: number): string {
  return cents === 0 ? "Free" : formatAudExact(cents);
}

/**
 * App v8 E4's "Your order": the heading (Mobile/H4), a row per line ("2 × Second release" muted, its amount), the
 * booking fee's row, a #333 rule, then Total and its amount (Body/M Strong). Each row is one element for a screen
 * reader. The figures are whatever the screen passes: the draft's before the order exists, the server's after.
 */
export function OrderSummary({ figures }: { figures: SummaryFigures }) {
  const palette = usePalette();
  const large = useLargeText();
  const shown = orderRows(figures);
  const total = formatAudExact(shown.totalCents);
  return (
    <View testID="order-summary">
      <AppText variant="fH4" accessibilityRole="header">
        {YOUR_ORDER}
      </AppText>
      <View style={styles.lines}>
        {shown.rows.map((row) => (
          <View key={row.key} accessible accessibilityLabel={[row.label, ...(row.seats ?? []), amount(row.amountCents)].join(", ")}>
            <View style={[styles.row, large && styles.stacked]}>
              <AppText variant="fBodyS" tone="muted" style={styles.label}>
                {row.label}
              </AppText>
              <AppText variant="fBodyS" style={styles.tabular}>
                {amount(row.amountCents)}
              </AppText>
            </View>
            {row.seats?.map((seat) => (
              <AppText key={seat} variant="fMono" tone="muted">
                {seat}
              </AppText>
            ))}
          </View>
        ))}
        {shown.promo ? (
          <View
            testID="order-promo"
            accessible
            accessibilityLabel={shown.promo.discountCents === null ? `Promo code ${shown.promo.code} applied` : `Promo code ${shown.promo.code}, ${formatAudExact(shown.promo.discountCents)} off`}
            style={[styles.row, large && styles.stacked]}
          >
            <AppText variant="fBodyS" tone="muted" style={styles.label}>
              Promo code {shown.promo.code}
            </AppText>
            <AppText variant="fBodyS" style={styles.tabular}>
              {shown.promo.discountCents === null ? "Applied" : `−${formatAudExact(shown.promo.discountCents)}`}
            </AppText>
          </View>
        ) : null}
        {shown.feeCents !== null ? (
          <View accessible accessibilityLabel={`${FEE_ROW_LABEL}, ${formatAudExact(shown.feeCents)}`} style={[styles.row, large && styles.stacked]}>
            <AppText variant="fBodyS" tone="muted" style={styles.label}>
              {FEE_ROW_LABEL}
            </AppText>
            <AppText variant="fBodyS" style={styles.tabular} testID="order-fee">
              {formatAudExact(shown.feeCents)}
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={[styles.rule, { backgroundColor: palette.surfaceBorder }]} />
      <View accessible accessibilityLabel={`${TOTAL} ${total}`} style={[styles.row, large && styles.stacked]}>
        <AppText variant="fBodyS" style={styles.label}>
          {TOTAL}
        </AppText>
        <AppText variant="fBodyMStrong" style={styles.tabular} testID="order-total">
          {total}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { marginTop: space(1), rowGap: space(1) },
  row: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5) },
  stacked: { flexDirection: "column", rowGap: 2 },
  label: { flex: 1 },
  tabular: { fontVariant: ["tabular-nums"], flexShrink: 0 },
  rule: { height: 1, marginTop: space(1), marginBottom: space(1) },
});
