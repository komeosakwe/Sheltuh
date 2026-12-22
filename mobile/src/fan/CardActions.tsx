import { StyleSheet, View } from "react-native";
import { dark, figma, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { IconButton } from "~/ui/IconButton";
import { GOING_EMPTY_LABEL, goingLabel } from "./card-labels";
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
 * App v8's `Feed post` going row, one row always: on the left the avatar stack and "{n} going" when the API sent a
 * count, or, without one, the stack's three squares empty and "Who’s going?" (never names or faces: the squares are
 * plain; hidden from screen readers, as the card's name says the count); on the right of the same row the heart
 * (Save) and Share, 24 each and 16 apart, their touch areas 48.
 */
export function CardActions({ eventId, title, goingCount, onShare, onAction }: Props) {
  return (
    <View testID="going-row" style={styles.row}>
      <View style={styles.going} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {goingCount === null ? (
          <>
            <AvatarStack empty />
            <AppText variant="fBodyS" tone="muted" numberOfLines={1}>
              {GOING_EMPTY_LABEL}
            </AppText>
          </>
        ) : (
          <>
            <AvatarStack />
            <AppText variant="fBodyS" numberOfLines={1}>
              {goingLabel(goingCount)}
            </AppText>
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

/** The stack's fills: App v8's white, cream and grey, or, empty, three of the tab bar's white-16. */
const FILLS = [dark.foreground, figma.cream, dark.muted];
const EMPTY_FILLS = [figma.selected, figma.selected, figma.selected];

/**
 * App v8's `Avatar stack`: three 24 rounded squares, each 8 over the last, edged in black. `empty`: the same shape
 * in a quiet white-16, for a row with no count to show.
 */
export function AvatarStack({ empty = false }: { empty?: boolean }) {
  return (
    <View testID={empty ? "avatar-stack-empty" : "avatar-stack"} style={styles.stack}>
      {(empty ? EMPTY_FILLS : FILLS).map((fill, index) => (
        <View key={index} style={[styles.avatar, { backgroundColor: fill, marginLeft: index === 0 ? 0 : -space(1) }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 24, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  going: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  actions: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  stack: { flexDirection: "row" },
  avatar: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: dark.background },
});
