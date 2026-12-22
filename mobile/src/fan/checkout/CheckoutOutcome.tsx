import { useEffect, useRef, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View, type TextInstance } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { announceQueued, focusOn } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { useLargeText } from "../large-text";
import type { OutcomeCopy } from "./checkout-copy";

export interface OutcomeAction {
  label: string;
  onPress: () => void;
  variant?: "signal" | "solid" | "outline";
}

interface Props {
  copy: OutcomeCopy;
  /** None, one (`solid`, hugging the start) or a pair (the first is the primary). */
  actions: OutcomeAction[];
  /** Confirming: a spinner above the title, the container busy. */
  spinner?: boolean;
  children?: ReactNode;
}

/**
 * A full-screen state that replaces the checkout's content (docs/design/app-fan-b4.md §5.9): the title (focused when
 * it appears) and its line (said once, after the title), then the actions. Instant, no animation.
 */
export function CheckoutOutcome({ copy, actions, spinner = false, children }: Props) {
  const palette = usePalette();
  const large = useLargeText();
  const title = useRef<TextInstance>(null);
  useEffect(() => focusOn(title, () => announceQueued(copy.body)), [copy.title, copy.body]);
  const [first, second] = actions;
  return (
    <View testID="checkout-outcome" style={styles.outcome} accessibilityState={{ busy: spinner }}>
      {spinner ? <ActivityIndicator size="large" color={palette.foreground} style={styles.spinner} /> : null}
      <AppText ref={title} variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
        {copy.title}
      </AppText>
      <AppText variant="body" tone="muted" style={styles.body}>
        {copy.body}
      </AppText>
      {first && second ? (
        <View style={styles.actions}>
          <ButtonPair>
            <Button paired={large ? "full" : 160} variant={first.variant ?? "signal"} label={first.label} onPress={first.onPress} />
            <Button paired={large ? "full" : 160} variant={second.variant ?? "outline"} label={second.label} onPress={second.onPress} />
          </ButtonPair>
        </View>
      ) : first ? (
        <View style={styles.actions}>
          <Button hug="start" variant={first.variant ?? "solid"} label={first.label} onPress={first.onPress} />
        </View>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  outcome: { paddingTop: space(3) },
  spinner: { alignSelf: "flex-start", marginBottom: space(2) },
  body: { marginTop: space(1.5) },
  actions: { marginTop: space(3) },
});
