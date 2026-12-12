import { Pressable, StyleSheet, View } from "react-native";
import { cardState, cardWhereLabel, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { cardAccessibilityLabel, cardPrice, cardWhen } from "./card-labels";
import { EventTags } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { factColor } from "./fact-tone";
import { useLargeText } from "./large-text";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  now: Date;
  onPress: () => void;
}

/**
 * The feed's card (docs/design/app-fan-b1.md §5.5): the photo 2:1, the tags, the title with its all-inclusive
 * price, when and where. One link, one label (with the going count the action row shows). The host row above and
 * the actions below are its siblings (FeedItem), never inside it.
 */
export function EventCard({ event, imageUri, now, onPress }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const large = useLargeText();
  const price = cardPrice(event, now);
  const where = cardWhereLabel(event);
  const state = cardState(event, now);
  const priceText = price ? (
    <AppText variant="label" style={[styles.price, { color: factColor(fanLook, palette) }, large && styles.priceAlone]}>
      {price}
    </AppText>
  ) : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardAccessibilityLabel(event, now)}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: palette.hover }]}
    >
      <EventImage event={event} uri={imageUri} aspect={2} radius={radius.card} dimmed={state === "sold-out" || state === "ended"} />
      <View style={styles.tags}>
        <EventTags event={event} now={now} />
      </View>
      <View style={styles.titleRow}>
        <AppText variant="heading" numberOfLines={large ? 4 : 2} style={styles.title}>
          {event.title}
        </AppText>
        {large ? null : priceText}
      </View>
      <AppText variant="metaM" numberOfLines={large ? 2 : 1} style={styles.when}>
        {cardWhen(event, now)}
      </AppText>
      {where ? (
        <AppText variant="metaM" tone="muted" numberOfLines={large ? 2 : 1}>
          {where}
        </AppText>
      ) : null}
      {large ? priceText : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { padding: space(1), borderRadius: radius.card },
  tags: { marginTop: space(1.5) },
  titleRow: { flexDirection: "row", alignItems: "flex-start", columnGap: space(1.5), marginTop: space(1) },
  title: { flex: 1 },
  // Lined up with the title's first line (26 tall against the price's 20).
  price: { flexShrink: 0, marginTop: 3 },
  priceAlone: { marginTop: space(0.5) },
  when: { marginTop: space(0.5) },
});
