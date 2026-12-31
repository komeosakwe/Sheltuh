import { useEffect, useState, type ReactNode } from "react";
import { Animated, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type AccessibilityActionEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatMessageTime, formatSeatLine, speakSeatLine, ticketNameWithGroup, ticketQrLabel } from "~/shared";
import { usePalette } from "~/theme/palette";
import { brand, figma, light, motion, radius, space, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { DotMotif, JoiningDots } from "~/ui/Dots";
import { IconButton } from "~/ui/IconButton";
import { reducedFade, timing } from "~/ui/motion";
import { useMotionPreference } from "~/ui/useReducedMotion";
import { AT_THE_DOOR } from "./ticket-words";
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
   * App v8's ticket card (F3): its poster (drawn at the aspect given) over the perforation, then the paper: the
   * event's title, its mono lines and the holder's on the left, the QR on the right (a tap shows it full screen, at
   * the scanning size). `room`: the height the card has in view. `steps`: Previous and Next ticket, as screen reader
   * actions on the card's words (the swipe's alternative, WCAG 2.5.1).
   */
  card?: {
    title: string;
    lines: string[];
    poster: (aspect: number) => ReactNode;
    room?: number;
    steps?: { previous?: () => void; next?: () => void };
  };
}

/** The poster on the card: App v8 F3 draws it square, 296 by 296, over a 176 stub (the card 296 by 472). */
export const POSTER_ASPECT = 1;
/** The most the card's title and its mono lines grow. */
const MAX_TITLE_SCALE = 1.6;
const MAX_LINE_SCALE = 2;
/** The QR's width on the card, and the space at its left and at each side of the paper. */
const SMALL_QR = 112;
const PAPER_PAD = space(2);

/**
 * Whether every word fits in the column beside the QR on a card `width` wide. The lines are IBM Plex Mono, 0.6 of its
 * size a character; the title (Instrument Sans) is about 0.5. If one doesn't, the QR goes under the words.
 */
export function wordsFitBesideQr(title: string, lines: string[], width: number, fontScale: number): boolean {
  const room = width - SMALL_QR - 3 * PAPER_PAD;
  const longest = (text: string) => Math.max(...text.split(/\s+/).map((word) => Array.from(word).length));
  const titleWidth = longest(title) * 0.5 * type.fH4.fontSize * Math.min(fontScale, MAX_TITLE_SCALE);
  const lineWidth = longest(lines.join(" ")) * 0.6 * type.fMono.fontSize * Math.min(fontScale, MAX_LINE_SCALE);
  return titleWidth <= room && lineWidth <= room;
}

/** The poster's shortest, when a short window gives it less room. */
const POSTER_MIN = 96;

/**
 * One ticket's white plate (docs/design/app-fan-b4.md §5.10): its status ("Ready to scan", or waiting to be accepted), the QR
 * (under a "Checked in" stamp once it's been), the holder and the backup code. Not one element: each part is read in
 * turn, and the code is selectable so a door can type it.
 */
