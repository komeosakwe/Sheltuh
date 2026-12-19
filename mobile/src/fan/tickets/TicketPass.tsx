import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { formatMessageTime, formatSeatLine, speakSeatLine, ticketNameWithGroup } from "~/shared";
import { brand, figma, light, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { TicketQr } from "./TicketQr";
import type { PassTicket } from "./ticket-view";

interface Props {
  ticket: PassTicket;
  /** The name on the ticket (the buyer's, or a received ticket's holder): left out when unknown. */
  holderName?: string;
  /** The event's zone, for the check-in time. */
  timeZone: string;
  now: Date;
  width: number;
  /**
   * App v8's ticket card (F3): the event's title and mono lines on the paper, and its poster (drawn at the aspect
   * given) above the perforation. `room`: the height the card has in view, so the QR is in view without scrolling.
   */
  card?: {
    title: string;
    lines: string[];
    poster: (aspect: number) => ReactNode;
    room?: number;
  };
}

/** The poster on the card: App v8 F3 draws it 296 by 292. */
export const POSTER_ASPECT = 296 / 292;
/** The poster's shortest, when a short window gives it less room. */
const POSTER_MIN = 96;

/**
 * One ticket's white plate (docs/design/app-fan-b4.md §5.10): its status ("Ready to scan", or on offer), the QR
 * (under a "Checked in" stamp once it's been), the holder and the backup code. Not one element: each part is read in
 * turn, and the code is selectable so a door can type it.
 */
export function TicketPass({ ticket, holderName, timeZone, now, width, card }: Props) {
  const checkedIn = ticket.checkedInAt !== null;
  const [paperHeight, setPaperHeight] = useState(0);
  const holder = [holderName, ticketNameWithGroup(ticket.ticketTypeName, ticket.group)].filter((part): part is string => Boolean(part)).join(" · ");
  const plate = (
    <View style={[styles.plate, card ? styles.inCard : { width }]}>
      {checkedIn ? null : ticket.offerTo !== undefined ? (
        <View style={styles.offer}>
          <AppText variant="label" style={styles.ink}>
            {ticket.offerTo ? `On offer to ${ticket.offerTo}` : "On offer"}
          </AppText>
          <AppText variant="metaS" style={styles.lightMuted}>
            This QR works until they accept.
          </AppText>
        </View>
      ) : (
        <View style={styles.status}>
          <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.dot} />
            <View style={styles.dot} />
          </View>
          <AppText variant="label" style={styles.ink}>
            Ready to scan
          </AppText>
        </View>
      )}
      <View style={styles.qr}>
        <View style={checkedIn ? styles.faded : null}>
          <TicketQr code={ticket.ticketCode} checkedIn={checkedIn} />
        </View>
        {ticket.checkedInAt !== null ? (
          <View style={styles.stampLayer}>
            <View style={styles.stamp} accessible accessibilityLabel={`Checked in, ${formatMessageTime(ticket.checkedInAt, now, timeZone)}`}>
              <View style={styles.stampRow}>
                <Icon name="check" size={20} color={brand.ink} />
                <AppText variant="heading" style={styles.ink}>
                  Checked in
                </AppText>
              </View>
              <AppText variant="label" style={styles.ink}>
                {`${formatMessageTime(ticket.checkedInAt, now, timeZone)} · Enjoy the night`}
              </AppText>
            </View>
          </View>
        ) : null}
      </View>
      {holder ? (
        <AppText variant="metaM" style={[styles.ink, styles.centred]}>
          {holder}
        </AppText>
      ) : null}
      {ticket.seat ? (
        <AppText variant="metaM" style={[styles.ink, styles.centred]} accessibilityLabel={speakSeatLine(ticket.seat)}>
          {formatSeatLine(ticket.seat)}
        </AppText>
      ) : null}
      <View style={styles.code} accessible accessibilityLabel={`Backup code ${ticket.ticketCode}`}>
        <AppText variant="metaS" style={styles.lightMuted}>
          Backup code
        </AppText>
        <AppText variant="itemTitle" selectable style={[styles.ink, styles.codeText]}>
          {ticket.ticketCode}
        </AppText>
      </View>
    </View>
  );
  if (!card) return plate;
  // App v8's ticket (F3): the poster, the orange perforation with its notches, then the paper with the event's words
  // over the pass. The QR keeps its full scanning size (§5.10), so the paper is taller than the Figma's; the poster
  // gives way (down to POSTER_MIN) so the whole card, QR included, is in view when the screen opens.
  const posterFull = Math.round(width / POSTER_ASPECT);
  const posterHeight = card.room && paperHeight ? Math.max(POSTER_MIN, Math.min(posterFull, Math.floor(card.room - paperHeight - NOTCH))) : posterFull;
  return (
    <View style={[styles.card, { width }]}>
      <View style={[styles.poster, { height: posterHeight }]}>{card.poster(width / posterHeight)}</View>
      <View style={styles.perforation} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.notch, styles.notchLeft]} />
        <View style={styles.dash} />
        <View style={[styles.notch, styles.notchRight]} />
      </View>
      <View style={styles.paper} onLayout={(e) => setPaperHeight(e.nativeEvent.layout.height)}>
        <View style={styles.words}>
          <AppText variant="fH4" accessibilityRole="header" style={styles.ink} maxFontSizeMultiplier={1.6}>
            {card.title}
          </AppText>
          {card.lines.map((line) => (
            <AppText key={line} variant="fMonoRegular" style={styles.ink}>
              {line}
            </AppText>
          ))}
        </View>
        {plate}
      </View>
    </View>
  );
}
/** The notches' size where the perforation meets the card's sides. */
const NOTCH = 20;

