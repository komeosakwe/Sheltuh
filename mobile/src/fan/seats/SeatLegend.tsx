import { useId, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, type PressableInstance } from "react-native";
import Svg, { Defs, Line, Path, Pattern, Rect } from "react-native-svg";
import type { SeatTreatment, TicketType } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Sheet } from "~/ui/Sheet";
import { MAP_COLOURS, WHEELCHAIR_PATHS } from "./draw";
import { feeLine } from "../ticket-panel";
import { tierPrice } from "./model";

/** A tier's swatch: its pattern on a rounded square, as the map draws it. */
export function TierSwatch({ treatment, size = 16 }: { treatment: SeatTreatment; size?: number }) {
  const id = `sw${useId().replace(/[^A-Za-z0-9]/g, "")}`;
  const fill =
    treatment === "outline" ? MAP_COLOURS.white : treatment === "solid" ? MAP_COLOURS.ink : `url(#${id})`;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {treatment === "dots" || treatment === "hatch" || treatment === "cross" ? (
        <Defs>
          <Pattern id={id} patternUnits="userSpaceOnUse" width={treatment === "dots" ? 6 : 5} height={treatment === "dots" ? 6 : 5} patternTransform={treatment === "dots" ? undefined : "rotate(45)"}>
            <Rect width={6} height={6} fill={MAP_COLOURS.white} />
            {treatment === "dots" ? <Rect x={2.25} y={2.25} width={1.5} height={1.5} fill={MAP_COLOURS.ink} /> : null}
            {treatment !== "dots" ? <Line x1={0} y1={0} x2={0} y2={5} stroke={MAP_COLOURS.ink} strokeWidth={treatment === "hatch" ? 1.5 : 1.25} /> : null}
            {treatment === "cross" ? <Line x1={0} y1={0} x2={5} y2={0} stroke={MAP_COLOURS.ink} strokeWidth={1.25} /> : null}
          </Pattern>
        </Defs>
      ) : null}
      <Rect x={1} y={1} width={22} height={22} rx={4} fill={fill} stroke={MAP_COLOURS.ink} strokeWidth={1.5} />
    </Svg>
  );
}

