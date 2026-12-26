import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps, type Ref } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cardDateLabel, formatFeedPriceParts, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { stripBottom } from "~/ui/Screen";
import { Sheet } from "~/ui/Sheet";
import { BuyBar, OPEN_FAILED_MESSAGE } from "./BuyBar";
import { externalTicketsText } from "./checkout-link";
import type { CheckoutSelection } from "./checkout/selection";
import { FollowButton } from "./FollowButton";
import { whenLine } from "./figma-labels";
import { useLargeText } from "./large-text";
import type { TicketPanel } from "./ticket-panel";

/** What the page can ask of the bar: open the tickets (the going prompt's Get tickets), as its button does. */
export interface EventActionBarHandle {
  openTickets(): void;
}

type Props = Omit<ComponentProps<typeof BuyBar>, "panel"> & { panel: TicketPanel | null; now: Date; ref?: Ref<EventActionBarHandle> };

/** App v8's border/subtle. */
const DIVIDER = "#333333";

/** iOS says when the sheet has gone; if it never does, the next screen opens after this (its fade is about 300 ms). */
export const SHEET_GONE_MS = 600;

/**
 * The event page's action bar (App v8 `App / Event action bar`, E1): the price at the left (16 medium) over
 * "incl. booking fee" (mono, muted; ACL: the price is all-inclusive), the one orange button (48, hugging its label)
 * at the right; a #333 line above it, 16 in, the home indicator's room below. The button opens the Tickets sheet
 * (E3: the ticket types and Checkout, or the waitlist, or Choose seats), or, for an external event, its host's site.
 */
export function EventActionBar({ ref, ...props }: Props) {
  const { event, target, panel, onOpen, now } = props;
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const large = useLargeText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const button = useRef<PressableInstance>(null);
  const amount = formatFeedPriceParts(event)?.amount ?? null;
  // An external event's price is its host's: where it's sold, not our booking fee.
  const external = event.ticketingMode === "external";

  const press = () => {
    if (panel) {
      setOpen(true);
      return;
    }
    // An external event: straight to its host's site.
    setFailed(false);
    setBusy(true);
    onOpen(target).then(
      () => setBusy(false),
      () => {
        setBusy(false);
        setFailed(true);
        AccessibilityInfo.announceForAccessibility(OPEN_FAILED_MESSAGE);
      },
    );
  };

  // Checkout and the seat picker are screens of their own: the sheet closes, and once it's gone they open, so neither
  // ends up under it (iOS won't present a full-screen checkout while the sheet is still going). A second press while
  // one is on its way does nothing.
  const leaving = useRef<{ go: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const leave = () => {
    const next = leaving.current;
    if (!next) return;
    leaving.current = null;
    clearTimeout(next.timer);
    next.go();
  };
  const closeThen = (go: () => void) => {
    if (leaving.current) return;
    setFailed(false);
    setOpen(false);
    leaving.current = { go, timer: setTimeout(leave, Platform.OS === "ios" ? SHEET_GONE_MS : 0) };
  };
  useEffect(() => () => clearTimeout(leaving.current?.timer), []);

  const { onChooseSeats, onCheckout } = props;
  const chooseSeats = onChooseSeats ? () => closeThen(onChooseSeats) : undefined;
  const checkout = onCheckout
    ? async (selection: CheckoutSelection) =>
        closeThen(() => {
          onCheckout(selection).catch(() => {
            setFailed(true);
            AccessibilityInfo.announceForAccessibility(OPEN_FAILED_MESSAGE);
          });
        })
    : undefined;

  useImperativeHandle(ref, () => ({ openTickets: press }));

  return (
    <View style={[styles.bar, { backgroundColor: palette.background, borderTopColor: DIVIDER, paddingBottom: stripBottom(insets.bottom) }]}>
      {failed ? (
        <AppText variant="fBodyS" tone="danger" accessibilityRole="alert">
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
      <View testID="price-row" style={[styles.row, large && styles.stack]}>
        <View style={large ? undefined : styles.price}>
          {amount ? <AppText variant="fBodyMStrong">{amount}</AppText> : null}
          {external ? (
            <AppText variant="fMono" tone="muted" testID="external-site-note">
              {externalTicketsText(event)}
            </AppText>
          ) : amount && amount !== "Free" ? (
            <AppText variant="fMono" tone="muted">
              incl. booking fee
            </AppText>
          ) : null}
        </View>
        <View>
          <Button
            ref={button}
            hug
            variant="signal"
            label={target.label}
            hint={target.kind === "external" ? `Opens ${target.site} in a browser` : panel ? "Opens the ticket options" : "Opens checkout in a browser"}
            busy={busy}
            busyLabel="Opening…"
            onPress={press}
          />
        </View>
      </View>
      {panel ? (
        <Sheet visible={open} keyboard title="Tickets" subtitle={`${event.title} · ${whenLine(event, now)}`} onClose={() => setOpen(false)} onClosed={leave} returnFocusTo={button}>
          <BuyBar {...props} panel={panel} onChooseSeats={chooseSeats} onCheckout={checkout} />
        </Sheet>
      ) : null}
    </View>
  );
}

/**
 * An ended event's bar (App v8 G1): "This night's over.", the host's next event under it ("Next one: Sat 12 Dec", a
 * link to it, when they have one on), and Follow host. Without a host to follow (no id), only the line.
 */
export function EndedBar({
  event,
  next,
  now,
  onNext,
}: {
  event: Pick<SheltuhEvent, "organiserId" | "organiserName">;
  next: SheltuhEvent | null;
  now: Date;
  onNext: (next: SheltuhEvent) => void;
}) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const large = useLargeText();
  return (
    <View style={[styles.bar, { backgroundColor: palette.background, borderTopColor: DIVIDER, paddingBottom: stripBottom(insets.bottom) }]}>
      <View testID="ended-row" style={[styles.row, large && styles.stack]}>
        <View style={large ? undefined : styles.price}>
          <AppText variant="fTitleS">This night’s over.</AppText>
          {next ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`${nextOneLabel(next, now)}, ${next.title}`}
              hitSlop={{ top: 8, bottom: 16 }}
              onPress={() => onNext(next)}
              style={({ pressed }) => [styles.next, pressed && styles.pressed]}
            >
              <AppText variant="fMonoRegular" tone="muted">
                {nextOneLabel(next, now)}
              </AppText>
            </Pressable>
          ) : null}
        </View>
        {event.organiserId ? (
          <View>
            <FollowButton variant="bar" organiserId={event.organiserId} hostName={event.organiserName} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** "Next one: Sat 12 Dec", or "Next one: Now on · until 9 pm" for one under way. */
export function nextOneLabel(next: SheltuhEvent, now: Date): string {
  const label = cardDateLabel(next, now);
  return `Next one: ${"running" in label ? label.running : label.date}`;
}

const styles = StyleSheet.create({
  next: { alignSelf: "flex-start", marginTop: space(1) },
  pressed: { opacity: 0.6 },
  bar: { borderTopWidth: 1, paddingTop: space(2), paddingHorizontal: space(2), rowGap: space(1) },
  row: { width: "100%", maxWidth: 560, alignSelf: "center", flexDirection: "row", alignItems: "center", columnGap: space(2) },
  price: { flex: 1 },
  // At large text: the words, then the button under them.
  stack: { flexDirection: "column", alignItems: "flex-start", rowGap: space(1) },
});
