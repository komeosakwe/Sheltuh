import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { cardState, cardTitle, cardWhereLabel, datesLabel, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { cardPrice, cardWhen, feedGoingCount, goingLabel, rowAccessibilityLabel } from "./card-labels";
import { CategoryTag } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { factColor } from "./fact-tone";
import { GoingLine, hasGoingLine } from "./GoingLine";
import { useLargeText } from "./large-text";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  now: Date;
  onPress: () => void;
  /** No divider under the list's last row. */
  last?: boolean;
  /**
   * A control beside the link, its sibling (Saved's SaveButton, §5.6): centred on the photo, the divider under both,
   * the link's pressed fill stopping 8 before it.
   */
  trailing?: ReactNode;
  /** In place of a tile (large text): an upcoming event's going line, last. */
  withGoing?: boolean;
}

/**
 * A list row (docs/design/app-fan-b1.md §5.6: search results, a host's events, Coming up): an 80pt photo, then
 * when, the title, where and the all-inclusive price, or a "Sold out" / "Ended" tag, then "3 cities" for
 * an event with other dates (one row for them all, under the name they share). One link, one label.
 */
export function EventRow({ event, imageUri, now, onPress, last = false, trailing, withGoing = false }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const large = useLargeText();
  const state = cardState(event, now);
  const price = cardPrice(event, now);
  const where = cardWhereLabel(event);
  const status = state === "ended" ? "Ended" : state === "sold-out" ? "Sold out" : null;
  const dates = datesLabel(event, now);
  const goingLine = withGoing && hasGoingLine(event, now);
  const going = goingLine ? feedGoingCount(event) : null;
  const divider = !last && { borderBottomWidth: 1, borderBottomColor: palette.surfaceBorder };
  const link = (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[rowAccessibilityLabel(event, now), going !== null ? goingLabel(going) : null].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => [styles.row, trailing ? styles.linkBeside : null, pressed && { backgroundColor: palette.hover }]}
    >
      <EventImage event={event} uri={imageUri} size={80} radius={radius.control} dimmed={status !== null} />
      <View style={styles.text}>
        <AppText variant="metaM" style={{ color: factColor(fanLook, palette) }}>
          {cardWhen(event, now)}
        </AppText>
        <AppText variant="itemTitle" numberOfLines={large ? 4 : 2}>
          {cardTitle(event)}
        </AppText>
        {where ? (
          <AppText variant="metaM" tone="muted" numberOfLines={large ? 2 : 1}>
            {where}
          </AppText>
        ) : null}
        {status || price || dates ? (
          <View style={styles.status}>
            {status ? (
              <CategoryTag label={status} tone="neutral" />
            ) : price ? (
              <AppText variant="metaM" style={{ color: factColor(fanLook, palette) }}>
                {price}
              </AppText>
            ) : null}
            {dates ? <CategoryTag label={dates} tone="neutral" /> : null}
          </View>
        ) : null}
        {goingLine ? <GoingLine count={going} /> : null}
      </View>
    </Pressable>
  );
  // The divider is on a wrapper, the column's width: the link's pressed fill overhangs it by 8 each side, the line doesn't.
  if (!trailing) return <View style={divider}>{link}</View>;
  return (
    <View style={[styles.withTrailing, divider]}>
      {link}
      <View style={styles.trailing}>{trailing}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The pressed fill reaches 8 past the column on each side, so it isn't flush with the text.
  row: {
    minHeight: 112,
    flexDirection: "row",
    alignItems: "flex-start",
    columnGap: space(2),
    paddingVertical: space(2),
    marginHorizontal: -space(1),
    paddingHorizontal: space(1),
  },
  text: { flex: 1, rowGap: 2 },
  withTrailing: { flexDirection: "row", alignItems: "flex-start" },
  // Its pressed fill stops 8 before the control beside it (the row's own 8 of padding, kept on the right).
  linkBeside: { flex: 1, marginRight: space(1) },
  // Centred on the 80pt photo: 16 + (80 − 48) / 2 from the row's top; its 48 target overhangs the column by 12.
  trailing: { marginTop: space(2) + (80 - 48) / 2, marginRight: -12 },
  status: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space(1), marginTop: 2 },
});
