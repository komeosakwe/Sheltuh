import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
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
  /** The event page's host row: "Host · {suburb}" and the outline S Follow. */
  onEventPage?: boolean;
}

/**
 * The feed item's host row (docs/design/app-fan-b1.md §5.5): a link to the host's page (32pt logo, name, the
 * event's suburb; never a distance) and, beside it as a sibling, the text Follow. At large text the row wraps:
 * Follow goes under the name.
 */
export function HostRow({ organiserId, name, suburb, logoUri, onOpen, onAction, onEventPage = false }: Props) {
  const palette = usePalette();
  const large = useLargeText();
  // The event page's row (App v8 `App / Host row`): "Host · Coburg North" under the name, and the S Follow button.
  const place = onEventPage ? ["Host", suburb.trim()].filter(Boolean).join(" · ") : suburb.trim();
  return (
    <View style={[styles.row, large && styles.wrap]}>
      <Pressable
        accessibilityRole="link"
        // On the event page the row says what the host is to it (the name stays first-heard after "Hosted by").
        accessibilityLabel={onEventPage ? `Hosted by ${name}` : name}
        accessibilityHint="Opens their host page"
        hitSlop={{ top: 8, bottom: 8 }}
        onPress={() => {
          onAction?.();
          onOpen();
        }}
        style={({ pressed }) => [styles.link, large && styles.linkFull, pressed && { backgroundColor: palette.hover }]}
      >
        <HostLogo name={name} uri={logoUri} size={32} />
        <View style={styles.text}>
          <AppText variant="fBodySStrong" numberOfLines={large ? 2 : 1}>
            {name}
          </AppText>
          {place ? (
            <AppText variant="fMono" tone="muted" numberOfLines={large ? 2 : 1}>
              {place}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      <View style={[styles.follow, large && styles.followUnder]}>
        <FollowButton variant={onEventPage ? "small" : "text"} organiserId={organiserId} hostName={name} onPress={onAction} />
      </View>
    </View>
  );
}

// App v8's `Feed post` organiser row: a 32 avatar, 8 to the name over the suburb (mono), Follow at the right.
const styles = StyleSheet.create({
  row: { minHeight: 32, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  wrap: { flexWrap: "wrap" },
  link: {
    flex: 1,
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
    borderRadius: radius.control,
  },
  linkFull: { flexBasis: "100%" },
  text: { flex: 1 },
  follow: { flexShrink: 0 },
  // Under the name at large text: lined up with the name (32 avatar + 8).
  followUnder: { marginLeft: 40 },
});
