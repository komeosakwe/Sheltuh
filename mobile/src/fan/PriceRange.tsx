import { StyleSheet, View } from "react-native";
import { space } from "~/theme/tokens";
import { usePalette } from "~/theme/palette";
import { AppText } from "~/ui/AppText";
import { RangeSlider } from "~/ui/RangeSlider";
import { PRICE_OPEN_STOP, priceAtStop, priceLabel, pricesMayMeetAt, stopLabel, stopOfPrice, type PriceFilter } from "./filters";

const NAMES = { low: "Minimum price", high: "Maximum price" } as const;

/**
 * App v8's stepped `Price range`: the chosen range written above ("A$20 – A$50", "Any price"), a two-handle slider
 * on Free, A$20, A$50, A$100 and A$100+ (the buyer's all-inclusive price), and each stop's words under its place,
 * white inside the chosen range. The handles say their own values to screen readers, so the words are hidden from
 * them.
 */
export function PriceRange({ value, onChange }: { value: PriceFilter; onChange: (price: PriceFilter) => void }) {
  const palette = usePalette();
  const low = stopOfPrice(value.minCents);
  const high = stopOfPrice(value.maxCents);
  const stops = Array.from({ length: PRICE_OPEN_STOP + 1 }, (_, index) => index);
  return (
    <View>
      <AppText variant="fBodySStrong" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {priceLabel(value) ?? "Any price"}
      </AppText>
      <View style={styles.slider}>
      <RangeSlider
        count={PRICE_OPEN_STOP + 1}
        low={low}
        high={high}
        mayMeet={pricesMayMeetAt}
        names={NAMES}
        valueText={stopLabel}
        onChange={(range) => onChange({ minCents: priceAtStop(range.low) ?? 0, maxCents: priceAtStop(range.high) })}
      />
      </View>
      {/* Each stop's words under its place on the track (12 in at each end): the ends flush, the rest centred on it. */}
      <View style={styles.stops} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {stops.map((stop) => (
          <View key={stop} style={[styles.stop, stop === 0 ? styles.first : stop === PRICE_OPEN_STOP ? styles.last : { left: `${(stop / PRICE_OPEN_STOP) * 100}%` }]}>
            <AppText variant="fMono" style={{ color: stop >= low && stop <= high && !(low === 0 && high === PRICE_OPEN_STOP) ? palette.foreground : palette.muted }}>
              {stopLabel(stop)}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slider: { marginTop: -7, marginBottom: -3 },
  stops: { height: space(3), marginHorizontal: 12 },
  stop: { position: "absolute", width: 80, marginLeft: -40, alignItems: "center" },
  first: { left: -12, marginLeft: 0, alignItems: "flex-start" },
  last: { right: -12, marginLeft: 0, alignItems: "flex-end" },
});
