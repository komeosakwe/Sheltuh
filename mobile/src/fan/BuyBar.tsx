import { useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import type { TicketTarget } from "./checkout-link";

export const OPEN_FAILED_MESSAGE = "Couldn’t open checkout. Try again.";

/**
 * The event page's buy bar (docs/design/app-fan-b1.md §6.3): fixed at the bottom, one centred Signal Orange
 * button, the fan side's only one. Busy while the browser opens; a failure to open is shown above it and said, each
 * time it happens (iOS has no live regions, and a repeat failure leaves the text unchanged).
 */
export function BuyBar({ target, onOpen }: { target: TicketTarget; onOpen: (target: TicketTarget) => Promise<void> }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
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
  return (
    <View style={[styles.bar, { backgroundColor: palette.background, borderTopColor: palette.surfaceBorder, paddingBottom: insets.bottom + space(1.5) }]}>
      {failed ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.error}>
          {OPEN_FAILED_MESSAGE}
        </AppText>
      ) : null}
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
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: 1, paddingTop: space(1.5), paddingHorizontal: space(2), rowGap: space(1) },
  error: { textAlign: "center" },
});
