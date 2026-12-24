import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { figma, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon, type IconName } from "~/ui/Icon";

interface Props {
  title: string;
  onPress: () => void;
  /** "link" goes somewhere; "button" acts here (Log out). */
  role?: "link" | "button";
  /** A value in mono before the chevron (F5's email, F6's count, HO5's "Under review"), said after the title. */
  badge?: string;
  /** A 20pt icon at the left. */
  icon?: IconName;
  /** Said after the row's name ("Opens a web page in the app"). */
  hint?: string;
}

/**
 * App v8's `App / Menu row` (F1b, F5, F6, F8, U3): 54 tall (57 with a badge), a 20 icon, the title (Body/M) and a 16
 * chevron, over a 1pt line. Stacked with no gap in a sheet; 8 apart on a page (MenuRows).
 */
export function MenuRow({ title, onPress, role = "link", badge, icon, hint }: Props) {
  const palette = usePalette();
  // The line is on a wrapper, the column's width: the row's pressed fill overhangs it by 8 each side, the line doesn't.
  return (
    <View style={styles.line}>
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={[title, badge].filter(Boolean).join(", ")}
        accessibilityHint={hint}
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.hover }]}
      >
        {icon ? <Icon name={icon} size={20} color={palette.foreground} /> : null}
        <AppText variant="fBodyM" style={[styles.title, badge ? null : styles.wraps]}>
          {title}
        </AppText>
        {badge ? (
          <View style={styles.badge}>
            <AppText variant="fMono" numberOfLines={1}>
              {badge}
            </AppText>
          </View>
        ) : null}
        <Icon name="chevronRow" size={16} color={palette.muted} />
      </Pressable>
    </View>
  );
}

/** A page's rows, 8 apart (F5, F6, F8). */
export function MenuRows({ children }: { children: ReactNode }) {
  return <View style={styles.rows}>{children}</View>;
}

const styles = StyleSheet.create({
  rows: { rowGap: space(1) },
  line: { borderBottomWidth: 1, borderBottomColor: figma.line },
  row: { minHeight: 53, paddingVertical: space(2), flexDirection: "row", alignItems: "center", columnGap: space(2), marginHorizontal: -space(1), paddingHorizontal: space(1) },
  title: { flexGrow: 1, flexShrink: 0 },
  // With no badge to shorten, a long title wraps before the chevron.
  wraps: { flexShrink: 1 },
  // A long email shortens, never the title.
  badge: { flexShrink: 1, minHeight: 24, justifyContent: "center", paddingHorizontal: space(1), borderRadius: 4, backgroundColor: figma.line },
});
