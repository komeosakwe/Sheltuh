import { Pressable, StyleSheet, View } from "react-native";
import { cardState, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { cardAccessibilityLabel, cardPrice } from "./card-labels";
import { stateTags } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { factColor } from "./fact-tone";
import { feedMetaLine } from "./figma-labels";
import { useLargeText } from "./large-text";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  now: Date;
  onPress: () => void;
}

/**
 * App v8's `Feed post` body: the photo (342 × 184 at 390, radius 8), then the title (the Figma's display face, in
 * Instrument Sans: Bootzy isn't licensed for the app) with the all-inclusive price at its right in orange mono, and
 * the mono "when · venue" line under them. One link, one label (with the going count the action row shows). The
 * organiser row above and the actions below are its siblings (FeedItem), never inside it.
 */
export function EventCard({ event, imageUri, now, onPress }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const large = useLargeText();
  const price = cardPrice(event, now) ?? stateTags(event, now)[0] ?? null;
  const state = cardState(event, now);
  const priceText = price ? (
    <AppText variant="fMono" style={[styles.price, { color: factColor(fanLook, palette) }]}>
      {price}
    </AppText>
  ) : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardAccessibilityLabel(event, now)}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
    >
      <EventImage event={event} uri={imageUri} aspect={PHOTO_ASPECT} radius={radius.control} dimmed={state === "sold-out" || state === "ended"} />
      <View>
        <View style={[styles.titleRow, large && styles.titleWrap]}>
          <AppText variant="fDisplayS" numberOfLines={large ? 4 : 1} style={styles.title}>
            {event.title}
          </AppText>
          {priceText}
        </View>
        <AppText variant="fMono" tone="muted" numberOfLines={large ? 3 : 1}>
          {feedMetaLine(event, now)}
        </AppText>
      </View>
    </Pressable>
  );
}

/** The photo's shape at 390: 342 × 184. */
const PHOTO_ASPECT = 342 / 184;

const styles = StyleSheet.create({
  card: { rowGap: space(1) },
  titleRow: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  titleWrap: { flexWrap: "wrap" },
  title: { flex: 1 },
  price: { flexShrink: 0 },
});
