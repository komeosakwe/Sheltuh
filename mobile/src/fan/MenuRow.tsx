import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon, type IconName } from "~/ui/Icon";

interface Props {
  title: string;
  detail?: string;
  onPress: () => void;
  last?: boolean;
  /** "link" goes somewhere (a chevron); "button" acts here (Sign out), with no chevron. */
  role?: "link" | "button";
  /** A short status in mono before the chevron (App v8 HO5's "Under review"), said after the title. */
  badge?: string;
  /** A 20pt icon at the left (App v8's menu and settings rows), the title then in regular weight. */
  icon?: IconName;
  /** A row to be careful with (Report this event): its icon and title in `danger`. */
  danger?: boolean;
}

/** A row of Me's: a title, an optional line under it, and a chevron when it goes somewhere. */
export function MenuRow({ title, detail, onPress, last = false, role = "link", badge, icon, danger = false }: Props) {
  const palette = usePalette();
  // The divider is on a wrapper, the column's width: the row's pressed fill overhangs it by 8 each side, the line doesn't.
  return (
    <View style={!last && { borderBottomWidth: 1, borderBottomColor: palette.surfaceBorder }}>
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={[title, badge, detail].filter(Boolean).join(", ")}
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.hover }]}
      >
        {icon ? <Icon name={icon} size={20} color={danger ? palette.danger : palette.foreground} /> : null}
        <View style={styles.text}>
          <AppText variant={icon ? "fBodyM" : "itemTitle"} tone={danger ? "danger" : undefined}>
            {title}
          </AppText>
          {detail ? (
            <AppText variant="bodyS" tone="muted">
              {detail}
            </AppText>
          ) : null}
        </View>
        {badge ? (
          <View style={[styles.badge, { backgroundColor: palette.hover }]}>
            <AppText variant="fMono">{badge}</AppText>
          </View>
        ) : null}
        {role === "link" ? <Icon name="chevronRight" color={palette.muted} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { paddingHorizontal: space(1), paddingVertical: 4, borderRadius: 6 },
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
