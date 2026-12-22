import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { brand, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { fieldStroke } from "~/ui/fan-look";
import { CARD, CARD_DETAILS_LABEL, PAYMENT } from "./checkout-copy";
import type { PayMethod } from "./native-pay";

interface Props {
  method: PayMethod;
  onMethod: (method: PayMethod) => void;
  /** The wallet's name ("Apple Pay", "Google Pay"); null when it isn't offered here (Card only). */
  wallet: string | null;
  /**
   * Stripe's card field, drawn by the screen from the loaded module (stripe-module.ts); null while Stripe isn't set up
   * yet (no key before the order) or can't be loaded: the box isn't shown then.
   */
  cardField: ReactNode | null;
  /** The box around the field pressed: the field takes the focus (the whole 60-tall box is the target). */
  onCardBoxPress?: () => void;
  /** The card field has focus: the box's stroke is the focused one. */
  cardFocused: boolean;
  /** Pay was pressed with the card not filled in. */
  cardError: string | null;
  /** The payment is going through (App v8 C2): the options and the card box at half strength, not pressable. */
  busy: boolean;
}

/**
 * App v8 E4's "Payment": the heading (Mobile/H4), then a radio card per way to pay, 58 tall, 8 apart: the wallet first
 * when offered, then Card. The chosen one has the orange edge and the orange radio; choosing Card shows Stripe's card
 * field under them, in the app's field box with its mono label. A screen reader hears a radio group.
 */
export function PaymentOptions({ method, onMethod, wallet, cardField, onCardBoxPress, cardFocused, cardError, busy }: Props) {
  const palette = usePalette();
  const look = useFanLook();
  const options: { key: PayMethod; label: string }[] = [...(wallet ? [{ key: "wallet" as const, label: wallet }] : []), { key: "card", label: CARD }];
  const stroke = cardError ? { borderColor: palette.danger, borderWidth: cardFocused ? 2 : 1.5 } : fieldStroke(look, palette, cardFocused);
  return (
    <View testID="payment-options">
      <AppText variant="fH4" accessibilityRole="header">
        {PAYMENT}
      </AppText>
      <View accessibilityRole="radiogroup" style={[styles.options, busy && styles.dimmed]}>
        {options.map((option) => {
          const chosen = method === option.key;
          return (
            <Pressable
              key={option.key}
              testID={`pay-${option.key}`}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: chosen, disabled: busy }}
              disabled={busy}
              onPress={() => onMethod(option.key)}
              style={({ pressed }) => [styles.option, { borderColor: chosen ? brand.signal : palette.surfaceBorder }, pressed && { backgroundColor: palette.hover }]}
            >
              <AppText variant="fBodyS" style={styles.optionLabel}>
                {option.label}
              </AppText>
              <View style={[styles.radio, chosen ? styles.radioOn : { borderColor: palette.surfaceBorder }]}>{chosen ? <View style={[styles.dot, { backgroundColor: palette.background }]} /> : null}</View>
            </Pressable>
          );
        })}
        {method === "card" && cardField ? (
          <View style={styles.cardField}>
            <Pressable
              testID="card-box"
              accessible={false}
              onPress={onCardBoxPress}
              disabled={busy}
              style={[styles.box, stroke, { paddingHorizontal: space(2) - stroke.borderWidth, paddingVertical: space(1) - stroke.borderWidth }]}
              pointerEvents={busy ? "none" : "auto"}
            >
              <AppText variant="fMonoRegular" tone="muted" accessibilityElementsHidden importantForAccessibility="no">
                {CARD_DETAILS_LABEL}
              </AppText>
              {cardField}
            </Pressable>
            {cardError ? (
              <AppText variant="bodyS" tone="danger" accessibilityRole="alert" testID="card-error">
                {cardError}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The card field's height inside the box (Stripe's native field, under the mono label). */
export const CARD_FIELD_HEIGHT = 24;

const styles = StyleSheet.create({
  options: { marginTop: space(1), rowGap: space(1) },
  dimmed: { opacity: 0.5 },
  option: { minHeight: 58, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space(2), flexDirection: "row", alignItems: "center", columnGap: space(2) },
  optionLabel: { flex: 1 },
  radio: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  radioOn: { borderWidth: 0, backgroundColor: brand.signal },
  dot: { width: 10, height: 10, borderRadius: 5 },
  cardField: { rowGap: space(1) },
  box: { minHeight: 60, justifyContent: "center", rowGap: 2, borderRadius: radius.control + 2 },
});