export function TicketPass({ ticket, holderName, timeZone, now, width, card }: Props) {
  const checkedIn = ticket.checkedInAt !== null;
  const { fontScale } = useWindowDimensions();
  const [paperHeight, setPaperHeight] = useState(0);
  // The QR full screen, at its scanning size.
  const [big, setBig] = useState(false);
  const holder = [holderName, ticketNameWithGroup(ticket.ticketTypeName, ticket.group)].filter((part): part is string => Boolean(part)).join(" · ");
  const plate = (
    <View style={[styles.plate, { width: card ? undefined : width }]}>
      {/* The brand's two dots, centred at the top of the plate: the ticket's framing mark (the owner's S3 B). */}
      <View testID="plate-mark">
        <DotMotif width={32} />
      </View>
      {checkedIn ? null : ticket.offerTo !== undefined ? (
        <View style={styles.offer}>
          <AppText variant="label" style={styles.ink}>
            {ticket.offerTo ? `Waiting for ${ticket.offerTo} to accept` : "Waiting for them to accept"}
          </AppText>
          <AppText variant="metaS" style={styles.lightMuted}>
            This QR works until they accept.
          </AppText>
        </View>
      ) : (
        <View style={styles.status}>
          <AppText variant="label" style={styles.ink}>
            Ready to scan
          </AppText>
        </View>
      )}
      <View style={styles.qr}>
        {ticket.checkedInAt !== null ? (
          <CheckedIn label={`Checked in, ${formatMessageTime(ticket.checkedInAt, now, timeZone)}`} time={formatMessageTime(ticket.checkedInAt, now, timeZone)}>
            <TicketQr code={ticket.ticketCode} checkedIn={checkedIn} />
          </CheckedIn>
        ) : (
          <TicketQr code={ticket.ticketCode} checkedIn={checkedIn} />
        )}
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
  // App v8's ticket (F3), as drawn: the poster, the orange perforation with its side notches, then the paper with the
  // words on the left and a 112 QR on the right, a notch at the foot. The poster gives way (down to POSTER_MIN) on a
  // short window so the whole card is in view.
  const posterFull = Math.round(width / POSTER_ASPECT);
  const posterHeight = card.room && paperHeight ? Math.max(POSTER_MIN, Math.min(posterFull, Math.floor(card.room - paperHeight))) : posterFull;
  const checkedInLine = ticket.checkedInAt !== null ? `Checked in ${formatMessageTime(ticket.checkedInAt, now, timeZone)}` : null;
  const offerLine = !checkedIn && ticket.offerTo !== undefined ? "Waiting" : null;
  const seatLine = ticket.seat ? { text: formatSeatLine(ticket.seat), said: speakSeatLine(ticket.seat) } : null;
  const lines = [...card.lines, holderName ?? null, seatLine?.text ?? null, offerLine, checkedInLine].filter((line): line is string => Boolean(line));
  const beside = wordsFitBesideQr(card.title, lines, width, fontScale);
  // The words are one stop for a screen reader; the seat is said in words there ("Row F, Seat 12"), not its dots.
  const said = lines.map((line) => (seatLine && line === seatLine.text ? seatLine.said : line));
  const steps = card.steps;
  const actions = [
    ...(steps?.previous ? [{ name: "previous", label: "Previous ticket" }] : []),
    ...(steps?.next ? [{ name: "next", label: "Next ticket" }] : []),
  ];
  const onAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === "previous") steps?.previous?.();
    if (event.nativeEvent.actionName === "next") steps?.next?.();
  };
  return (
    <View style={[styles.card, { width }]}>
      <View style={[styles.poster, { height: posterHeight }]}>{card.poster(width / posterHeight)}</View>
      <View style={styles.paper} onLayout={(e) => setPaperHeight(e.nativeEvent.layout.height)}>
        {/* The perforation: orange dashes on the line, a notch cut into each side of the paper under it. */}
        <View style={styles.dash} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <View style={[styles.notch, styles.notchLeft]} />
        <View style={[styles.notch, styles.notchRight]} />
        <View style={[styles.notch, styles.notchFoot]} />
        <View testID="ticket-paper" style={[styles.paperRow, !beside && styles.paperStack]}>
          <View
            style={beside ? styles.words : styles.wordsOver}
            accessible
            accessibilityLabel={[card.title, ...said].join(", ")}
            accessibilityActions={actions.length > 0 ? actions : undefined}
            onAccessibilityAction={actions.length > 0 ? onAction : undefined}
          >
            <AppText variant="fH4" style={styles.ink} maxFontSizeMultiplier={MAX_TITLE_SCALE}>
              {card.title}
            </AppText>
            <View style={styles.lines}>
              {lines.map((line, at) => (
                <AppText
                  key={line}
                  variant="fMono"
                  maxFontSizeMultiplier={MAX_LINE_SCALE}
                  style={at < card.lines.length ? styles.ink : styles.lightMuted}
                  accessibilityLabel={said[at] === line ? undefined : said[at]}
                >
                  {line}
                </AppText>
              ))}
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={checkedIn ? `${ticketQrLabel(ticket.ticketCode)}, checked in` : ticketQrLabel(ticket.ticketCode)}
            accessibilityHint="Shows it full screen, for scanning"
            onPress={() => setBig(true)}
            style={({ pressed }) => [styles.smallQr, pressed && styles.pressed]}
          >
            <View style={checkedIn ? styles.faded : null}>
              <TicketQr code={ticket.ticketCode} checkedIn={checkedIn} points={SMALL_QR_POINTS} bare />
            </View>
          </Pressable>
        </View>
      </View>
      <BigQr visible={big} title={card.title} onClose={() => setBig(false)}>
        {plate}
      </BigQr>
    </View>
  );
}

/**
 * The check-in stamp landing (the owner's 07 D, "the stamp's dots join"), over the QR it dims: as it's drawn (the
 * plate opening on a checked-in ticket, or the ticket learning of its check-in while the plate is open) the stamp
 * fades in over motion.quick carrying the two dots, which join from 100 over motion.mark, while the QR dims to 15%
 * over motion.quick. Its words are readable at 150, the whole of it still at 500. Reduce Motion: the dots already
 * joined, the stamp and the dimming a motion.reduced fade. One change, no flashing (WCAG 2.3.1).
 */
