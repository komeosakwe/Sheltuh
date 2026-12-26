import type { Ref } from "react";
import { Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatAud, formatAudExact, formatSeatLine, opensWhenText, speakSeatLine, type FlatSeat, type OrderSummary, type Quantities, type TicketType } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { QuantityStepper } from "../checkout/QuantityStepper";
import { TICKETS_IN_BASKETS, ticketsHeld } from "../tickets-held";
import { kindWords, tierPrice } from "./model";
import { plural } from "./selection";

/** "Continue · A$130.60", "Continue · Free", or plain "Continue" (nothing chosen, or it opens the web). */
export function continueLabel(count: number, totals: OrderSummary, opensWeb: boolean): string {
  if (count === 0 || opensWeb) return "Continue";
  return totals.totalCents === 0 ? "Continue · Free" : `Continue · ${formatAudExact(totals.totalCents)}`;
}

interface BarProps {
  count: number;
  totals: OrderSummary;
  /** The cheapest seated tier ("From A$32.78") for the empty bar. */
  from: string | null;
  /** Why nothing can be chosen ("Every seat is taken."): shown in full under the bar, in place of the blocked line. */
  emptyLine?: string | null;
  onDetails: () => void;
  detailsRef?: Ref<PressableInstance>;
  continueLabel: string;
  continueHint: string;
  /** Why Continue can't go now (offline, nothing chosen), said and shown; null when it can. */
  blocked: string | null;
  busy: boolean;
  onContinue: () => void;
  /** Under the button: the hold copy, or the "choose again on the web" note. */
  note: string;
}

/**
 * The seat bar (docs/design/seating.md §5.10, the phone's): the chosen seats' count and total, which opens the details,
 * and Continue, the screen's one orange action. The total is all-inclusive (lib/fees.ts); the server prices the order
 * again at checkout.
 */
export function SeatBar({ count, totals, from, emptyLine, onDetails, detailsRef, continueLabel: label, continueHint, blocked, busy, onContinue, note }: BarProps) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const totalLine = totals.totalCents === 0 ? "Free" : formatAud(totals.totalCents);
  return (
    <View style={[styles.bar, { backgroundColor: palette.background, borderTopColor: palette.surfaceBorder, paddingBottom: insets.bottom + space(1.5) }]}>
      <View style={styles.barRow}>
        <Pressable
          ref={detailsRef}
          accessibilityRole="button"
          accessibilityLabel={
            count === 0
              ? `No seats chosen.${emptyLine ? ` ${emptyLine}` : from ? ` From ${from}.` : ""} Details`
              : `${plural(count, "seat", "seats")}, total ${totalLine}${totals.totalCents > 0 ? " incl. booking fees" : ""}. Details`
          }
          onPress={onDetails}
          style={({ pressed }) => [styles.details, pressed && styles.pressed]}
        >
          <View style={styles.detailsHead}>
            <AppText variant="fLabel" tone="muted">
              {count === 0 ? "No seats chosen" : `${plural(count, "seat", "seats")} · Details`}
            </AppText>
            <Icon name="chevronDown" size={16} color={palette.muted} />
          </View>
          {count === 0 ? (
            emptyLine ? null : (
              <AppText variant="bodyS" tone="muted" numberOfLines={1}>
                {from ? `From ${from} incl. fees` : ""}
              </AppText>
            )
          ) : (
            <AppText variant="subheading" style={styles.tabular}>
              {totalLine}
              {totals.totalCents > 0 ? (
                <AppText variant="metaS" tone="muted">
                  {" "}incl. fees
                </AppText>
              ) : null}
            </AppText>
          )}
        </Pressable>
        <View style={styles.action}>
          <Button
            variant="signal"
            label={label}
            hint={blocked ?? continueHint}
            disabled={blocked !== null}
            busy={busy}
            busyLabel="Continuing…"
            onPress={onContinue}
          />
        </View>
      </View>
      {count === 0 && emptyLine ? (
        // Full width and never cut short: why nothing can be chosen beats "Choose a seat first". Already said by
        // the details button's label, so hidden from screen readers here.
        <AppText variant="bodyS" tone="muted" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {emptyLine}
        </AppText>
      ) : blocked ? (
        <AppText variant="metaS" tone="muted" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {blocked}
        </AppText>
      ) : (
        <AppText variant="metaS" tone="muted">
          {note}
        </AppText>
      )}
    </View>
  );
}

interface DetailsProps {
  seats: FlatSeat[];
  tierById: ReadonlyMap<string, TicketType>;
  totals: OrderSummary;
  emptyText: string;
  onRemove: (seat: FlatSeat) => void;
  gaTiers: TicketType[];
  gaQuantities: Quantities;
  gaCap: (ticket: TicketType) => { cap: number; reason: string };
  onStepGa: (ticket: TicketType, delta: 1 | -1) => void;
  note: string;
}

