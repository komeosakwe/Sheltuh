import { Linking, Pressable, StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";

/** What the locate-me button is doing: nothing yet, finding the person, or showing where they are. */
export type LocateMode = "idle" | "finding" | "atMe";

/** Its quiet note when it can't: location is off for the app, or the phone can't find itself. */
export type LocateNote = "denied" | "unavailable" | null;

export const DENIED_NOTE = "Location is off for Sheltüh.";
export const UNAVAILABLE_NOTE = "Couldn’t find where you are. Check Location Services is on.";

interface Props {
  mode: LocateMode;
  note: LocateNote;
  onPress: () => void;
}

/**
 * App v8's map control (`Icon=Locate, Size=40`): a 40 square, radius 8, dark glass (#1f1f1f at 72%) with a white-16
 * edge, the white locate arrow; orange while the map shows where you are, when a press goes back out to the events.
 * Its note, under it at the right, says why it can't, with a way to Settings when the permission is off.
 */
export function LocateButton({ mode, note, onPress }: Props) {
  const atMe = mode === "atMe";
  return (
    <View style={styles.column} pointerEvents="box-none">
      <Pressable
        testID="locate-me"
        accessibilityRole="button"
        accessibilityLabel={atMe ? "Zoom out to all events" : "Show where I am"}
        accessibilityState={{ busy: mode === "finding", selected: atMe }}
        // 40 drawn, 48 to touch.
        hitSlop={4}
        onPress={onPress}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <Icon name="locate" size={20} color={atMe ? "#ff4800" : "#ffffff"} />
      </Pressable>
      {note ? (
        <View style={styles.note} accessibilityRole="alert">
          <AppText variant="fBodyS" style={styles.noteText}>
            {note === "denied" ? DENIED_NOTE : UNAVAILABLE_NOTE}
          </AppText>
          {note === "denied" ? (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Linking.openSettings()}>
              <AppText variant="fBodySStrong" style={styles.noteLink}>
                Open Settings
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { alignItems: "flex-end", rowGap: space(1) },
  button: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(31,31,31,0.72)",
  },
  pressed: { backgroundColor: "rgba(31,31,31,0.9)" },
  note: {
    maxWidth: 260,
    paddingHorizontal: space(1.5),
    paddingVertical: space(1),
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(31,31,31,0.92)",
    rowGap: space(0.5),
  },
  noteText: { color: "#ffffff" },
  noteLink: { color: "#ffffff", textDecorationLine: "underline" },
});