const styles = StyleSheet.create({
  card: {
    alignSelf: "center",
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: figma.cream,
  },
  poster: { width: "100%", backgroundColor: figma.raised, overflow: "hidden" },
  perforation: {
    height: NOTCH,
    justifyContent: "center",
    backgroundColor: figma.cream,
  },
  dash: {
    marginHorizontal: NOTCH / 2 + 4,
    borderTopWidth: 2,
    borderStyle: "dashed",
    borderColor: brand.signal,
  },
  notch: {
    position: "absolute",
    top: 0,
    width: NOTCH,
    height: NOTCH,
    borderRadius: NOTCH / 2,
    backgroundColor: brand.ink,
  },
  notchLeft: { left: -NOTCH / 2 },
  notchRight: { right: -NOTCH / 2 },
  paper: {
    paddingHorizontal: space(2),
    paddingBottom: space(2),
    rowGap: space(1.5),
  },
  words: { rowGap: 2 },
  inCard: {
    alignSelf: "stretch",
    backgroundColor: "transparent",
    paddingVertical: 0,
    paddingHorizontal: 0,
    borderRadius: 0,
  },
  plate: {
    alignSelf: "center",
    alignItems: "center",
    backgroundColor: brand.paper,
    borderRadius: radius.card,
    paddingVertical: space(3),
    paddingHorizontal: space(2),
    rowGap: space(2),
  },
  status: {
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
  },
  dots: { flexDirection: "row", columnGap: 2 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.signal },
  offer: { minHeight: 24, alignItems: "center" },
  ink: { color: brand.ink },
  lightMuted: { color: light.muted },
  qr: { alignItems: "center", justifyContent: "center" },
  faded: { opacity: 0.15 },
  stampLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  stamp: {
    backgroundColor: brand.signal,
    borderRadius: radius.control,
    paddingVertical: space(2),
    paddingHorizontal: space(3),
    alignItems: "center",
    rowGap: space(0.5),
  },
  stampRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  centred: { textAlign: "center" },
  code: { alignItems: "center", rowGap: space(0.5) },
  codeText: { fontVariant: ["tabular-nums"], letterSpacing: 1 },
});
