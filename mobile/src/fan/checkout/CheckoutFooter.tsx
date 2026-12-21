import type { Ref } from "react";
import { StyleSheet, View, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import { CHANGE_TICKETS } from "./checkout-copy";
import type { Notice } from "./checkout-machine";

interface Props {
  label: string;
  busy: boolean;
  busyLabel: string;
  onPay: () => void;
  notice: Notice | null;
  noticeRef?: Ref<TextInstance>;
  /** The server refused the tickets: "Change tickets" (back to the event page's panel) above Pay. */
  onChangeTickets?: () => void;
  /** Large text: the footer is the last block of the scroll content instead of fixed at the bottom. */
  inline?: boolean;
}

/**
 * The checkout's footer (docs/design/app-fan-b4.md §5.8): at most one notice (a cancelled or failed payment, a total
 * that changed, a refusal), then the screen's one orange button, "Pay A$51.88" or "Get free tickets". Busy from the
 * press until the sheet is up or the free order answers, never disabled.
 */
export function CheckoutFooter({ label, busy, busyLabel, onPay, notice, noticeRef, onChangeTickets, inline = false }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const ink = notice?.tone === "danger" ? palette.danger : notice?.tone === "muted" ? palette.muted : palette.foreground;
  return (
    <View
      testID="checkout-footer"
      style={[
        styles.footer,
        inline ? styles.inline : { backgroundColor: palette.background, borderTopColor: palette.surfaceBorder, paddingBottom: insets.bottom + space(2) },
      ]}
    >
      <View style={styles.column}>
        {notice ? (
          <View style={styles.notice}>
            <Icon name="alert" size={20} color={ink} />
            <AppText
              ref={noticeRef}
              testID="checkout-notice"
              variant="body"
              style={[styles.noticeText, { color: ink }]}
              // A cancel isn't a refusal: it's said politely; everything else is an alert.
              accessibilityRole={notice.tone === "muted" ? undefined : "alert"}
              accessibilityLiveRegion={notice.tone === "muted" ? "polite" : "assertive"}
            >
              {notice.text}
            </AppText>
          </View>
        ) : null}
        {onChangeTickets ? <Button variant="outline" label={CHANGE_TICKETS} onPress={onChangeTickets} hint="Back to the event to change what you chose" /> : null}
        <Button variant="signal" label={label} busy={busy} busyLabel={busyLabel} onPress={onPay} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { borderTopWidth: 1, paddingTop: space(2), paddingHorizontal: space(2) },
  inline: { borderTopWidth: 0, paddingHorizontal: 0, marginTop: space(3) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", rowGap: space(1) },
  notice: { flexDirection: "row", columnGap: space(1), alignItems: "flex-start" },
  noticeText: { flex: 1 },
});
