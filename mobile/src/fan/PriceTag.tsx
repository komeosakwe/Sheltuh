import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import type { SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { cardPrice } from "./card-labels";
import { stateTags } from "./CategoryTag";
import { factColor } from "./fact-tone";

/** What the tag on an event's photo says: the all-inclusive price or Free, else Sold out or Ended; null for nothing. */
export function priceTagLabel(event: SheltuhEvent, now: Date): string | null {
  return cardPrice(event, now) ?? stateTags(event, now)[0] ?? null;
}

/** The feed card's black tag on the photo, its words in orange mono (`style` places it). Said in the card's own label. */
export function PriceTag({ label, style }: { label: string; style: StyleProp<ViewStyle> }) {
  const palette = usePalette();
  const fanLook = useFanLook();
  return (
    <View testID="card-price" style={[photoTag, style]}>
      <AppText variant="fMono" numberOfLines={1} style={{ color: factColor(fanLook, palette) }}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: { backgroundColor: "#000000", borderRadius: 4, paddingHorizontal: space(1), paddingVertical: space(0.5) },
});

/** A black tag on a photo. */
export const photoTag = styles.tag;
