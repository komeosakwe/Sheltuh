import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { HostLogo } from "./HostLogo";

interface Props {
  name: string;
  logoUri: string | undefined;
  onPress: () => void;
}

/**
 * "Hosted by {name}" (docs/design/app-fan-b1.md §6.3 item 4): the host's logo, the two lines and a chevron, one
 * link to their page.
 */
export function HostedBy({ name, logoUri, onPress }: Props) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Hosted by ${name}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.hover }]}
    >
      <HostLogo name={name} uri={logoUri} size={40} />
      <View style={styles.text}>
        <AppText variant="metaS" tone="muted">
          Hosted by
        </AppText>
        <AppText variant="itemTitle">{name}</AppText>
      </View>
      <Icon name="chevronRight" color={palette.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The pressed fill reaches 8 past the column on each side, as EventRow's.
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1.5),
    marginHorizontal: -space(1),
    paddingHorizontal: space(1),
    paddingVertical: space(1),
  },
  text: { flex: 1 },
});
