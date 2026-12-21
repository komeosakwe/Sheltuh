import { useImperativeHandle, useRef, useState, type ComponentProps, type Ref } from "react";
import { AccessibilityInfo, StyleSheet, View, type PressableInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatFeedPriceParts } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Sheet } from "~/ui/Sheet";
import { BuyBar, OPEN_FAILED_MESSAGE } from "./BuyBar";
import { externalTicketsText } from "./checkout-link";
import { FollowButton } from "./FollowButton";
import { whenLine } from "./figma-labels";

/** What the page can ask of the bar: open the tickets (the going prompt's Get tickets), as its button does. */
export interface EventActionBarHandle {
  openTickets(): void;
}

type Props = Omit<ComponentProps<typeof BuyBar>, "inSheet"> & { now: Date; ref?: Ref<EventActionBarHandle> };

/** App v8's border/subtle. */
const DIVIDER = "#333333";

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

  // The seat picker is a screen pushed under this sheet's Modal: the sheet closes first, so the picker shows.
  const { onChooseSeats } = props;
  const chooseSeats = onChooseSeats
    ? () => {
        setOpen(false);
        onChooseSeats();
      }
    : undefined;

  useImperativeHandle(ref, () => ({ openTickets: press }));

  return (
    <View style={[styles.bar, { backgroundColor: palette.background, borderTopColor: DIVIDER, paddingBottom: Math.max(insets.bottom, space(2)) }]}>
      {failed ? (
        <AppText variant="fBodyS" tone="danger" accessibilityRole="alert">
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
      <View style={styles.row}>
        <View style={styles.price}>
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
      {panel ? (
        <Sheet visible={open} title="Tickets" subtitle={`${event.title} · ${whenLine(event, now)}`} onClose={() => setOpen(false)} returnFocusTo={button}>
          <BuyBar {...props} onChooseSeats={chooseSeats} inSheet />
        </Sheet>
      ) : null}
    </View>
  );
}

/**
 * An ended event's bar (App v8 G1): "This night's over." and Follow host, so a fan who missed it hears about the
 * next one. Without a host to follow (no id), only the line.
 */
export function EndedBar({ event }: { event: Pick<ComponentProps<typeof BuyBar>["event"], "organiserId" | "organiserName"> }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { backgroundColor: palette.background, borderTopColor: DIVIDER, paddingBottom: Math.max(insets.bottom, space(2)) }]}>
      <View style={styles.row}>
        <AppText variant="fBodyMStrong" style={styles.price}>
          This night’s over.
        </AppText>
        {event.organiserId ? <FollowButton variant="bar" organiserId={event.organiserId} hostName={event.organiserName} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: 1, paddingTop: space(2), paddingHorizontal: space(2), rowGap: space(1) },
  row: { width: "100%", maxWidth: 560, alignSelf: "center", flexDirection: "row", alignItems: "center", columnGap: space(2) },
  price: { flex: 1 },
});
