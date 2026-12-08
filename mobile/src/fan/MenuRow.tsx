import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";

/** A row that goes somewhere (Me's): a title, an optional line under it, and a chevron. */
export function MenuRow({ title, detail, onPress, last = false }: { title: string; detail?: string; onPress: () => void; last?: boolean }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        !last && { borderBottomWidth: 1, borderBottomColor: palette.surfaceBorder },
        pressed && { backgroundColor: palette.hover },
      ]}
    >
      <View style={styles.text}>
        <AppText variant="itemTitle">{title}</AppText>
        {detail ? (
          <AppText variant="bodyS" tone="muted">
            {detail}
          </AppText>
        ) : null}
      </View>
      <Icon name="chevronRight" color={palette.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    paddingVertical: space(1.5),
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(2),
    marginHorizontal: -space(1),
    paddingHorizontal: space(1),
  },
  text: { flex: 1, rowGap: 2 },
});
