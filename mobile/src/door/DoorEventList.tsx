import { Pressable, StyleSheet, View } from "react-native";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { doorWhen, doorWhere, type DoorEvent, type DoorGroup } from "./picker";

interface Props {
  groups: DoorGroup[];
  onOpen: (event: DoorEvent) => void;
}

/** The picker's groups (On now, Today, Later), each a heading over its events. */
export function DoorEventList({ groups, onOpen }: Props) {
  return (
    <View style={styles.groups}>
      {groups.map((group) => (
        <View key={group.key} style={styles.group}>
          <AppText variant="heading" accessibilityRole="header">
            {group.title}
          </AppText>
          {group.data.map((event) => (
            <DoorEventRow key={event.eventId} event={event} onOpen={onOpen} />
          ))}
        </View>
      ))}
    </View>
  );
}

function DoorEventRow({ event, onOpen }: { event: DoorEvent; onOpen: (event: DoorEvent) => void }) {
  const palette = usePalette();
  const when = doorWhen(event);
  const where = doorWhere(event);
  const runBy = event.runBy === "sheltuh" ? "Sheltüh-run" : null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[event.title, when, where, runBy].filter(Boolean).join(". ")}
      accessibilityHint="Opens door check-in"
      onPress={() => onOpen(event)}
      style={({ pressed }) => [
        styles.row,
        { borderColor: palette.surfaceBorder, backgroundColor: pressed ? palette.surface : palette.card },
      ]}
    >
      <AppText variant="subheading">{event.title}</AppText>
      <AppText variant="bodyS" tone="muted">
        {when}
      </AppText>
      {where ? (
        <AppText variant="bodyS" tone="muted">
          {where}
        </AppText>
      ) : null}
      {runBy ? (
        <View style={[styles.tag, { borderColor: palette.foreground }]}>
          <AppText variant="label">{runBy}</AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  groups: { rowGap: space(4) },
  group: { rowGap: space(1.5) },
  row: {
    minHeight: TARGET_MIN,
    borderWidth: strokeControl,
    borderRadius: radius.card,
    padding: space(2),
    rowGap: space(0.5),
  },
  tag: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: space(1),
    marginTop: space(0.5),
  },
});
