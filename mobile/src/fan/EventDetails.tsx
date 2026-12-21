import type { RefObject } from "react";
import { Pressable, StyleSheet, View, type HostInstance } from "react-native";
import { isUuid } from "~/api/ids";
import { categoryLabel, eventZone, formatEventPageLastEntry, hasEnded, type SheltuhEvent } from "~/shared";
import { brand, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { AboutText } from "./AboutText";
import { GOING_EMPTY_LABEL, goingLabel } from "./card-labels";
import { AvatarStack } from "./CardActions";
import { stateTags } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { whenLine } from "./figma-labels";
import { GoingButton } from "./GoingButton";
import { GoodToKnow, goodToKnowRows } from "./GoodToKnow";
import { HostRow } from "./HostRow";
import { LocationCard, venueLocation } from "./LocationSheet";
import { ticketsNote } from "./TicketList";
import type { ImGoing } from "./useImGoing";

interface Props {
  event: SheltuhEvent;
  /** The API client's assetUrl: same-origin paths only, anything else is dropped. */
  assetUrl: (path: string | undefined) => string | undefined;
  now: Date;
  /** "{n} going", or null for no line. */
  going: number | null;
  /** The account's own "I'm going" (App v8's Going button), when the page has one. */
  imGoing?: ImGoing;
  onHost: (organiserId: string) => void;
  /** A tap on who's going (its left side): "Are you going too?" (GoingPrompt), or sign in first. None once ended. */
  onGoingRow?: (opener: RefObject<HostInstance | null>) => void;
  /** The going row's left side, for focus to come back to. */
  goingRowRef?: RefObject<HostInstance | null>;
}

/**
 * The event page's content (App v8 E1), top to bottom as it's read: the photo (358 by 288 at a 390 width, radius 8),
 * then, 24 apart: the type (orange) beside when (mono) over the title; the host row; who's going; About; Location;
 * Good to know. The tickets are in the action bar's sheet (E3), not on the page. The going row is always there: the
 * count (or, with none to show, the empty stack and "Who’s going?") on the left, the Going button on the right.
 */
export function EventDetails({ event, assetUrl, now, going, imGoing, onHost, onGoingRow, goingRowRef }: Props) {
  const zone = eventZone(event.timeZone);
  const ended = hasEnded(event, now);
  const location = venueLocation(event);
  const hostId = event.organiserId && isUuid(event.organiserId) ? event.organiserId : null;
  const hostName = event.organiserName.trim();
  const description = event.description.trim();
  const tags = [categoryLabel(event), ...stateTags(event, now)].filter(Boolean).join(" · ");
  const when = whenLine(event, now);
  const note = ticketsNote(event, now);
  return (
    <>
      <EventImage event={event} uri={assetUrl(event.imageUrl)} aspect={358 / 288} radius={radius.control} dimmed={ended || event.soldOut === true} />
      <View style={styles.content}>
        <View style={styles.titleBlock}>
          <View style={styles.tagRow} accessible accessibilityLabel={[tags, when].filter(Boolean).join(", ")}>
            {tags ? (
              <AppText variant="fLabel" style={{ color: brand.signal }}>
                {tags}
              </AppText>
            ) : null}
            <AppText variant="fMono" tone="muted" style={styles.when}>
              {when}
            </AppText>
          </View>
          {/* App v8 sets the title in Bootzy (App/Display 32). */}
          <AppText variant="fDisplay" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
            {event.title}
          </AppText>
          {event.lastEntryAt ? (
            <AppText variant="fMono" tone="muted">
              {`Last entry ${formatEventPageLastEntry(event.lastEntryAt, event.startsAt, event.endsAt, zone)}`}
            </AppText>
          ) : null}
          {/* No sheet to open (ended, external, none on sale yet): said here instead. */}
          {note ? (
            <AppText variant="fMono" tone="muted">
              {note}
            </AppText>
          ) : null}
        </View>
        {hostId && hostName ? (
          <HostRow
            onEventPage
            organiserId={hostId}
            name={hostName}
            suburb={event.suburb}
            logoUri={assetUrl(event.organiserLogoThumbUrl)}
            onOpen={() => onHost(hostId)}
          />
        ) : null}
        {/* Always the row: with no count to show (fewer than 3, Who's going off, or not read yet) the feed card's empty
            stack and "Who’s going?". A tap on it (while the event's on) asks "Are you going too?". */}
        <View style={styles.goingRow}>
          {onGoingRow && !ended ? (
            <Pressable
              ref={goingRowRef}
              testID={going === null ? "going-empty" : "going-count"}
              style={({ pressed }) => [styles.going, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={going === null ? `${GOING_EMPTY_LABEL} Are you going too?` : `${goingLabel(going)}. Are you going too?`}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => goingRowRef && onGoingRow(goingRowRef)}
            >
              <GoingLine going={going} />
            </Pressable>
          ) : going !== null ? (
            <View style={styles.going} accessible accessibilityLabel={goingLabel(going)}>
              <GoingLine going={going} />
            </View>
          ) : (
            <View testID="going-empty" style={styles.going} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <GoingLine going={null} />
            </View>
          )}
          {imGoing?.shown ? <GoingButton going={imGoing.going} busy={imGoing.busy} title={event.title} onPress={imGoing.press} /> : null}
        </View>
        {imGoing?.error ? (
          <AppText variant="fBodyS" tone="danger">
            {imGoing.error}
          </AppText>
        ) : null}
        {description ? (
          <View style={styles.about}>
            <AppText variant="fH4" accessibilityRole="header">
              About
            </AppText>
            <AboutText text={event.description} muted />
          </View>
        ) : null}
        {location ? <LocationCard location={location} /> : null}
        {goodToKnowRows(event, now).length > 0 ? <GoodToKnow event={event} now={now} /> : null}
      </View>
    </>
  );
}

/** The going row's left side: the stack and "{n} going", or the empty stack and "Who’s going?". */
function GoingLine({ going }: { going: number | null }) {
  return (
    <>
      <AvatarStack empty={going === null} />
      <AppText variant="fBodyM" tone="muted" numberOfLines={1}>
        {going === null ? GOING_EMPTY_LABEL : goingLabel(going)}
      </AppText>
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space(3), rowGap: space(3) },
  titleBlock: { rowGap: space(1) },
  tagRow: { flexDirection: "row", flexWrap: "wrap", columnGap: space(1) },
  when: { flexShrink: 1 },
  // E1's going row: who's going on the left, the Going button (94 by 32) on the right.
  goingRow: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  going: { flex: 1, minHeight: 32, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  about: { rowGap: space(1) },
  pressed: { opacity: 0.6 },
});
