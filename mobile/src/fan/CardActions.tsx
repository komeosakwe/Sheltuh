import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { IconButton } from "~/ui/IconButton";
import { GoingLine } from "./GoingLine";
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
 * App v8's `Feed post` going row, one row always: on the left the going line (GoingLine); on the right of the same row
 * the heart (Save) and Share, 24 each and 16 apart, their touch areas 48.
 */
export function CardActions({ eventId, title, goingCount, onShare, onAction }: Props) {
  return (
    <View testID="going-row" style={styles.row}>
      <View style={styles.going}>
        <GoingLine count={goingCount} />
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

const styles = StyleSheet.create({
  row: { minHeight: 24, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  going: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
});
