import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";

interface Props {
  title: string;
  detail?: string;
  onPress: () => void;
  last?: boolean;
  /** "link" goes somewhere (a chevron); "button" acts here (Sign out), with no chevron. */
  role?: "link" | "button";
}

/** A row of Me's: a title, an optional line under it, and a chevron when it goes somewhere. */
export function MenuRow({ title, detail, onPress, last = false, role = "link" }: Props) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole={role}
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
      {role === "link" ? <Icon name="chevronRight" color={palette.muted} /> : null}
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
