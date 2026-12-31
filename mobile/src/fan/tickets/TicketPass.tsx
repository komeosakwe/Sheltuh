import { StyleSheet, View } from "react-native";
import { formatMessageTime, formatSeatLine, speakSeatLine, ticketNameWithGroup } from "~/shared";
import { brand, light, radius, space } from "~/theme/tokens";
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
}

/**
 * One ticket's white plate (docs/design/app-fan-b4.md §5.10): its status ("Ready to scan", or on offer), the QR
 * (under a "Checked in" stamp once it's been), the holder and the backup code. Not one element: each part is read in
 * turn, and the code is selectable so a door can type it.
 */
export function TicketPass({ ticket, holderName, timeZone, now, width }: Props) {
  const checkedIn = ticket.checkedInAt !== null;
  const holder = [holderName, ticketNameWithGroup(ticket.ticketTypeName, ticket.group)].filter((part): part is string => Boolean(part)).join(" · ");
  return (
    <View style={[styles.plate, { width }]}>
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
}

const styles = StyleSheet.create({
  plate: {
    alignSelf: "center",
    alignItems: "center",
    backgroundColor: brand.paper,
    borderRadius: radius.card,
    paddingVertical: space(3),
    paddingHorizontal: space(2),
    rowGap: space(2),
  },
  status: { minHeight: 24, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  dots: { flexDirection: "row", columnGap: 2 },
  dot: { width: 4, height: 4, borderRadius: 1, backgroundColor: brand.signal },
  offer: { minHeight: 24, alignItems: "center" },
  ink: { color: brand.ink },
  lightMuted: { color: light.muted },
  qr: { alignItems: "center", justifyContent: "center" },
  faded: { opacity: 0.15 },
  stampLayer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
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
