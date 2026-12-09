import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { FollowButton } from "./FollowButton";
import { HostLogo } from "./HostLogo";
import { useLargeText } from "./large-text";

interface Props {
  organiserId: string;
  name: string;
  suburb: string;
  logoUri: string | undefined;
  onOpen: () => void;
  /** Any tap on the row's controls (the item clears its last error). */
  onAction?: () => void;
}

/**
 * The feed item's host row (docs/design/app-fan-b1.md §5.5): a link to the host's page (32pt logo, name, the
 * event's suburb; never a distance) and, beside it as a sibling, the text Follow. At large text the row wraps:
 * Follow goes under the name.
 */
export function HostRow({ organiserId, name, suburb, logoUri, onOpen, onAction }: Props) {
  const palette = usePalette();
  const large = useLargeText();
  const place = suburb.trim();
  return (
    <View style={[styles.row, large && styles.wrap]}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={name}
        accessibilityHint="Opens their host page"
        onPress={() => {
          onAction?.();
          onOpen();
        }}
        style={({ pressed }) => [styles.link, large && styles.linkFull, pressed && { backgroundColor: palette.hover }]}
      >
        <HostLogo name={name} uri={logoUri} size={32} />
        <View style={styles.text}>
          <AppText variant="itemTitle" numberOfLines={large ? 2 : 1}>
            {name}
          </AppText>
          {place ? (
            <AppText variant="metaS" tone="muted" numberOfLines={large ? 2 : 1}>
              {place}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      <View style={[styles.follow, large && styles.followUnder]}>
        <FollowButton variant="text" organiserId={organiserId} hostName={name} onPress={onAction} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: TARGET_MIN, paddingHorizontal: space(1), flexDirection: "row", alignItems: "center", columnGap: space(1.5) },
  wrap: { flexWrap: "wrap" },
  // The pressed fill reaches 8 past the logo on the left.
  link: {
    flex: 1,
    minHeight: TARGET_MIN,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1.5),
    marginLeft: -space(1),
    paddingLeft: space(1),
    borderRadius: radius.control,
  },
  linkFull: { flexBasis: "100%" },
  text: { flex: 1 },
  // The 48 target overhangs by 12, so the word lines up with the image's right edge.
  follow: { flexShrink: 0, marginRight: -space(1.5) },
  // Under the name at large text: the word (not its target) lines up with the name (32 logo + 12 gap − 12 padding).
  followUnder: { marginLeft: 32 },
});
