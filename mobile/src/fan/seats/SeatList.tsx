import { memo, useMemo, useState } from "react";
import Svg, { Path } from "react-native-svg";
import { FlatList, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { speakSeatLine, type FlatSeat, type TicketType } from "~/shared";
import { usePalette } from "~/theme/palette";
import { brand, radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Checkbox } from "~/ui/Checkbox";
import { Chip } from "~/ui/Chip";
import { Icon } from "~/ui/Icon";
import { availableCount, isSeatUnavailable, kindWords, tierPrice, type SeatModel, type SeatRowInfo, type SeatSectionInfo } from "./model";
import { WHEELCHAIR_PATHS } from "./draw";

/**
 * The List view (docs/design/seating.md §7): everything the map does, as 48pt checkboxes a screen reader, Switch
 * Control or a keyboard can use, with no dragging. Sections fold open; each row lists its seats by number. A seat's name
 * says where it is, what it is and its price ("Stalls, Row F, Seat 12, Premium, A$65.30 incl. booking fee"), or that
 * it's unavailable. At the 10-seat limit unchosen boxes stay enabled: a press says why nothing changed.
 */

/** A seat's name in the list (and its hint's words): where, what kind, which tier at what price, or unavailable. */
export function seatCheckboxLabel(seat: FlatSeat, tier: TicketType | undefined, unavailable: boolean): string {
  const where = speakSeatLine(seat);
  if (unavailable) return `${where}, unavailable`;
  const kind = seat.kind === "companion" ? ", companion seat" : "";
  const price = tier ? `, ${tier.name}, ${tierPrice(tier)}${tier.priceCents > 0 ? " incl. booking fee" : ""}` : "";
  return `${where}${kind}${price}`;
}

/** The row heading: "Row F", plus " · Premium · A$65.30" when the row is all one tier. */
export function rowHeading(row: SeatRowInfo, tierById: ReadonlyMap<string, TicketType>): string {
  const name = row.label ? `Row ${row.label}` : row.section;
  const ids = new Set(row.seats.map((seat) => seat.ticketTypeId));
  const [only] = [...ids];
  const tier = ids.size === 1 && only ? tierById.get(only) : undefined;
  return tier ? `${name} · ${tier.name} · ${tierPrice(tier)}` : name;
}

type Item =
  | { type: "section"; key: string; section: SeatSectionInfo; open: boolean; available: number }
  | { type: "row"; key: string; row: SeatRowInfo; seats: FlatSeat[] };

interface Props {
  model: SeatModel;
  unavailable: ReadonlySet<number>;
  selected: ReadonlySet<string>;
  onSeat: (seat: FlatSeat) => void;
}

export function SeatList({ model, unavailable, selected, onSeat }: Props) {
  const palette = usePalette();
  const [availableOnly, setAvailableOnly] = useState(true);
  const [tierFilter, setTierFilter] = useState<string | null>(null);
  // Folded open by default when there are 3 sections or fewer; otherwise the first, plus any holding your seats.
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(() => {
    if (model.sections.length <= 3) return new Set(model.sections.map((section) => section.id));
    const open = new Set<string>(model.sections[0] ? [model.sections[0].id] : []);
    for (const id of selected) {
      const seat = model.byId.get(id);
      if (seat) open.add(seat.sectionId);
    }
    return open;
  });

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const section of model.sections) {
      const open = openSections.has(section.id);
      out.push({ type: "section", key: `s:${section.id}`, section, open, available: availableCount(section.seats, unavailable, model.tierById) });
      if (!open) continue;
      for (const row of model.rows) {
        if (row.sectionId !== section.id) continue;
        const seats = row.seats.filter(
          (seat) =>
            (tierFilter === null || seat.ticketTypeId === tierFilter) &&
            // A chosen seat always shows, so it can be removed here.
            (!availableOnly || selected.has(seat.id) || !isSeatUnavailable(seat, unavailable, model.tierById)),
        );
        if (seats.length > 0) out.push({ type: "row", key: `r:${row.key}`, row, seats });
      }
    }
    return out;
  }, [model, openSections, unavailable, selected, availableOnly, tierFilter]);

  const toggleSection = (id: string) =>
    setOpenSections((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.key}
      extraData={selected}
      initialNumToRender={12}
      windowSize={7}
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <View style={[styles.toolbar, { borderBottomColor: palette.surfaceBorder }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Price">
            <Chip kind="option" label="All prices" selected={tierFilter === null} onPress={() => setTierFilter(null)} />
            {model.tiers.map((tier) => (
              <Chip key={tier.id} kind="option" label={`${tier.name} · ${tierPrice(tier)}`} selected={tierFilter === tier.id} onPress={() => setTierFilter(tier.id)} />
            ))}
          </ScrollView>
          <Checkbox label="Available seats only" checked={availableOnly} onChange={setAvailableOnly} />
        </View>
      }
      renderItem={({ item }) =>
        item.type === "section" ? (
          <SectionHeader section={item.section} open={item.open} available={item.available} tiers={model.tiers} onPress={() => toggleSection(item.section.id)} />
        ) : (
          <RowSeats row={item.row} seats={item.seats} model={model} unavailable={unavailable} selected={selected} onSeat={onSeat} />
        )
      }
    />
  );
}

