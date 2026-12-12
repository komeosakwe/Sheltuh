import { useEffect, useRef } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from "react-native";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { textActionLook } from "~/ui/fan-look";
import { Icon } from "~/ui/Icon";

/**
 * Above tickets shown from the phone's saved copy because Sheltüh couldn't be reached (docs/design/app-fan-b4.md
 * §6.7): the clock, when it was saved (said politely; iOS has no live regions, so it's said once as it shows), and a
 * 48pt Try again beside it.
 */
export function CachedNotice({ text, onRetry }: { text: string; onRetry: () => void }) {
  const palette = usePalette();
  const said = useRef(false);
  useEffect(() => {
    if (said.current || Platform.OS !== "ios") return;
    said.current = true;
    AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  const look = useFanLook();
  const action = textActionLook(look, palette);
  return (
    <View style={styles.notice}>
      <View style={styles.line} accessible accessibilityLiveRegion="polite" accessibilityLabel={text}>
        <Icon name="recent" size={20} color={palette.muted} />
        <AppText variant="bodyS" tone="muted" style={styles.text}>
          {text}
        </AppText>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Try again"
        onPress={onRetry}
        style={({ pressed }) => [styles.target, pressed && { backgroundColor: palette.hover }]}
      >
        <AppText variant="button" style={[{ color: action.color }, action.underline && styles.underline]}>
          Try again
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  line: { flex: 1, flexDirection: "row", alignItems: "flex-start", columnGap: space(1), paddingVertical: space(1) },
  text: { flex: 1 },
  target: { minHeight: TARGET_MIN, justifyContent: "center", paddingHorizontal: space(1), borderRadius: radius.control },
  underline: { textDecorationLine: "underline" },
});