/** The state swatches: your seats, unavailable, wheelchair space, companion seat. */
function StateSwatch({ kind, size = 20 }: { kind: "selected" | "unavailable" | "wheelchair" | "companion"; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Rect
        x={1}
        y={1}
        width={22}
        height={22}
        rx={4}
        fill={kind === "selected" ? MAP_COLOURS.selected : kind === "unavailable" ? MAP_COLOURS.unavailableFill : MAP_COLOURS.white}
        stroke={kind === "unavailable" ? MAP_COLOURS.unavailableMark : MAP_COLOURS.ink}
        strokeWidth={kind === "selected" ? 2 : 1.5}
      />
      {kind === "selected" ? <Path d="M5 12L10 17L19 6.5" fill="none" stroke={MAP_COLOURS.ink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {kind === "unavailable" ? <Path d="M7 7L17 17M17 7L7 17" fill="none" stroke={MAP_COLOURS.unavailableMark} strokeWidth={2} strokeLinecap="round" /> : null}
      {kind === "wheelchair"
        ? WHEELCHAIR_PATHS.map((d) => <Path key={d} d={d} fill="none" stroke={MAP_COLOURS.ink} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />)
        : null}
      {kind === "companion" ? <Path d="M15.5 8.5A5 5 0 1 0 15.5 15.5" fill="none" stroke={MAP_COLOURS.ink} strokeWidth={2} strokeLinecap="round" /> : null}
    </Svg>
  );
}

interface Props {
  tiers: TicketType[];
  treatments: ReadonlyMap<string, SeatTreatment>;
  /** A mixed event: the key adds "General admission". */
  mixed: boolean;
}

/**
 * The legend (docs/design/seating.md §5.5): a strip of each seated tier's swatch, all-inclusive price and name, cheapest
 * first, then "Incl. booking fee" and Key, which opens the full legend (every tier with its fee note, and every state).
 */
export function SeatLegend({ tiers, treatments, mixed }: Props) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  const keyRef = useRef<PressableInstance>(null);
  return (
    <View style={[styles.strip, { borderBottomColor: palette.surfaceBorder }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stripContent}>
        {tiers.map((tier) => (
          <View
            key={tier.id}
            style={styles.item}
            accessible
            accessibilityLabel={`${tier.name}, ${tierPrice(tier)}${tier.priceCents > 0 ? " incl. booking fee" : ""}`}
          >
            <TierSwatch treatment={treatments.get(tier.id) ?? "outline"} />
            <AppText variant="itemTitle" style={styles.tabular}>
              {tierPrice(tier)}
            </AppText>
            <AppText variant="bodyS">{tier.name}</AppText>
          </View>
        ))}
        <AppText variant="metaS" tone="muted" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          Incl. booking fee
        </AppText>
        <Pressable
          ref={keyRef}
          accessibilityRole="button"
          accessibilityLabel="Key: prices and what the seats mean"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(true)}
          style={styles.keyButton}
          hitSlop={4}
        >
          <AppText variant="label" style={styles.underline}>
            Key
          </AppText>
        </Pressable>
      </ScrollView>
      <Sheet visible={open} title="Prices and key" onClose={() => setOpen(false)} returnFocusTo={keyRef}>
        <FullLegend tiers={tiers} treatments={treatments} mixed={mixed} />
      </Sheet>
    </View>
  );
}

/** Under a tier's name in the key: the fee inside its price (ticket-panel.ts feeLine, from lib/fees.ts), or why there's none. */
export function tierFeeLine(tier: TicketType): string {
  if (tier.priceCents === 0) return "Free";
  return feeLine(tier) ?? "No booking fee";
}

/** Every tier and every state (inside the Key sheet). */
export function FullLegend({ tiers, treatments, mixed }: Props) {
  const palette = usePalette();
  const row = [styles.row, { borderTopColor: palette.surfaceBorder }];
  return (
    <View>
      {tiers.map((tier) => (
        <View key={tier.id} style={row} accessible accessibilityLabel={`${tier.name}, ${tierPrice(tier)}. ${tierFeeLine(tier)}`}>
          <View style={styles.swatchCell}>
            <TierSwatch treatment={treatments.get(tier.id) ?? "outline"} size={20} />
          </View>
          <View style={styles.grow}>
            <AppText variant="itemTitle">{tier.name}</AppText>
            <AppText variant="metaS" tone="muted">
              {tierFeeLine(tier)}
            </AppText>
          </View>
          <AppText variant="itemTitle" style={styles.tabular}>
            {tierPrice(tier)}
          </AppText>
        </View>
      ))}
      {(
        [
          ["selected", "Your seats"],
          ["unavailable", "Unavailable"],
          ["wheelchair", "Wheelchair space"],
          ["companion", "Companion seat"],
        ] as const
      ).map(([kind, label]) => (
        <View key={kind} style={row} accessible accessibilityLabel={label}>
          <View style={styles.swatchCell}>
            <StateSwatch kind={kind} />
          </View>
          <AppText variant="body" style={styles.grow}>
            {label}
          </AppText>
        </View>
      ))}
      {mixed ? (
        <View style={row} accessible accessibilityLabel="General admission: standing, no seat">
          <View style={styles.swatchCell}>
            <View style={[styles.gaSwatch, { borderColor: palette.foreground }]} />
          </View>
          <AppText variant="body" style={styles.grow}>
            General admission: standing, no seat
          </AppText>
        </View>
      ) : null}
      <AppText variant="metaS" tone="muted" style={styles.footer}>
        Unavailable includes sold, held and reserved seats.
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { borderBottomWidth: 1 },
  stripContent: { alignItems: "center", columnGap: space(2), paddingHorizontal: space(2), minHeight: TARGET_MIN },
  item: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  tabular: { fontVariant: ["tabular-nums"] },
  keyButton: { minHeight: TARGET_MIN, justifyContent: "center", paddingHorizontal: space(0.5) },
  underline: { textDecorationLine: "underline" },
  row: { flexDirection: "row", alignItems: "center", columnGap: space(1.5), borderTopWidth: 1, paddingVertical: space(1) },
  swatchCell: { width: 24, alignItems: "center" },
  grow: { flex: 1 },
  gaSwatch: { width: 20, height: 20, borderRadius: 4, borderWidth: 1.5 },
  footer: { marginTop: space(1.5) },
});