function SectionHeader({
  section,
  open,
  available,
  tiers,
  onPress,
}: {
  section: SeatSectionInfo;
  open: boolean;
  available: number;
  tiers: TicketType[];
  onPress: () => void;
}) {
  const palette = usePalette();
  const sectionTiers = new Set(section.seats.map((seat) => seat.ticketTypeId));
  const cheapest = tiers.find((tier) => sectionTiers.has(tier.id));
  const summary = `${available} of ${section.seats.length} available${cheapest ? ` · from ${tierPrice(cheapest)}` : ""}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${section.label}, ${summary}`}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.section, { borderTopColor: palette.foreground }, pressed && { backgroundColor: palette.hover }]}
    >
      <View style={styles.grow}>
        <AppText variant="heading" accessibilityRole="header">
          {section.label}
        </AppText>
        <AppText variant="metaM" tone="muted">
          {summary}
        </AppText>
      </View>
      <View style={open ? styles.flip : undefined}>
        <Icon name="chevronDown" size={20} color={palette.foreground} />
      </View>
    </Pressable>
  );
}

/** The wheelchair pictogram or the companion "C" after a seat's number (its name says the kind in words). */
function KindMark({ kind, colour }: { kind: FlatSeat["kind"]; colour: string }) {
  if (kind === "companion") {
    return (
      <AppText variant="metaS" style={{ color: colour }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        C
      </AppText>
    );
  }
  return (
    <Svg width={12} height={12} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {WHEELCHAIR_PATHS.map((d) => (
        <Path key={d} d={d} fill="none" stroke={colour} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

const RowSeats = memo(function RowSeats({
  row,
  seats,
  model,
  unavailable,
  selected,
  onSeat,
}: {
  row: SeatRowInfo;
  seats: FlatSeat[];
  model: SeatModel;
  unavailable: ReadonlySet<number>;
  selected: ReadonlySet<string>;
  onSeat: (seat: FlatSeat) => void;
}) {
  const palette = usePalette();
  const mixedTiers = new Set(row.seats.map((seat) => seat.ticketTypeId)).size > 1;
  return (
    <View style={[styles.row, { borderTopColor: palette.surfaceBorder }]}>
      <AppText variant="label" tone="muted" style={styles.rowHeading}>
        {rowHeading(row, model.tierById)}
      </AppText>
      <View style={styles.grid}>
        {seats.map((seat) => {
          const tier = model.tierById.get(seat.ticketTypeId);
          const gone = isSeatUnavailable(seat, unavailable, model.tierById);
          const checked = selected.has(seat.id);
          const kind = kindWords(seat);
          return (
            <Pressable
              key={seat.id}
              testID={`seat-${seat.id}`}
              accessibilityRole="checkbox"
              accessibilityLabel={seatCheckboxLabel(seat, tier, gone && !checked)}
              accessibilityState={{ checked, disabled: gone && !checked }}
              disabled={gone && !checked}
              onPress={() => onSeat(seat)}
              style={({ pressed }) => [
                styles.seat,
                checked
                  ? { backgroundColor: brand.signal, borderColor: brand.signal }
                  : gone
                    ? { backgroundColor: palette.surface, borderColor: palette.surfaceBorder }
                    : { backgroundColor: palette.card, borderColor: palette.foreground },
                pressed && styles.pressed,
              ]}
            >
              <AppText
                variant="itemTitle"
                style={[
                  styles.number,
                  { color: checked ? brand.signalForeground : gone ? palette.muted : palette.foreground },
                  gone && !checked && styles.struck,
                ]}
              >
                {seat.seat}
              </AppText>
              {kind ? <KindMark kind={seat.kind} colour={checked ? brand.signalForeground : palette.muted} /> : null}
              {mixedTiers && tier && !gone ? (
                <AppText variant="metaS" style={{ color: checked ? brand.signalForeground : palette.muted }}>
                  {tierPrice(tier)}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  content: { paddingBottom: space(4) },
  toolbar: { paddingHorizontal: space(2), paddingVertical: space(1), rowGap: space(0.5), borderBottomWidth: 1 },
  chips: { columnGap: space(1), alignItems: "center", minHeight: TARGET_MIN },
  section: {
    minHeight: TARGET_MIN,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1.5),
    borderTopWidth: strokeControl,
    paddingHorizontal: space(2),
    paddingVertical: space(1.5),
  },
  flip: { transform: [{ rotate: "180deg" }] },
  grow: { flex: 1 },
  row: { borderTopWidth: 1, paddingHorizontal: space(2), paddingVertical: space(1.5), rowGap: space(1) },
  rowHeading: { textTransform: "none" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space(1) },
  seat: {
    minWidth: 56,
    minHeight: TARGET_MIN,
    borderRadius: radius.control,
    borderWidth: strokeControl,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space(1),
  },
  number: { fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
  pressed: { opacity: 0.8 },
});
