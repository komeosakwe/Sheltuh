import { useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import type { TicketTarget } from "./checkout-link";
import { useLargeText } from "./large-text";
import { ticketPanel, type PanelTier } from "./ticket-panel";

export const OPEN_FAILED_MESSAGE = "Couldn’t open checkout. Try again.";
/** The chevron's name; its expanded state says whether the ticket details show. */
export const DETAILS_TOGGLE_LABEL = "Ticket details";

/** The most of the window the listed tiers take before they scroll, so the page above always shows. */
const LIST_MAX_SHARE = 0.3;

/**
 * The event page's buy panel (docs/design/app-fan-b1.md §6.3, after Latte's B1): a dark `card` panel at the
 * bottom, laid out below the page (never over it), the tickets above one centred Signal Orange button, the fan
 * side's only one. One ticket type heads the panel with its all-inclusive price and the fee inside it; several are
 * listed (sold out and waiting ones muted) and chosen at checkout: the web's checkout can't be opened with a ticket
 * type or quantity chosen, so there's no quantity stepper. The chevron collapses the details to the button alone.
 * An external event: the button alone. Busy while the browser opens; a failure to open is shown above the button
 * and said, each time it happens (iOS has no live regions, and a repeat failure leaves the text unchanged).
 */
export function BuyBar({ event, target, onOpen }: { event: SheltuhEvent; target: TicketTarget; onOpen: (target: TicketTarget) => Promise<void> }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const panel = ticketPanel(event, target);
  const open = () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    onOpen(target).then(
      () => setBusy(false),
      () => {
        setBusy(false);
        setFailed(true);
        AccessibilityInfo.announceForAccessibility(OPEN_FAILED_MESSAGE);
      },
    );
  };
  const toggle = panel ? <DetailsToggle expanded={expanded} onPress={() => setExpanded((was) => !was)} /> : null;
  return (
    <View style={[styles.strip, { backgroundColor: palette.background, paddingBottom: insets.bottom + space(1.5) }]}>
      <View testID="buy-panel" style={[styles.card, { backgroundColor: palette.card, borderColor: palette.surfaceBorder }]}>
        {panel && expanded ? (
          <>
            <View style={styles.head}>
              <View style={styles.headText}>
                {panel.kind === "single" ? (
                  <TierText tier={panel.tier} />
                ) : (
                  <View accessible accessibilityLabel={`Tickets, ${panel.note}`} style={styles.textStack}>
                    <AppText variant="itemTitle">Tickets</AppText>
                    <AppText variant="metaS" tone="muted">
                      {panel.note}
                    </AppText>
                  </View>
                )}
              </View>
              {toggle}
            </View>
            {panel.kind === "list" ? <TierList tiers={panel.tiers} /> : null}
            <View style={[styles.divider, { backgroundColor: palette.surfaceBorder }]} />
          </>
        ) : null}
        {failed ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.error}>
            {OPEN_FAILED_MESSAGE}
          </AppText>
        ) : null}
        <View style={styles.action}>
          <View style={styles.buttonSlot}>
            <Button
              hug
              variant="signal"
              label={target.buttonLabel}
              busy={busy}
              busyLabel="Opening…"
              hint={target.kind === "external" ? "Opens the ticket site" : "Opens checkout in a browser"}
              onPress={open}
            />
          </View>
          {panel && !expanded ? toggle : null}
        </View>
      </View>
    </View>
  );
}

/** The chevron: down while the details show (hides them), up while they're hidden (shows them). */
function DetailsToggle({ expanded, onPress }: { expanded: boolean; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={DETAILS_TOGGLE_LABEL}
      accessibilityState={{ expanded }}
      onPress={onPress}
      style={({ pressed }) => [styles.toggle, { borderColor: palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
    >
      <View style={expanded ? null : styles.flipped}>
        <Icon name="chevronDown" color={palette.foreground} />
      </View>
    </Pressable>
  );
}

/** What a tier says, joined for a screen reader: "Early, A$24.88, Incl. A$1.88 booking fee". */
function tierLabel(tier: PanelTier): string {
  return [tier.name, tier.price, tier.note].filter(Boolean).join(", ");
}

/** A lone tier as the panel's heading: its name, the all-inclusive price, then the fee inside it (or when it opens). */
function TierText({ tier }: { tier: PanelTier }) {
  const tone = tier.unavailable ? "muted" : "foreground";
  return (
    <View accessible accessibilityLabel={tierLabel(tier)} style={styles.textStack}>
      <AppText variant="itemTitle" tone={tone}>
        {tier.name}
      </AppText>
      <AppText variant="metaM" tone={tone}>
        {tier.price}
      </AppText>
      {tier.note ? (
        <AppText variant="metaS" tone="muted">
          {tier.note}
        </AppText>
      ) : null}
    </View>
  );
}

/** Several tiers, a row each (name and note left, price right; stacked at large text), scrolling past a share of the window. */
function TierList({ tiers }: { tiers: PanelTier[] }) {
  const palette = usePalette();
  const large = useLargeText();
  const { height } = useWindowDimensions();
  return (
    <ScrollView style={{ maxHeight: height * LIST_MAX_SHARE }}>
      {tiers.map((tier) => {
        const tone = tier.unavailable ? "muted" : "foreground";
        return (
          <View
            key={tier.id}
            accessible
            accessibilityLabel={tierLabel(tier)}
            style={[styles.row, large && styles.rowStacked, { borderTopColor: palette.surfaceBorder }]}
          >
            <View style={[styles.textStack, !large && styles.rowText]}>
              <AppText variant="itemTitle" tone={tone}>
                {tier.name}
              </AppText>
              {tier.note ? (
                <AppText variant="metaS" tone="muted">
                  {tier.note}
                </AppText>
              ) : null}
            </View>
            <AppText variant="metaM" tone={tone}>
              {tier.price}
            </AppText>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  strip: { paddingTop: space(1), paddingHorizontal: space(2) },
  card: { width: "100%", maxWidth: 560, alignSelf: "center", borderWidth: 1, borderRadius: radius.card, padding: space(2), rowGap: space(1.5) },
  head: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5) },
  headText: { flex: 1 },
  textStack: { rowGap: 2 },
  toggle: { width: TARGET_MIN, height: TARGET_MIN, borderRadius: TARGET_MIN / 2, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  flipped: { transform: [{ rotate: "180deg" }] },
  row: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), paddingVertical: space(1.5), borderTopWidth: 1 },
  rowStacked: { flexDirection: "column", rowGap: space(0.5) },
  rowText: { flex: 1 },
  // Edge to edge across the card, as B1's line between the ticket and the button.
  divider: { height: 1, marginHorizontal: -space(2) },
  error: { textAlign: "center" },
  action: { flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  buttonSlot: { flex: 1 },
});