function CheckedIn({ label, time, children }: { label: string; time: string; children: ReactNode }) {
  const reducedMotion = useMotionPreference();
  const [landed] = useState(() => new Animated.Value(0));
  useEffect(() => {
    // Until the phone says whether it wants less motion (a moment), the stamp waits.
    if (reducedMotion === null) return undefined;
    const run = reducedMotion ? reducedFade(landed, 1) : timing(landed, 1, motion.quick, "out");
    run.start();
    return () => run.stop();
  }, [reducedMotion, landed]);
  const qrOpacity = landed.interpolate({ inputRange: [0, 1], outputRange: [1, QR_DIMMED] });
  return (
    <>
      <Animated.View testID="checked-in-qr" style={{ opacity: qrOpacity }}>
        {children}
      </Animated.View>
      <View style={styles.stampLayer}>
        <Animated.View testID="checked-in-stamp" style={[styles.stamp, { opacity: landed }]} accessible accessibilityLabel={label}>
          <JoiningDots width={32} color={brand.ink} fade={false} joinDelay={STAMP_DOTS_AT} reducedMotion={reducedMotion} />
          <AppText variant="heading" style={styles.ink}>
            Checked in
          </AppText>
          <AppText variant="label" style={styles.ink}>
            {`${time} · Enjoy the night`}
          </AppText>
        </Animated.View>
      </View>
    </>
  );
}

/** The checked-in QR's opacity, under the stamp. */
const QR_DIMMED = 0.15;
/** When the stamp's dots start to join (07 D: 100 in, as the stamp finishes fading in). */
export const STAMP_DOTS_AT = 100;

/** 112 wide, as F3 draws it: the 25-module symbol, bare on the cream, at 4.5 points a module. */
const SMALL_QR_POINTS = 4.5;

/**
 * The QR full screen, at its scanning size (docs/design/app-fan-b4.md §5.10): the white plate (status, QR, holder,
 * backup code) on the dark, Close at the top. The screen stays on (the ticket screen keeps it awake); the app can't
 * turn the brightness up (no brightness module), so the line asks.
 */
function BigQr({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <View style={[styles.big, { backgroundColor: palette.background, paddingTop: insets.top + space(1) }]}>
        <View style={styles.bigHeader}>
          <AppText variant="fH3" accessibilityRole="header" style={styles.flex}>
            {title}
          </AppText>
          <IconButton glass={40} icon="close" label="Close the QR code" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={[styles.bigBody, { paddingBottom: insets.bottom + space(4) }]}>
          {children}
          <AppText variant="fMonoRegular" tone="muted" style={styles.centred}>
            {AT_THE_DOOR}
          </AppText>
        </ScrollView>
      </View>
    </Modal>
  );
}
/** The perforation's side notches (a radius of 12 cut into the paper) and the foot's (24), as F3 draws them. */
const NOTCH = 12;
const FOOT = 24;

const styles = StyleSheet.create({
  card: { alignSelf: "center", borderRadius: 16, overflow: "hidden", backgroundColor: figma.cream },
  poster: { width: "100%", backgroundColor: figma.raised, overflow: "hidden" },
  // F3's paper: 176 tall at 296, the QR 28 under the line and 16 in from the right.
  paper: { overflow: "hidden", backgroundColor: figma.cream },
  dash: { position: "absolute", top: 0, left: space(2), right: space(2), borderTopWidth: 2, borderStyle: "dashed", borderColor: brand.signal },
  notch: { position: "absolute", width: NOTCH * 2, height: NOTCH * 2, borderRadius: NOTCH, backgroundColor: brand.ink },
  notchLeft: { top: -NOTCH, left: -NOTCH },
  notchRight: { top: -NOTCH, right: -NOTCH },
  notchFoot: { bottom: -FOOT, left: "50%", marginLeft: -FOOT, width: FOOT * 2, height: FOOT * 2, borderRadius: FOOT },
  // F3's stub: 176 tall, 24 over and 32 under its content, the words and the 112 QR 16 apart.
  paperRow: { flexDirection: "row", alignItems: "center", columnGap: space(2), minHeight: 176, paddingTop: 24, paddingBottom: 32, paddingHorizontal: space(2) },
  // Where a word is wider than the column beside the QR: the words across the paper, the QR centred under them.
  paperStack: { flexDirection: "column", rowGap: space(2) },
  words: { flex: 1, rowGap: space(1) },
  wordsOver: { alignSelf: "stretch", rowGap: space(1) },
  lines: {},
  smallQr: { borderRadius: 2 },
  pressed: { opacity: 0.8 },
  big: { flex: 1 },
  bigHeader: { flexDirection: "row", alignItems: "center", columnGap: space(2), paddingHorizontal: space(2), paddingBottom: space(2) },
  bigBody: { alignItems: "center", rowGap: space(2), paddingHorizontal: space(2) },
  flex: { flex: 1 },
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
  centred: { textAlign: "center" },
  code: { alignItems: "center", rowGap: space(0.5) },
  codeText: { fontVariant: ["tabular-nums"], letterSpacing: 1 },
});
