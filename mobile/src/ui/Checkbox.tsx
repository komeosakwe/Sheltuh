import { Pressable, StyleSheet, View } from "react-native";
import { brand, dark, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "./AppText";
import { Icon } from "./Icon";

/**
 * App v8's `App / Checkbox · 1209`: a 20 box (white 1.5 outline, radius 4) and its label in Body/S Strong, one
 * 44pt target. Ticked: orange with a black tick. Never ticked for the person (Spam Act: a marketing opt-in is theirs to
 * make), so the caller starts it unticked.
 */
export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.box, checked && styles.ticked]}>{checked ? <Icon name="check" size={14} color={brand.ink} /> : null}</View>
      <AppText variant="fBodySStrong" style={styles.label}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1), alignSelf: "flex-start" },
  pressed: { opacity: 0.7 },
  box: { width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, borderColor: dark.foreground, alignItems: "center", justifyContent: "center" },
  ticked: { backgroundColor: brand.signal, borderColor: brand.signal },
  label: { flexShrink: 1 },
});
