import type { Ref } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View, type PressableInstance } from "react-native";
import type { Quantities, TicketType } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { CategoryTag } from "../CategoryTag";
import { useLargeText } from "../large-text";
import { SOLD_OUT, type PanelRow } from "../ticket-panel";
import { QuantityStepper } from "./QuantityStepper";
import { quantityWords, selectionLimit } from "./selection";

/** The most of the window the rows take before they scroll, so the page above always shows. */
const LIST_MAX_SHARE = 0.3;
/** A row's description, in lines (the event page has it in full). */
const DESCRIPTION_LINES = 2;
const DESCRIPTION_LINES_LARGE = 4;

interface Props {
  rows: PanelRow[];
  ticketTypes: TicketType[];
  quantities: Quantities;
  /** Null: the rows are read only (every type sold out). */
  onStep: ((ticket: TicketType, delta: 1 | -1) => void) | null;
  /** The first on-sale row's +, for "Choose a ticket first." */
  firstPlusRef?: Ref<PressableInstance>;
  /** Where each row's hairline is: above it (the event page's panel), or below it (App v8 E3, the Tickets sheet). */
  rules?: "above" | "below";
}

/**
 * The buy panel's ticket rows (docs/design/app-fan-b4.md §5.3 item 2), one per type in the event's order: the name,
 * the all-inclusive price and the notes as one element, then the stepper (or "Sold out"; nothing for a type waiting
 * on the one above, whose "Opens after …" says so). Types not on sale are muted. Stacked at large text.
 */
export function TicketRows({ rows, ticketTypes, quantities, onStep, firstPlusRef, rules = "above" }: Props) {
  const palette = usePalette();
  const large = useLargeText();
  const { height } = useWindowDimensions();
  const firstOnSale = rows.find((row) => row.availability === "on-sale");
  return (
    <ScrollView style={{ maxHeight: height * LIST_MAX_SHARE }}>
      {rows.map((row) => {
        const { ticket } = row;
        const tone = row.availability === "on-sale" ? "foreground" : "muted";
        const count = quantities[ticket.id] ?? 0;
        let control = null;
        if (row.availability === "sold-out") control = <CategoryTag label={SOLD_OUT} tone="neutral" />;
        else if (row.availability === "on-sale" && onStep) {
          const { cap, reason } = selectionLimit(ticket, ticketTypes, quantities);
          control = (
            <QuantityStepper
              name={ticket.name}
              count={count}
              countWords={quantityWords(ticket, count)}
              atMin={count <= 0}
              atMax={count >= cap}
              limitHint={reason}
              onStep={(delta) => onStep(ticket, delta)}
              plusRef={row === firstOnSale ? firstPlusRef : undefined}
            />
          );
        }
        return (
          <View key={ticket.id} testID={`ticket-row-${ticket.id}`} style={[styles.row, large && styles.stacked, rules === "below" ? { borderTopWidth: 0, borderBottomWidth: 1, borderBottomColor: palette.surfaceBorder } : { borderTopColor: palette.surfaceBorder }]}>
            <View accessible accessibilityLabel={row.label} style={[styles.text, !large && styles.textBeside]}>
              <AppText variant="fBodyMStrong" tone={tone}>
                {ticket.name}
              </AppText>
              {/* App v8 E3: "A$25.94 incl. fee" in mono (a paid type's price includes the booking fee). */}
              <AppText variant="fMono" tone="muted">
                {ticket.priceCents > 0 ? `${row.price} incl. fee` : row.price}
              </AppText>
              {row.group ? (
                <AppText variant="bodyS" tone={tone}>
                  {row.group}
                </AppText>
              ) : null}
              {row.description ? (
                <AppText variant="bodyS" tone="muted" numberOfLines={large ? DESCRIPTION_LINES_LARGE : DESCRIPTION_LINES}>
                  {row.description}
                </AppText>
              ) : null}
              {row.status ? <AppText variant="bodyS">{row.status}</AppText> : null}
            </View>
            {control}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", columnGap: space(1.5), paddingVertical: space(1.5), minHeight: 72, borderTopWidth: 1 },
  stacked: { flexDirection: "column", alignItems: "flex-start", rowGap: space(1) },
  text: { rowGap: 2 },
  textBeside: { flex: 1 },
});
