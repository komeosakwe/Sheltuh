import type { ReactElement, ReactNode } from "react";
import { ScrollView, StyleSheet, View, type RefreshControlProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";

/** A tab screen that isn't a feed (Me, Post): its h1, then its content, in the column; `refreshControl` for a pull. */
export function TabScreen({
  title,
  refreshControl,
  testID,
  children,
}: {
  title: string;
  refreshControl?: ReactElement<RefreshControlProps>;
  testID?: string;
  children: ReactNode;
}) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: palette.background }}
      refreshControl={refreshControl}
      testID={testID}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + space(1), paddingLeft: space(2) + insets.left, paddingRight: space(2) + insets.right },
      ]}
    >
      <View style={styles.column}>
        <AppText variant="title" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
          {title}
        </AppText>
        {children}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: space(4) },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", rowGap: space(3) },
});
