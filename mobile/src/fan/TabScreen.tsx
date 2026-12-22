import type { ReactElement, ReactNode } from "react";
import { ScrollView, StyleSheet, View, type RefreshControlProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { topBarTop } from "~/ui/Screen";
import { useTabBarSpace } from "~/ui/TabBar";

/**
 * A tab screen that isn't a feed (Me, Post): its h1 (App v8's Mobile/H2, as Saved's, 50 from the top), then its
 * content, in the column, clear of the floating tab bar; `refreshControl` for a pull.
 */
export function TabScreen({
  title,
  action,
  refreshControl,
  testID,
  children,
}: {
  title: string;
  /** At the right of the title (Me's ⋯). */
  action?: ReactNode;
  refreshControl?: ReactElement<RefreshControlProps>;
  testID?: string;
  children: ReactNode;
}) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const tabBarSpace = useTabBarSpace();
  return (
    <ScrollView
      style={{ backgroundColor: palette.background }}
      refreshControl={refreshControl}
      testID={testID}
      contentContainerStyle={[
        { paddingTop: topBarTop(insets.top) + 2, paddingBottom: tabBarSpace, paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right },
      ]}
    >
      <View style={styles.column}>
        <View style={styles.head}>
          <AppText variant="fH2" accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>
            {title}
          </AppText>
          {action}
        </View>
        {children}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  column: { width: "100%", maxWidth: 560, alignSelf: "center", rowGap: space(3) },
  head: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  title: { flex: 1 },
});
