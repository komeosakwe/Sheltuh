import type { ReactNode, Ref } from "react";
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
  /** "2 tickets". */
  count: string;
  /** "incl. booking fee" (mono, muted). */
  feeLine: string;
  /** The Pay button: the orange "Pay A$51.88", "Get free tickets", or the wallet's own button. */
  pay: ReactNode;
  notice: Notice | null;
  noticeRef?: Ref<TextInstance>;
  /** The server refused the tickets: "Change tickets" (back to the event page's panel) above the row. */
  onChangeTickets?: () => void;
  /** Large text: the footer is the last block of the scroll content instead of fixed at the bottom. */
  inline?: boolean;
}

/** App v8's border/subtle, as the event page's action bar. */
const DIVIDER = "#333333";

/**
 * The checkout's footer (App v8 E4, the event page's `App / Event action bar`): a #333 line, then the count (Body/M
 * Strong) over "incl. booking fee" (mono, muted) at the left and the Pay button at the right, hugging its label. Any
 * notice (a cancelled or failed payment, a total that changed, a refusal) sits above the row, one at a time.
 */
export function CheckoutFooter({ count, feeLine, pay, notice, noticeRef, onChangeTickets, inline = false }: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const ink = notice?.tone === "danger" ? palette.danger : notice?.tone === "muted" ? palette.muted : palette.foreground;
  return (
    <View
      testID="checkout-footer"
      style={[
        styles.footer,
        inline
          ? styles.inline
          : { backgroundColor: palette.background, borderTopColor: DIVIDER, paddingBottom: Math.max(insets.bottom, space(2)), paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right },
      ]}
    >
      <View style={styles.column}>
        {notice ? (
          <View style={styles.notice}>
            <Icon name="alert" size={20} color={ink} />
            <AppText
              ref={noticeRef}
              testID="checkout-notice"
              variant="fBodyS"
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
        <View style={styles.row}>
          {/* The Pay button says the total; the count and the fee are said here, once. */}
          <View style={styles.price} accessible accessibilityLabel={`${count}, ${feeLine}`}>
            <AppText variant="fBodyMStrong">{count}</AppText>
            <AppText variant="fMono" tone="muted">
              {feeLine}
            </AppText>
          </View>
          {pay}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { borderTopWidth: 1, paddingTop: space(2) },
  inline: { borderTopWidth: 0, marginTop: space(3) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", rowGap: space(1) },
  notice: { flexDirection: "row", columnGap: space(1), alignItems: "flex-start" },
  noticeText: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  price: { flex: 1 },
});
