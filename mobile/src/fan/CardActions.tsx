import { StyleSheet, View } from "react-native";
import { space, TARGET_MIN } from "~/theme/tokens";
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
 * The feed item's action row (docs/design/app-fan-b1.md §5.5): "{n} going" at the left only when the API sent a
 * count (never names or faces; hidden from screen readers, as the card's name says it), then Save and Share, 48pt
 * each, the last overhanging so its icon lines up with the image's edge.
 */
export function CardActions({ eventId, title, goingCount, onShare, onAction }: Props) {
  return (
    <View style={styles.row}>
      <View style={styles.going} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {goingCount === null ? null : <AppText variant="metaM">{goingLabel(goingCount)}</AppText>}
      </View>
      <SaveButton eventId={eventId} title={title} onPress={onAction} />
      <View style={styles.last}>
        <IconButton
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

const styles = StyleSheet.create({
  row: { minHeight: TARGET_MIN, paddingHorizontal: space(1), flexDirection: "row", alignItems: "center" },
  going: { flex: 1 },
  last: { marginRight: -space(1.5) },
});
