import { useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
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
}: {
  label: string;
  help: string;
  value: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const palette = usePalette();
  return (
    <View style={styles.toggle}>
      <View style={styles.toggleText} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <AppText variant="label">{label}</AppText>
        <AppText variant="bodyS" tone="muted">
          {help}
        </AppText>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={help}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: palette.surfaceBorder, true: doorTones.hold }}
        thumbColor={palette.foreground}
        ios_backgroundColor={palette.surfaceBorder}
      />
    </View>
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
  const [problem, setProblem] = useState<string | null>(null);
  const run = (task: Promise<void>) =>
    task.then(
      () => setProblem(null),
      (error: unknown) => setProblem(error instanceof Error && error.message ? error.message : "Couldn’t save that setting on this phone."),
    );
  const unavailable = snapshot.status !== "ready";
  return (
    <View style={styles.box} accessibilityLabel="Door settings">
      <Toggle label="Vibrate" help="A buzz for each result." value={snapshot.vibrate} onChange={(on) => void run(onVibrate(on))} />
      <Toggle
        label="Offline door"
        help={
          snapshot.enabled
            ? "On. If Sheltüh can’t be reached, you can let someone in and Sheltüh checks the ticket later. This phone keeps the codes it scans, encrypted, to refuse copies."
            : "Off. Without a connection, every scan is Not verified. Turn it on before doors open to let people in offline and check later."
        }
        value={snapshot.enabled}
        disabled={unavailable}
        onChange={(on) => void run(onOffline(on))}
      />
      {snapshot.status === "error" && snapshot.error ? (
        <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
          {`The offline door isn’t available on this phone: ${snapshot.error}`}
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
});
