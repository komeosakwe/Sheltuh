import { useEffect, useRef } from "react";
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
 * the button at the bottom. A screen reader starts on the title. At large text it scrolls above the button.
 */
export function ResultScreen({ title, body, action }: { title: string; body: string; action: { label: string; onPress: () => void } }) {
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
      <View style={[styles.actions, { paddingBottom: stripBottom(insets.bottom) }]}>
        <Button hug variant="signal" label={action.label} onPress={action.onPress} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.ink },
  fill: { flex: 1 },
  middle: { flexGrow: 1, justifyContent: "center", paddingBottom: space(2) },
  message: { width: "100%", maxWidth: 560, alignSelf: "center", alignItems: "center", rowGap: space(2) },
  centred: { textAlign: "center" },
  actions: { paddingTop: space(2), paddingHorizontal: space(2) },
});
