import type { ReactNode, RefObject } from "react";
import { Pressable, StyleSheet, View, type HostInstance } from "react-native";
import { isUuid } from "~/api/ids";
import { categoryLabel, eventZone, formatEventPageLastEntry, hasEnded, type SheltuhEvent } from "~/shared";
import { brand, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { AboutText } from "./AboutText";
import { GOING_EMPTY_LABEL, GOING_YOU_LABEL, goingLabel, holdersGoingLabel, sayingGoingLabel } from "./card-labels";
import { stateTags } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { whenLine } from "./figma-labels";
import { GoingButton } from "./GoingButton";
import { GoingTiles } from "./GoingTiles";
import { GoodToKnow, goodToKnowRows } from "./GoodToKnow";
import { HostRow } from "./HostRow";
import { LocationCard, venueLocation } from "./LocationSheet";
import { ticketsNote } from "./TicketList";
import type { GoingCounts } from "./useGoing";
import type { ImGoing } from "./useImGoing";

interface Props {
  event: SheltuhEvent;
  /** The API client's assetUrl: same-origin paths only, anything else is dropped. */
  assetUrl: (path: string | undefined) => string | undefined;
  now: Date;
  /** The page's two counts, each null for none (fewer than 3, Who's going off, or not read yet): never added together. */
  going: GoingCounts;
  /** The account's own "I'm going" (App v8's Going button), when the page has one. */
  imGoing?: ImGoing;
  onHost: (organiserId: string) => void;
  /** Save and Share (App v8 E1), at the right of the type and time. */
  actions?: ReactNode;
  /** A tap on who's going (its left side): "Are you going too?" (GoingPrompt), or sign in first. None once ended. */
  onGoingRow?: (opener: RefObject<HostInstance | null>) => void;
  /** The going row's left side, for focus to come back to. */
  goingRowRef?: RefObject<HostInstance | null>;
}

/**
 * The event page's content (App v8 E1), top to bottom as it's read: the photo (358 by 288 at a 390 width, radius 8),
 * then, 24 apart: the type (orange) beside when (mono) over the title; the host row; who's going; About; Location;
 * Good to know. The tickets are in the action bar's sheet (E3), not on the page. The going row is always there and
 * never blank: the brand tiles (GoingTiles) and what can honestly be said (goingRowText) on the left, the Going
 * button on the right.
 */
export function EventDetails({ event, assetUrl, now, going, imGoing, onHost, actions, onGoingRow, goingRowRef }: Props) {
  const zone = eventZone(event.timeZone);
  const ended = hasEnded(event, now);
  const location = venueLocation(event);
  const hostId = event.organiserId && isUuid(event.organiserId) ? event.organiserId : null;
  const hostName = event.organiserName.trim();
  const description = event.description.trim();
  const tags = [categoryLabel(event), ...stateTags(event, now)].filter(Boolean).join(" · ");
  const when = whenLine(event, now);
  const note = ticketsNote(event, now);
  const rowLines = goingRowLines(going, imGoing?.going === true && !ended);
  const counted = going.going !== null || going.saying !== null;
  const quiet = rowLines[0] === GOING_EMPTY_LABEL;
  return (
    <>
      <EventImage event={event} uri={assetUrl(event.imageUrl)} aspect={358 / 288} radius={radius.control} dimmed={ended || event.soldOut === true} />
      <View style={styles.content}>
        <View style={styles.titleBlock}>
          <View style={styles.metaRow}>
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
          {actions ? <View style={styles.actions}>{actions}</View> : null}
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
        {/* Always the row, never blank: the brand tiles, and the count, "You’re going", or "Who’s going?" (no count:
            fewer than 3, Who's going off, or not read yet). A tap on it (while the event's on) asks "Are you going
            too?". */}
        <View style={styles.goingRow}>
          {onGoingRow && !ended ? (
            <Pressable
              ref={goingRowRef}
              testID={counted ? "going-count" : "going-empty"}
              style={({ pressed }) => [styles.going, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={[...rowLines.map(withStop), "Are you going too?"].join(" ")}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => goingRowRef && onGoingRow(goingRowRef)}
            >
              <GoingLine lines={rowLines} quiet={quiet} />
            </Pressable>
          ) : !quiet ? (
            <View testID={counted ? "going-count" : "going-empty"} style={styles.going} accessible accessibilityLabel={rowLines.join(". ")}>
              <GoingLine lines={rowLines} quiet={false} />
            </View>
          ) : (
            <View testID="going-empty" style={styles.going} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <GoingLine lines={rowLines} quiet />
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

/**
 * What the going row says, one line for each count the API sends: "{n} going" (Who's Going, as the web shows it),
 * "{n} say they’re going" (the ticketless count), or both, the first then saying whose it is. Two numbers, never a sum
 * or a difference (docs/architecture.md: a person can be in both). With neither, "You’re going" when this account
 * says it is, or "Who’s going?": below 3 the API reports none, one and two alike, so the row never claims nobody is.
 */
export function goingRowLines({ going, saying }: GoingCounts, youreGoing: boolean): [string, ...string[]] {
  if (going !== null) return saying === null ? [goingLabel(going)] : [holdersGoingLabel(going), sayingGoingLabel(saying)];
  if (saying !== null) return [sayingGoingLabel(saying)];
  return [youreGoing ? GOING_YOU_LABEL : GOING_EMPTY_LABEL];
}

/** A label that runs on into "Are you going too?": a full stop unless it ends in a question mark already. */
function withStop(text: string): string {
  return /[?.!]$/.test(text) ? text : `${text}.`;
}

/** The going row's left side: the brand tiles and what the row says (muted while there's nothing to go on). */
function GoingLine({ lines, quiet }: { lines: readonly string[]; quiet: boolean }) {
  const two = lines.length > 1;
  return (
    <>
      <GoingTiles />
      <View style={styles.goingWords}>
        {lines.map((line, index) => (
          <AppText key={line} variant={two ? "fBodyS" : "fBodyM"} tone={quiet || index > 0 ? "muted" : undefined}>
            {line}
          </AppText>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space(3), rowGap: space(3) },
  titleBlock: { rowGap: space(1) },
  metaRow: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  tagRow: { flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: space(1) },
  // E1: a 24 heart and a 24 share, 16 apart (48 to touch, by slop).
  actions: { flexDirection: "row", columnGap: space(2) },
  when: { flexShrink: 1 },
  // E1's going row: who's going on the left, the Going button (94 by 32) on the right.
  goingRow: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  going: { flex: 1, minHeight: 32, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  goingWords: { flex: 1 },
  about: { rowGap: space(1) },
  pressed: { opacity: 0.6 },
});
