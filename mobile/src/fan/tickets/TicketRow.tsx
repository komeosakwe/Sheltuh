import { Pressable, StyleSheet, View } from "react-native";
import { assignPoster, type MyTicketItem } from "~/shared";
import { usePalette } from "~/theme/palette";
import { brand, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { EventImage } from "../EventImage";
import { useLargeText } from "../large-text";
import { cardWhenLine, ROW_HINT, rowLabel, rowStatus, venueLine } from "./ticket-words";

interface Props {
  item: MyTicketItem;
  imageUri: string | undefined;
  onPress: () => void;
  last?: boolean;
}

/**
 * A Tickets row, as App v8's `App / Row / 4` (F1's tickets list): one link on a #1A1A1A card (radius 8, 16 in), a
 * 72 cover, then in mono the date (orange), the title, the venue and the tickets' status (muted; orange while one waits to be accepted),
 * and a chevron. Past events dim their cover.
 */
export function TicketRow({ item, imageUri, onPress, last = false }: Props) {
  const palette = usePalette();
  const large = useLargeText();
  const past = item.section === "past";
  const status = rowStatus(item);
  const venue = venueLine(item);
  const listed = item.eventListed && Boolean(item.eventStartsAt);
  const poster = assignPoster(item.eventSlug ?? item.eventTitle);
  const live = listed && !past;
  return (
    <View style={!last && styles.gap}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={rowLabel(item)}
        accessibilityHint={ROW_HINT}
        onPress={onPress}
        style={({ pressed }) => [styles.row, { backgroundColor: pressed ? palette.surfaceBorder : palette.surface }]}
      >
        <EventImage
          event={{ poster, imageFocus: item.imageFocus }}
          uri={item.eventListed ? imageUri : undefined}
          size={72}
          radius={radius.control}
          dimmed={past || !item.eventListed}
        />
        <View style={styles.text}>
          <AppText variant="fMono" style={{ color: live ? brand.signal : palette.muted }}>
            {cardWhenLine(item)}
          </AppText>
          <AppText variant="fBodySStrong" numberOfLines={large ? 4 : 2}>
            {item.eventTitle}
          </AppText>
          {venue ? (
            <AppText variant="fMono" tone="muted" numberOfLines={large ? 3 : 2}>
              {venue}
            </AppText>
          ) : null}
          <AppText variant="fMono" style={{ color: status.tone === "foreground" ? palette.foreground : live && status.action ? brand.signal : palette.muted }}>
            {status.text}
          </AppText>
        </View>
        <Icon name="chevronRight" color={palette.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { marginBottom: space(2) },
  row: {
    minHeight: 104,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(2),
    padding: space(2),
    borderRadius: radius.control,
  },
  text: { flex: 1 },
});
