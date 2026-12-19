import { StyleSheet, View } from "react-native";
import { dark, figma, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { IconButton } from "~/ui/IconButton";
import { goingLabel } from "./card-labels";
import { SaveButton } from "./SaveButton";

interface Props {
  eventId: string;
  title: string;
  /** The feed's going count (3 or more), or null: no count shown. */
  goingCount: number | null;
  onShare: () => void;
  /** Any tap here (the item clears its last error). */
  onAction?: () => void;
}

/**
 * App v8's `Feed post` going row: the avatar stack and "{n} going" only when the API sent a count (never names or
 * faces: the stack is three plain squares; hidden from screen readers, as the card's name says it), then the heart
 * (Save) and Share, 24 each and 16 apart, their touch areas 48.
 */
export function CardActions({ eventId, title, goingCount, onShare, onAction }: Props) {
  return (
    <View style={styles.row}>
      <View style={styles.going} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {goingCount === null ? null : (
          <>
            <AvatarStack />
            <AppText variant="fBodyS">{goingLabel(goingCount)}</AppText>
          </>
        )}
      </View>
      <View style={styles.actions}>
        <SaveButton compact eventId={eventId} title={title} onPress={onAction} />
        <IconButton
          compact
          icon="share"
          label={`Share ${title}`}
          onPress={() => {
            onAction?.();
            onShare();
          }}
        />
      </View>
    </View>
  );
}

/** App v8's `Avatar stack`: three 24 rounded squares (white, cream, grey), each 8 over the last, edged in black. */
export function AvatarStack() {
  return (
    <View style={styles.stack}>
      {[dark.foreground, figma.cream, dark.muted].map((fill, index) => (
        <View key={fill} style={[styles.avatar, { backgroundColor: fill, marginLeft: index === 0 ? 0 : -space(1) }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 24, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  going: { flex: 1, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  actions: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  stack: { flexDirection: "row" },
  avatar: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: dark.background },
});
