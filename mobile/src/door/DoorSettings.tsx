import { useState } from "react";
import { Pressable, StyleSheet, Switch, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { doorTones, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import type { OfflineDoorSnapshot } from "./offline/offline-door";

function Toggle({
  label,
  help,
  value,
  disabled,
  onChange,
  onColor,
}: {
  label: string;
  help: string;
  value: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  /** The track's colour when on: the foreground, or amber for the Offline door (it changes what offline means). */
  onColor: string;
}) {
  const palette = usePalette();
  // The whole row is the switch (a 48pt target with its words); the Switch itself only shows the state.
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={help}
      accessibilityState={{ checked: value, disabled: disabled === true }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
    >
      <View style={styles.toggleText} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <AppText variant="label">{label}</AppText>
        <AppText variant="bodyS" tone="muted">
          {help}
        </AppText>
      </View>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Switch
          value={value}
          disabled={disabled}
          trackColor={{ false: palette.surfaceBorder, true: onColor }}
          thumbColor={value && onColor === palette.foreground ? palette.background : palette.foreground}
          ios_backgroundColor={palette.surfaceBorder}
        />
      </View>
    </Pressable>
  );
}

/**
 * The door's settings on this phone (the web's DoorSettings, §5.A7, plus the native app plan §2.1.2):
 * - Vibrate: haptics on results, on by default.
 * - Offline door: off by default. On, and with Sheltüh unreachable, staff may let someone in to be checked later.
 *   While it's on, this phone remembers the codes it scans for the event (encrypted), so it can refuse a copy.
 */
export function DoorSettings({
  snapshot,
  onVibrate,
  onOffline,
}: {
  snapshot: OfflineDoorSnapshot;
  onVibrate: (on: boolean) => Promise<void>;
  onOffline: (on: boolean) => Promise<void>;
}) {
  const palette = usePalette();
  const [problem, setProblem] = useState<string | null>(null);
  const run = (task: Promise<void>) =>
    task.then(
      () => setProblem(null),
      () => setProblem("Couldn’t save that setting on this phone. Try again."),
    );
  const unavailable = snapshot.status !== "ready";
  return (
    <View style={styles.box}>
      <Toggle
        label="Vibrate"
        help="A buzz for each result."
        value={snapshot.vibrate}
        onColor={palette.foreground}
        onChange={(on) => void run(onVibrate(on))}
      />
      <Toggle
        label="Offline door"
        help={
          snapshot.enabled
            ? "On. If Sheltüh can’t be reached, you can let someone in and Sheltüh checks the ticket later. This phone keeps the codes it scans, encrypted, to refuse copies."
            : "Off. Without a connection, every scan is Not verified. Turn it on before doors open to let people in offline and check later."
        }
        value={snapshot.enabled}
        onColor={doorTones.hold}
        disabled={unavailable}
        onChange={(on) => void run(onOffline(on))}
      />
      {snapshot.status === "error" && snapshot.error ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {`The offline door isn’t available. ${snapshot.error}`}
        </AppText>
      ) : null}
      {problem ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {problem}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { rowGap: space(2) },
  toggle: { flexDirection: "row", alignItems: "center", columnGap: space(2), minHeight: TARGET_MIN },
  toggleText: { flex: 1, rowGap: space(0.5) },
  pressed: { opacity: 0.8 },
});
