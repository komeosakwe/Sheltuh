import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { space, type } from "~/theme/tokens";
import { usePalette } from "~/theme/palette";
import { AppText } from "~/ui/AppText";
import { RangeSlider } from "~/ui/RangeSlider";
import { PRICE_OPEN_STOP, priceAtStop, priceLabel, pricesMayMeetAt, stopLabel, stopOfPrice, type PriceFilter } from "./filters";

const NAMES = { low: "Minimum price", high: "Maximum price" } as const;

/** The most the stops' words grow: at 2 they still fit a 320 phone on two rows. */
const MAX_SCALE = 2;
/** IBM Plex Mono's width a character, as a share of its size. */
const MONO = 0.6;

/**
 * Whether the stops' words fit on one row `width` wide: the last two are the closest, "A$100" centred at three quarters
 * of the track and "A$100+" flush right, with at least 4 between them.
 */
export function stopsFit(width: number, scale: number): boolean {
  const character = type.fMono.fontSize * MONO * scale;
  const endOf100 = 12 + (width - 24) * 0.75 + 2.5 * character;
  return width - 6 * character - endOf100 >= 4;
}

/**
 * App v8's stepped `Price range`: the chosen range written above ("A$20 – A$50", "Any price"), a two-handle slider
 * on Free, A$20, A$50, A$100 and A$100+ (the buyer's all-inclusive price), and each stop's words under its place,
 * white inside the chosen range; every second one a row lower where they
 * don't fit side by side (large text). The handles say their own values to screen readers, so the words are hidden from
 * them.
 */
export function PriceRange({ value, onChange }: { value: PriceFilter; onChange: (price: PriceFilter) => void }) {
  const palette = usePalette();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const scale = Math.min(fontScale, MAX_SCALE);
  const row = type.fMono.lineHeight * scale;
  const staggered = width > 0 && !stopsFit(width, scale);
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
      <View
        testID="price-stops"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width + 24)}
        style={[styles.stops, staggered && { height: 2 * row + space(1) }]}
        accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      >
        {stops.map((stop) => (
          <View key={stop} style={[styles.stop, stop === 0 ? styles.first : stop === PRICE_OPEN_STOP ? styles.last : { left: `${(stop / PRICE_OPEN_STOP) * 100}%` }, staggered && stop % 2 === 1 && { top: row }]}>
            <AppText variant="fMono" maxFontSizeMultiplier={MAX_SCALE} style={{ color: stop >= low && stop <= high && !(low === 0 && high === PRICE_OPEN_STOP) ? palette.foreground : palette.muted }}>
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
