import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { brand, figma, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "./AppText";

interface Props {
  title: string;
  /** The line under the title (what turning it on does). */
  help?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  /**
   * A row on a settings page (App v8 F6, F7): 16 above and below, the title at Body/M Strong with its help right
   * under it, a line at the bottom.
   */
  row?: boolean;
}

/** App v8's `App / Toggle`: 44 by 24, radius 6; on, orange with the dark knob at the right; off, #333 with it at the left. */
const TRACK = { width: 44, height: 24, radius: 6 } as const;
const KNOB = { size: 16, radius: 4, inset: 4 } as const;

/**
 * A setting with its words and App v8's toggle (E4 "Show me as going"): the title (Body/S Strong), its help line under
 * it (Body/S, muted), the toggle at the right, centred on them. The whole row is the switch, so it's one 48pt target
 * that says its name, its help and whether it's on.
 */
export function ToggleRow({ title, help, value, onChange, disabled = false, row = false }: Props) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={title}
      accessibilityHint={help}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.row, row && styles.settings, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={[styles.words, row && styles.together]}>
        <AppText variant={row ? "fBodyMStrong" : "fBodySStrong"}>{title}</AppText>
        {help ? (
          <AppText variant="fBodyS" tone="muted">
            {help}
          </AppText>
        ) : null}
      </View>
      <View testID="toggle-track" style={[styles.track, { backgroundColor: value ? brand.signal : palette.surfaceBorder }]}>
        <View style={[styles.knob, { backgroundColor: value ? figma.handle : palette.muted }, value ? styles.on : styles.off]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(2) },
  settings: { minHeight: 72, paddingVertical: space(2), borderBottomWidth: 1, borderBottomColor: figma.raised },
  together: { rowGap: 0 },
  words: { flex: 1, rowGap: space(1) },
  track: { width: TRACK.width, height: TRACK.height, borderRadius: TRACK.radius, justifyContent: "center" },
  knob: { position: "absolute", width: KNOB.size, height: KNOB.size, borderRadius: KNOB.radius },
  on: { right: KNOB.inset },
  off: { left: KNOB.inset },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.5 },
});
