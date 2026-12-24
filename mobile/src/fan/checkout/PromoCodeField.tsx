import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Icon } from "~/ui/Icon";
import { fieldStroke } from "~/ui/fan-look";
import { useLargeText } from "../large-text";
import type { PromoBox } from "./usePromoCode";

export const PROMO_LABEL = "Promo code";

/**
 * App v8 E3's promo code, between the tickets and the refund line: its label, then "Enter code" (40 high) with Apply
 * beside it. Once a code is in use, "EARLY20 applied" with Remove in their place, and `note` when it does nothing for
 * the tickets chosen (promoNote). What's wrong is under the field, in words, and said with the field's name.
 */
export function PromoCodeField({ box, note }: { box: PromoBox; note: string | null }) {
  const palette = usePalette();
  const look = useFanLook();
  const large = useLargeText();
  const [focused, setFocused] = useState(false);
  const { promo, text, problem, checking, inputRef, removeRef } = box;

  if (promo) {
    return (
      <View testID="promo-code" style={styles.block}>
        <AppText variant="fBodySStrong">{PROMO_LABEL}</AppText>
        <View style={styles.applied}>
          <View accessible accessibilityLabel={`${promo.code} applied`} style={styles.code}>
            <Icon name="check" size={20} color={palette.foreground} />
            <AppText variant="fBodyS" style={styles.shrink}>
              <AppText variant="fMono">{promo.code}</AppText> applied
            </AppText>
          </View>
          <Pressable
            ref={removeRef}
            accessibilityRole="button"
            accessibilityLabel={`Remove promo code ${promo.code}`}
            hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
            onPress={box.remove}
            style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
          >
            <AppText variant="fBodySStrong" style={styles.underline}>
              Remove
            </AppText>
          </Pressable>
        </View>
        {note ? <AppText variant="fBodyS">{note}</AppText> : null}
      </View>
    );
  }

  const stroke = problem ? { borderColor: palette.danger, borderWidth: focused ? 2 : 1 } : focused ? fieldStroke(look, palette, true) : { borderColor: palette.foreground, borderWidth: 1 };
  return (
    <View testID="promo-code" style={styles.block}>
      {/* The input says the label: hidden here, so it isn't read twice. */}
      <AppText variant="fBodyS" accessibilityElementsHidden importantForAccessibility="no">
        {PROMO_LABEL}
      </AppText>
      <View style={[styles.row, large && styles.stacked]}>
        {/* 40 high as drawn: a tap within 4 of it still counts (48 in all). */}
        <Pressable
          accessible={false}
          onPress={() => inputRef.current?.focus()}
          hitSlop={{ top: 4, bottom: 4 }}
          style={[styles.field, large && styles.fieldStacked, stroke, { paddingHorizontal: space(2) + 1 - stroke.borderWidth }]}
        >
          <TextInput
            ref={inputRef}
            testID="promo-code-input"
            value={text}
            onChangeText={box.change}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={() => void box.apply()}
            submitBehavior="submit"
            placeholder="Enter code"
            placeholderTextColor={palette.muted}
            selectionColor={palette.foreground}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            // Longer than any code, so a pasted one is refused as it is rather than cut into another.
            maxLength={100}
            accessibilityLabel={problem ? `${PROMO_LABEL}. ${problem}` : PROMO_LABEL}
            aria-invalid={problem ? true : undefined}
            style={[type.fBodyS, styles.input, { color: palette.foreground }]}
          />
        </Pressable>
        <Button size="m" variant="outline" label="Apply" accessibilityLabel="Apply promo code" busy={checking} busyLabel="Checking…" onPress={() => void box.apply()} />
      </View>
      {problem ? (
        <AppText variant="fBodyS" tone="danger" accessibilityElementsHidden importantForAccessibility="no">
          {problem}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingTop: space(1), rowGap: space(1) },
  row: { flexDirection: "row", columnGap: space(1) },
  stacked: { flexDirection: "column", alignItems: "flex-start", rowGap: space(1) },
  field: { flex: 1, minHeight: 40, justifyContent: "center", borderRadius: radius.control },
  fieldStacked: { flex: 0, alignSelf: "stretch" },
  input: { padding: 0 },
  applied: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", columnGap: space(1.5), minHeight: 40 },
  code: { flex: 1, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  shrink: { flexShrink: 1 },
  remove: { minHeight: 40, minWidth: TARGET_MIN, justifyContent: "center", alignItems: "flex-end" },
  underline: { textDecorationLine: "underline" },
  pressed: { opacity: 0.6 },
});
