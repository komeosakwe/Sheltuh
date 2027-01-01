import { useEffect, useRef, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brand, space } from "~/theme/tokens";
import { focusOn } from "./announce";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { DotMotif } from "./Dots";
import { stripBottom, topBarTop } from "./Screen";

/**
 * App v8's result screens (H10 "Report sent", H12 "Ticket sent"): the whole screen black with no header and no way back
 * but its one button; the two dots, the title (Mobile/H2) and its line (Body/M, muted) in the middle, 16 apart, and
 * the button at the bottom (with `secondary` beside it). A screen reader starts on the title. At large text it scrolls
 * above the buttons.
 */
export function ResultScreen({
  title,
  body,
  action,
  secondary,
  children,
}: {
  title: string;
  body: string;
  action: { label: string; onPress: () => void };
  /** Another way on, beside the button (an outline): a photo report's "Block Mia T.". */
  secondary?: { label: string; hint?: string; onPress: () => void };
  /** Anything drawn over the screen (the secondary action's confirm). */
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const heading = useRef<TextInstance>(null);
  useEffect(() => focusOn(heading), []);
  return (
    <View testID="result-screen" style={styles.screen}>
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[
          styles.middle,
          { paddingTop: topBarTop(insets.top) + space(1), paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right },
        ]}
      >
        <View style={styles.message}>
          <DotMotif />
          <AppText ref={heading} variant="fH2" accessibilityRole="header" style={styles.centred}>
            {title}
          </AppText>
          <AppText variant="fBodyM" tone="muted" style={styles.centred}>
            {body}
          </AppText>
        </View>
      </ScrollView>
      <View style={[styles.actions, secondary && styles.pair, { paddingBottom: stripBottom(insets.bottom) }]}>
        {secondary ? <Button hug variant="outline" label={secondary.label} hint={secondary.hint} onPress={secondary.onPress} /> : null}
        <Button hug variant="signal" label={action.label} onPress={action.onPress} />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.ink },
  fill: { flex: 1 },
  middle: { flexGrow: 1, justifyContent: "center", paddingBottom: 22 },
  message: { width: "100%", maxWidth: 560, alignSelf: "center", alignItems: "center", rowGap: space(2) },
  centred: { textAlign: "center" },
  actions: { paddingTop: space(2), paddingHorizontal: space(2) },
  pair: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space(2) },
});
