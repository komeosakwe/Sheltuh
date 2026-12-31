import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { RANGE_SLIDER_END_INSET, RangeSlider } from "~/ui/RangeSlider";
import { PRICE_OPEN_STOP, priceAtStop, pricesMayMeetAt, stopLabel, stopOfPrice, type PriceFilter } from "./filters";

const NAMES = { low: "Minimum price", high: "Maximum price" } as const;

/**
 * The Price sheet's range (Figma A7, docs/design/app-fan-b1.md §6.2): a two-thumb slider from Free to "A$100+" in
 * A$5 stops, on the buyer's all-inclusive price, with its two ends written under it. The thumbs say their own
 * values to screen readers, so the end words are hidden from them.
 */
export function PriceRange({ value, onChange }: { value: PriceFilter; onChange: (price: PriceFilter) => void }) {
  return (
    <View style={styles.range}>
      <RangeSlider
        count={PRICE_OPEN_STOP + 1}
        low={stopOfPrice(value.minCents)}
        high={stopOfPrice(value.maxCents)}
        mayMeet={pricesMayMeetAt}
        names={NAMES}
        valueText={stopLabel}
        onChange={({ low, high }) => onChange({ minCents: priceAtStop(low) ?? 0, maxCents: priceAtStop(high) })}
      />
      <View style={styles.ends} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <AppText variant="metaM" tone="muted">
          {stopLabel(0)}
        </AppText>
        <AppText variant="metaM" tone="muted">
          {stopLabel(PRICE_OPEN_STOP)}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  range: { rowGap: space(1) },
  ends: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: space(2), paddingHorizontal: RANGE_SLIDER_END_INSET },
});
