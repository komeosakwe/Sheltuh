import { StyleSheet, View } from "react-native";
import {
  admitsOf,
  externalProviderLabel,
  formatTicketHeadline,
  groupSavingLabel,
  groupTicketsLabel,
  hasEnded,
  isLow,
  opensWhenText,
  ownLimitHint,
  type SheltuhEvent,
  type TicketType,
} from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { useLargeText } from "./large-text";

/** The web's fallback names the organiser; the app says "host" (docs/design/app-fan-b1.md §8). */
const ORGANISER_SITE = "the organiser's site";

export const FEE_INCLUDED_NOTE = "Prices include the booking fee.";
export const NOT_ON_SALE_TEXT = "Tickets aren’t on sale yet.";
export const ENDED_TEXT = "This event has ended.";

/** "Tickets are sold on Humanitix." (or "the host’s site" when the ticketing site isn't a known one). */
export function externalTicketsText(event: SheltuhEvent): string {
  const provider = externalProviderLabel(event);
  return `Tickets are sold on ${provider === ORGANISER_SITE ? "the host’s site" : provider}.`;
}

export interface TicketLine {
  ticket: TicketType;
  /**
   * The all-inclusive price, from the shared lib/pricing ("A$24.88", a group's "A$240 for 4", "Free"); "Sold out" for
   * a sold-out tier.
   */
  price: string;
  /** Sold out, or waiting for the tier above to sell out: shown, muted. */
  dimmed: boolean;
  /** The lines under the name, in order: what a group gets, the host's description, when it opens, how few are left. */
  notes: { text: string; tone: "foreground" | "muted" }[];
}

/** What lib/pricing's formatTicketHeadline ends a paid price with: said once, under the list (FEE_INCLUDED_NOTE). */
const INCL_FEE = " incl. booking fee";

/**
 * A tier's price as the web's ticket list headlines it (formatTicketHeadline: a group's is the whole group's, "A$240
 * for 4", never read as a price per person), without "incl. booking fee", which the note under the list says.
 */
export function tierPrice(ticket: TicketType): string {
  const headline = formatTicketHeadline(ticket);
  return headline.endsWith(INCL_FEE) ? headline.slice(0, -INCL_FEE.length) : headline;
}

/** One tier as the list shows it, every word and number from the web's shared helpers. */
export function ticketLine(ticket: TicketType, ticketTypes: readonly TicketType[]): TicketLine {
  const soldOut = ticket.soldOut === true;
  // A tier that sold out before it was set to wait says "Sold out", not "Opens after…" (as the web).
  const waiting = soldOut ? null : opensWhenText(ticket);
  const dimmed = soldOut || waiting !== null;
  const price = soldOut ? "Sold out" : tierPrice(ticket);
  const notes: TicketLine["notes"] = [];
  if (admitsOf(ticket) > 1) {
    const saving = groupSavingLabel(ticket, ticketTypes);
    notes.push({ text: [groupTicketsLabel(admitsOf(ticket)), saving].filter(Boolean).join(" · "), tone: "foreground" });
  }
  if (ticket.description?.trim()) notes.push({ text: ticket.description.trim(), tone: "muted" });
  if (waiting) notes.push({ text: waiting, tone: "foreground" });
  if (!dimmed && isLow(ticket)) notes.push({ text: ownLimitHint(ticket), tone: "foreground" });
  return { ticket, price, dimmed, notes };
}

/**
 * The event's tickets (docs/design/app-fan-b1.md §6.3 item 9), read only, each in full: the steppers are in the buy
 * panel below the page (docs/design/app-fan-b4.md §6.1). Each tier's all-inclusive price, never a fee figure, and "Prices include the booking fee." under a
 * list with a paid tier. An external event says where its tickets are sold; no tiers yet, that they aren't on sale.
 */
export function TicketList({ event, now }: { event: SheltuhEvent; now: Date }) {
  const palette = usePalette();
  const large = useLargeText();
  let body;
  if (hasEnded(event, now)) body = <AppText variant="bodyS" tone="muted">{ENDED_TEXT}</AppText>;
  else if (event.ticketingMode === "external") body = <AppText variant="bodyS" tone="muted">{externalTicketsText(event)}</AppText>;
  else if (event.ticketTypes.length === 0) body = <AppText variant="bodyS" tone="muted">{NOT_ON_SALE_TEXT}</AppText>;
  else {
    const lines = event.ticketTypes.map((ticket) => ticketLine(ticket, event.ticketTypes));
    body = (
      <>
        <View>
          {lines.map(({ ticket, price, dimmed, notes }) => (
            <View
              key={ticket.id}
              accessible
              accessibilityLabel={[ticket.name, price, ...notes.map((note) => note.text)].join(", ")}
              style={[styles.row, large && styles.stacked, { borderBottomColor: palette.surfaceBorder }]}
            >
              <View style={large ? styles.textStacked : styles.text}>
                <AppText variant="itemTitle" tone={dimmed ? "muted" : "foreground"}>
                  {ticket.name}
                </AppText>
                {notes.map((note, index) => (
                  <AppText key={index} variant="bodyS" tone={dimmed && note.tone === "foreground" ? "muted" : note.tone}>
                    {note.text}
                  </AppText>
                ))}
              </View>
              <AppText variant="label" tone={dimmed ? "muted" : "foreground"} style={styles.price}>
                {price}
              </AppText>
            </View>
          ))}
        </View>
        {event.ticketTypes.some((ticket) => ticket.priceCents > 0) ? (
          <AppText variant="metaS" tone="muted">
            {FEE_INCLUDED_NOTE}
          </AppText>
        ) : null}
      </>
    );
  }
  return (
    <View testID="ticket-list" style={styles.section}>
      <AppText variant="heading" accessibilityRole="header">
        Tickets
      </AppText>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { rowGap: space(1.5) },
  row: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(2), borderBottomWidth: 1 },
  stacked: { flexDirection: "column", rowGap: space(0.5) },
  text: { flex: 1, rowGap: 2 },
  textStacked: { rowGap: 2 },
  price: { fontVariant: ["tabular-nums"] },
});
