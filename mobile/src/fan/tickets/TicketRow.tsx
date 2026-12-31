import { Pressable, StyleSheet, View } from "react-native";
import { assignPoster, type MyTicketItem } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { EventImage } from "../EventImage";
import { factColor } from "../fact-tone";
import { useLargeText } from "../large-text";
import { ROW_HINT, rowLabel, rowStatus, venueLine, whenLine } from "./ticket-words";

interface Props {
  item: MyTicketItem;
  imageUri: string | undefined;
  onPress: () => void;
  last?: boolean;
}

/**
 * A Tickets row (docs/design/app-fan-b4.md §5.10): fan 5.6's EventRow anatomy as one link, an 80pt photo (dimmed
 * when past), when, the title, the venue and the ticket's status, and a chevron.
 */
export function TicketRow({ item, imageUri, onPress, last = false }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const large = useLargeText();
  const past = item.section === "past";
  const status = rowStatus(item);
  const venue = venueLine(item);
  const listed = item.eventListed && Boolean(item.eventStartsAt);
  const poster = assignPoster(item.eventSlug ?? item.eventTitle);
  return (
    <View style={!last && { borderBottomWidth: 1, borderBottomColor: palette.surfaceBorder }}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={rowLabel(item)}
        accessibilityHint={ROW_HINT}
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: palette.hover }]}
      >
        <EventImage
          event={{ poster, imageFocus: item.imageFocus }}
          uri={item.eventListed ? imageUri : undefined}
          size={80}
          radius={radius.control}
          dimmed={past || !item.eventListed}
        />
        <View style={styles.text}>
          <AppText variant="metaM" style={{ color: listed && !past ? factColor(fanLook, palette) : palette.muted }}>
            {whenLine(item)}
          </AppText>
          <AppText variant="itemTitle" numberOfLines={large ? 4 : 2}>
            {item.eventTitle}
          </AppText>
          {venue ? (
            <AppText variant="metaM" tone="muted" numberOfLines={large ? 2 : 1}>
              {venue}
            </AppText>
          ) : null}
          <AppText variant="metaS" tone={status.tone}>
            {status.text}
          </AppText>
        </View>
        <View style={styles.chevron}>
          <Icon name="chevronRight" color={palette.muted} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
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
  chevron: { alignSelf: "center" },
});
