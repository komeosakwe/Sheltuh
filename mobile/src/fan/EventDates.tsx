import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { formatDayWithYear, formatEventTime, placeName, zoneSuffix, type EventGroupDate, type SheltuhEvent } from "~/shared";
import { usePalette } from "~/theme/palette";
import { space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { CategoryTag } from "./CategoryTag";
import { useLargeText } from "./large-text";

/** This many dates show straight away; past one more than that, the rest are behind "7 more dates" (as the web's). */
export const EVENT_DATES_SHOWN = 5;

/**
 * "Choose a date" on the page of an event with several (the web's components/events/EventDates.tsx): every date and
 * place, soonest first, each opening its own page, since each has its own tickets. The one on screen is marked, and
 * opens nothing. Nothing for an event with one date, or until its page has been read (lists don't carry the dates).
 */
export function EventDates({ event, now, onDate }: { event: SheltuhEvent; now: Date; onDate: (slug: string) => void }) {
  const palette = usePalette();
  const [opened, setOpened] = useState(false);
  const dates = event.group?.dates ?? [];
  if (dates.length < 2) return null;
  // One date alone is never hidden: its row takes no more room than the button would. Nor is the one on screen.
  const foldable = dates.length > EVENT_DATES_SHOWN + 1 && !dates.slice(EVENT_DATES_SHOWN).some((date) => date.eventId === event.id);
  const shown = foldable && !opened ? dates.slice(0, EVENT_DATES_SHOWN) : dates;
  return (
    <View testID="event-dates">
      <AppText variant="fTitleAbout" accessibilityRole="header" style={styles.heading}>
        Choose a date
      </AppText>
      <View style={[styles.list, { borderTopColor: palette.surfaceBorder }]}>
        {shown.map((date) => (
          <DateRow key={date.eventId} date={date} current={date.eventId === event.id} now={now} onPress={() => onDate(date.slug)} />
        ))}
      </View>
      {foldable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: opened }}
          onPress={() => setOpened(!opened)}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <AppText variant="fBodyS" style={styles.underline}>
            {opened ? "Fewer dates" : `${dates.length - EVENT_DATES_SHOWN} more dates`}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** One date: when over where (mono), and "This date", "Ended" or "Sold out". */
function DateRow({ date, current, now, onPress }: { date: EventGroupDate; current: boolean; now: Date; onPress: () => void }) {
  const palette = usePalette();
  const large = useLargeText();
  // "Perth time", only where the clock differs from Melbourne's.
  const zone = zoneSuffix(date.timeZone, date.state, date.startsAt).trim();
  const when = [`${formatDayWithYear(date.startsAt, now, date.timeZone)}, ${formatEventTime(date.startsAt, date.timeZone)}`, zone].filter(Boolean).join(" ");
  const where = [date.venueName.trim(), placeName(date.suburb, date.state)].filter(Boolean).join(", ");
  // Only the date on screen is listed once it's over, unless the page was read before another ended.
  const status = Date.parse(date.endsAt) <= now.getTime() ? "Ended" : date.soldOut ? "Sold out" : null;
  const label = [when, where, status, current ? "This date" : null].filter(Boolean).join(", ");
  const words = (
    <>
      <View style={[styles.words, large && styles.wordsFull]}>
        <AppText variant="fMono">{when}</AppText>
        {where ? (
          <AppText variant="fMonoRegular" tone="muted">
            {where}
          </AppText>
        ) : null}
      </View>
      {status ? <CategoryTag label={status} tone="neutral" /> : null}
      {current ? <AppText variant="fBodySStrong">This date</AppText> : <Icon name="chevronRow" size={20} color={palette.muted} />}
    </>
  );
  const divider = { borderBottomColor: palette.surfaceBorder };
  if (current) {
    return (
      <View accessible accessibilityLabel={label} accessibilityState={{ selected: true }} style={[styles.row, large && styles.wrap, divider, { backgroundColor: palette.surface }]}>
        {words}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, large && styles.wrap, divider, pressed && { backgroundColor: palette.hover }]}
    >
      {words}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: space(1) },
  list: { borderTopWidth: 1 },
  row: { minHeight: TARGET_MIN, flexDirection: "row", alignItems: "center", columnGap: space(1), paddingHorizontal: space(1), paddingVertical: space(1), borderBottomWidth: 1 },
  words: { flex: 1, rowGap: 2 },
  // At large text the status goes under the words, which keep the whole width.
  wrap: { flexWrap: "wrap", rowGap: space(1) },
  wordsFull: { flexBasis: "100%" },
  more: { minHeight: TARGET_MIN, alignSelf: "flex-start", justifyContent: "center", paddingHorizontal: space(1) },
  underline: { textDecorationLine: "underline" },
  pressed: { opacity: 0.6 },
});
