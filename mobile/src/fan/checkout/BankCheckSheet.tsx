import { useEffect, useRef } from "react";
import { ActivityIndicator, StyleSheet, View, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PaletteScope } from "~/theme/palette";
import { dark, figma, radius, space, type Palette } from "~/theme/tokens";
import { focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { BANK_TITLE, BANK_WAITING, YOUR_BANK, bankBody } from "./checkout-copy";

const raised: Palette = { ...dark, card: figma.raised };

/** App v8 C3's bank area: the bank's page sits on a lighter grey inside the sheet. */
const BANK_AREA = "#3a3a3a";

/**
 * App v8 E4-C3 "Check with your bank": while the bank checks a card payment (3-D Secure), the sheet says what's going
 * on, with the amount. The bank's own page (its code field and Confirm) is Stripe's to show, over this, so the app
 * never handles the code: the sheet's bank area waits on it, and the sheet goes once Stripe answers. There's no close
 * button: Stripe's page has the only cancel, and the payment can't be stopped from here.
 *
 * It's drawn in the screen, over the checkout, not in a Modal: Stripe presents the bank's page itself (iOS: over the
 * app's own view controller), and a Modal presented at the same time could fight it for the screen.
 */
export function BankCheckSheet({ visible, total }: { visible: boolean; total: string }) {
  const insets = useSafeAreaInsets();
  const titleRef = useRef<TextInstance>(null);
  useEffect(() => {
    if (visible) return focusOn(titleRef);
    return undefined;
  }, [visible]);
  if (!visible) return null;
  return (
    <PaletteScope palette={raised}>
      <View style={[StyleSheet.absoluteFill, styles.scrim]}>
        <View testID="bank-check" accessibilityViewIsModal style={[styles.panel, { paddingBottom: Math.max(insets.bottom, space(4)) }]}>
          <View style={styles.top}>
            <AppText ref={titleRef} variant="fH3" accessibilityRole="header">
              {BANK_TITLE}
            </AppText>
          </View>
          <AppText variant="fBodyM" style={styles.body}>
            {bankBody(total)}
          </AppText>
          <View style={styles.bank}>
            <AppText variant="fLabel" tone="muted">
              {YOUR_BANK}
            </AppText>
            <View style={styles.waiting} accessible accessibilityRole="progressbar" accessibilityLabel={BANK_WAITING}>
              <ActivityIndicator color={dark.foreground} />
              <AppText variant="fBodyS" tone="muted">
                {BANK_WAITING}
              </AppText>
            </View>
          </View>
        </View>
      </View>
    </PaletteScope>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: figma.dim, justifyContent: "flex-end" },
  panel: { backgroundColor: figma.raised, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, paddingTop: space(2), paddingHorizontal: space(2) },
  top: { minHeight: 32, justifyContent: "center" },
  // App v8 C3's words, measured against the Figma: 15 on a 24 line height.
  body: { marginTop: space(2), fontSize: 15, lineHeight: 24 },
  bank: { marginTop: space(2), minHeight: 188, borderRadius: radius.control, backgroundColor: BANK_AREA, padding: space(2) },
  waiting: { flex: 1, alignItems: "center", justifyContent: "center", rowGap: space(1) },
});