/** The details sheet's body (§5.10): each chosen seat with its price and a remove button, any general admission, the totals. */
export function SeatDetails({ seats, tierById, totals, emptyText, onRemove, gaTiers, gaQuantities, gaCap, onStepGa, note }: DetailsProps) {
  const palette = usePalette();
  const divider = { borderTopColor: palette.surfaceBorder };
  return (
    <View style={styles.sheetBody}>
      {seats.length === 0 ? (
        <AppText variant="body" tone="muted">
          {emptyText}
        </AppText>
      ) : (
        seats.map((seat, i) => {
          const tier = tierById.get(seat.ticketTypeId);
          const kind = kindWords(seat);
          return (
            <View key={seat.id} style={[styles.line, i > 0 && styles.lineDivided, i > 0 && divider]}>
              <View style={styles.grow} accessible accessibilityLabel={`${speakSeatLine(seat)}, ${tier?.name ?? ""}, ${tierPrice(tier)}`}>
                <AppText variant="itemTitle">{formatSeatLine(seat)}</AppText>
                <AppText variant="metaS" tone="muted">
                  {[tier?.name, kind].filter(Boolean).join(" · ")}
                </AppText>
              </View>
              <AppText variant="itemTitle" style={styles.tabular} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {tierPrice(tier)}
              </AppText>
              <IconButton icon="close" label={`Remove ${speakSeatLine(seat)}`} onPress={() => onRemove(seat)} />
            </View>
          );
        })
      )}
      {gaTiers.length > 0 ? (
        <View style={styles.ga}>
          <AppText variant="fLabel" tone="muted" accessibilityRole="header">
            General admission
          </AppText>
          {gaTiers.map((ticket) => {
            const count = gaQuantities[ticket.id] ?? 0;
            const { cap, reason } = gaCap(ticket);
            return (
              <View key={ticket.id} style={[styles.line, styles.lineDivided, divider]}>
                <View style={styles.grow}>
                  <AppText variant="itemTitle">{ticket.name}</AppText>
                  <AppText variant="metaS" tone="muted">
                    {ticket.soldOut ? "Sold out" : opensWhenText(ticket) ?? (ticketsHeld(ticket) ? TICKETS_IN_BASKETS : `${tierPrice(ticket)} · standing, no seat`)}
                  </AppText>
                </View>
                <QuantityStepper
                  name={ticket.name}
                  count={count}
                  countWords={String(count)}
                  atMin={count === 0}
                  atMax={count >= cap}
                  limitHint={reason}
                  onStep={(delta) => onStepGa(ticket, delta)}
                />
              </View>
            );
          })}
        </View>
      ) : null}
      <View style={[styles.totals, { borderTopColor: palette.foreground }]}>
        <View style={styles.totalRow}>
          <AppText variant="bodyS" tone="muted">
            Ticket face value
          </AppText>
          <AppText variant="metaM">{formatAudExact(totals.subtotalCents)}</AppText>
        </View>
        <View style={styles.totalRow}>
          <AppText variant="bodyS" tone="muted">
            Booking fees
          </AppText>
          <AppText variant="metaM">{formatAudExact(totals.buyerFeeCents)}</AppText>
        </View>
        <View style={[styles.totalRow, styles.grandTotal]} accessible accessibilityLabel={`Total ${totals.totalCents === 0 ? "Free" : formatAudExact(totals.totalCents)}`}>
          <AppText variant="subheading">Total</AppText>
          <AppText variant="heading" style={styles.tabular}>
            {totals.totalCents === 0 ? "Free" : formatAudExact(totals.totalCents)}
          </AppText>
        </View>
      </View>
      <AppText variant="metaS" tone="muted">
        {note}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: 1, paddingHorizontal: space(2), paddingTop: space(1.5), rowGap: space(1) },
  barRow: { flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  details: { flex: 1, minHeight: TARGET_MIN, justifyContent: "center" },
  detailsHead: { flexDirection: "row", alignItems: "center", columnGap: space(0.5) },
  pressed: { opacity: 0.7 },
  action: { flexShrink: 0, maxWidth: "60%" },
  tabular: { fontVariant: ["tabular-nums"] },
  sheetBody: { rowGap: space(1.5) },
  line: { flexDirection: "row", alignItems: "center", columnGap: space(1.5), paddingVertical: space(1) },
  lineDivided: { borderTopWidth: 1 },
  grow: { flex: 1 },
  ga: { rowGap: space(0.5), marginTop: space(1) },
  totals: { borderTopWidth: strokeControl, paddingTop: space(1.5), rowGap: space(0.5) },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  grandTotal: { marginTop: space(0.5), borderRadius: radius.control },
});
