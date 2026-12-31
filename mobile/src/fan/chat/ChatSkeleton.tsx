import { StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { LOADING_CHAT } from "./chat-words";

/** Others' rows (a 32 square, then a bubble) and yours, alternating from the foot (§5.14: 06 D, the flat skeleton). */
const ROWS: readonly { yours: boolean; width: number; height: number }[] = [
  { yours: false, width: 180, height: 48 },
  { yours: true, width: 200, height: 48 },
  { yours: false, width: 220, height: 72 },
  { yours: true, width: 120, height: 48 },
  { yours: false, width: 140, height: 48 },
];

/** The chat while nothing's there to show: static `surface` shapes, no shimmer, said as "Loading the chat". */
export function ChatSkeleton() {
  const palette = usePalette();
  const fill = { backgroundColor: palette.surface };
  return (
    <View testID="chat-skeleton" accessible accessibilityLabel={LOADING_CHAT} accessibilityState={{ busy: true }} style={styles.list}>
      {ROWS.map((row, at) => (
        <View key={at} style={[styles.row, row.yours && styles.yours]}>
          {row.yours ? null : <View style={[styles.avatar, fill]} />}
          <View style={[styles.bubble, fill, { width: row.width, height: row.height }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, justifyContent: "flex-end", rowGap: space(2), padding: space(2) },
  row: { flexDirection: "row", alignItems: "flex-end", columnGap: space(1), maxWidth: "100%" },
  yours: { justifyContent: "flex-end" },
  avatar: { width: 32, height: 32, borderRadius: radius.control },
  bubble: { borderRadius: radius.card, maxWidth: "80%" },
});
