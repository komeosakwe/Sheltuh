import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Pressable, StyleSheet, View, type HostInstance } from "react-native";
import { isUuid } from "~/api/ids";
import { ageTagLabel, categoryLabel, eventZone, formatEventPageLastEntry, hasEnded, type SheltuhEvent } from "~/shared";
import { brand, radius, space } from "~/theme/tokens";
import type { GoingVia } from "~/api/going";
import { AppText } from "~/ui/AppText";
import { DotMotif } from "~/ui/Dots";
import { AboutText } from "./AboutText";
import { GOING_EMPTY_LABEL, GOING_YOU_LABEL, goingLabel, holdersGoingLabel, sayingGoingLabel } from "./card-labels";
import { EventTags, stateTags } from "./CategoryTag";
import { EventDates } from "./EventDates";
import { EventExtraPhotos } from "./EventExtraPhotos";
import { EventHost, type HostFacts } from "./EventHost";
import { EventImage } from "./EventImage";
import { EventSections } from "./EventSections";
import { feedMetaLine } from "./figma-labels";
import { GoingButton } from "./GoingButton";
import { GoingTiles, useYouArrive } from "./GoingTiles";
import { GoodToKnow, goodToKnowRows } from "./GoodToKnow";
import { HostRow } from "./HostRow";
import { useLargeText } from "./large-text";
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
  /** Another date of the same event, chosen from "Choose a date": its own page. */
  onDate: (slug: string) => void;
  /** Save and Share (App v8 E1), at the right of the type and time. */
  actions?: ReactNode;
  /** A tap on who's going (its left side): "Are you going too?" (GoingPrompt), or sign in first. None once ended. */
  onGoingRow?: (opener: RefObject<HostInstance | null>) => void;
  /** Over, and this account had no ticket to it. */
  missedOut?: boolean;
  /** What the host's public profile adds to their card; null until it's read, or when it can't be. */
  hostFacts?: HostFacts | null;
  /** The going row's left side, for focus to come back to. */
  goingRowRef?: RefObject<HostInstance | null>;
}

/**
 * The event page's content (App v8 E1, E2, G1), top to bottom as it's read: the photo (358 by 288 at a 390 width, radius 8, dimmed
 * with "You missed out" on it once it's over); then, 16 apart: the type's tag with Save and Share, over the two dots and the title in Bootzy,
 * over when and where (mono); "Choose a date" for an event with several (EventDates); the host row; who's going; About, four lines until More; the host's own sections, in their order, then the extra photos, when it has any; Location; more about the host. More also opens Good to
 * know (what the host wrote, and the refund terms). The tickets are in the action bar's sheet (E3), not on the page. The going row is always
 * there and never blank: the brand tiles (GoingTiles) and what can honestly be said (goingRowLines) on the left, the
 * Going button on the right.
 */
export function EventDetails({ event, assetUrl, now, going, imGoing, onHost, onDate, actions, onGoingRow, goingRowRef, missedOut = false, hostFacts = null }: Props) {
  const large = useLargeText();
  const zone = eventZone(event.timeZone);
  const ended = hasEnded(event, now);
  const location = venueLocation(event);
  const hostId = event.organiserId && isUuid(event.organiserId) ? event.organiserId : null;
  const hostName = event.organiserName.trim();
  const description = event.description.trim();
  const age = ageTagLabel(event.ageRestriction);
  const tags = [categoryLabel(event), ...stateTags(event, now), age ? `Age restriction: ${age}` : ""].filter(Boolean).join(" · ");
  const soft = ended || imGoing?.going ? "muted" : "light";
  const meta = feedMetaLine(event, now);
  const [whole, setWhole] = useState(false);
  const more = goodToKnowRows(event, now).length > 0 || isLongText(description);
  // Over: the bar says so (G1).
  const note = ended ? null : ticketsNote(event, now);
  const rowLines = goingRowLines(going, imGoing?.going === true && !ended, { via: imGoing?.via ?? null, ended });
  const counted = going.going !== null || going.saying !== null;
  const quiet = rowLines[0] === GOING_EMPTY_LABEL;
  const you = imGoing?.going === true && !ended;
  // In the page, not the row: the row is drawn three ways, and changing between them mustn't cut the arrival short.
  const moving = useYouArrive(useArriveKey(you, imGoing?.busy === true));
  return (
    <>
      <View>
        <EventImage event={event} uri={assetUrl(event.imageUrl)} aspect={358 / 288} radius={radius.control} dimmed={ended ? "over" : event.soldOut === true} />
        {/* G1. Never to someone who had a ticket (useMissedOut). */}
        {ended && missedOut ? (
          <View style={styles.missed}>
            <AppText variant="fMono">{MISSED_OUT}</AppText>
          </View>
        ) : null}
      </View>
      <View style={styles.content}>
        <View style={styles.titleBlock}>
          <View style={styles.metaRow}>
            <View style={styles.tagRow} accessible accessibilityLabel={tags}>
              <EventTags event={event} now={now} age={age} />
            </View>
            {actions ? <View style={styles.actions}>{actions}</View> : null}
          </View>
          {/* At large text the dots sit over the name, so a long word has the whole width. */}
          <View testID="event-title" style={large ? styles.titleStack : styles.titleRow}>
            <DotMotif width={32} />
            <AppText variant="fEventTitle" accessibilityRole="header" maxFontSizeMultiplier={1.5} style={large ? undefined : styles.title}>
              {event.title}
            </AppText>
          </View>
          <AppText variant="fMonoRegular" tone="muted">
            {meta}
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
        <EventDates event={event} now={now} onDate={onDate} />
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
              <GoingLine lines={rowLines} quiet={quiet} you={you} moving={moving} />
            </Pressable>
          ) : !quiet ? (
            <View testID={counted ? "going-count" : "going-empty"} style={[styles.going, ended && styles.went]} accessible accessibilityLabel={rowLines.join(". ")}>
              <GoingLine lines={rowLines} quiet={false} you={you} moving={moving} />
            </View>
          ) : (
            <View testID="going-empty" style={[styles.going, ended && styles.went]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <GoingLine lines={rowLines} quiet you={you} moving={moving} />
            </View>
          )}
          {imGoing?.shown ? <GoingButton going={imGoing.going} busy={imGoing.busy} title={event.title} onPress={imGoing.press} /> : null}
        </View>
        {imGoing?.error ? (
          <AppText variant="fBodyS" tone="danger">
            {imGoing.error}
          </AppText>
        ) : null}
        {description || more ? (
          <View style={styles.about}>
            {description ? (
              <>
                {/* G1's heading is Instrument Sans, E1's and E2's Bootzy; E1's words are lighter than E2's and G1's. */}
                <AppText variant={ended ? "fH4" : "fTitleAbout"} accessibilityRole="header">
                  About
                </AppText>
                <AboutText text={event.description} soft={soft} lines={whole ? undefined : ABOUT_LINES} />
              </>
            ) : null}
            {whole ? (
              <View style={styles.know}>
                <GoodToKnow event={event} now={now} />
              </View>
            ) : null}
            {more ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={whole ? "Less about this event" : "More about this event"}
                accessibilityState={{ expanded: whole }}
                hitSlop={{ top: 8, bottom: 15, left: 16, right: 16 }}
                onPress={() => setWhole(!whole)}
                style={({ pressed }) => [styles.more, pressed && styles.pressed]}
              >
                <AppText variant="fBodyS" style={styles.underline}>
                  {whole ? "Less" : "More"}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <EventSections sections={event.sections} soft={soft} />
        <EventExtraPhotos photos={event.extraPhotos} title={event.title} assetUrl={assetUrl} />
        {location ? <LocationCard location={location} /> : null}
        <EventHost event={event} logoUri={assetUrl(event.organiserLogoThumbUrl)} facts={hostFacts} onOpen={hostId ? () => onHost(hostId) : undefined} />
      </View>
    </>
  );
}

/** On an ended event's photo (G1). */
export const MISSED_OUT = "You missed out";
/** How much of About shows before More (E1). */
const ABOUT_LINES = 4;
/** About four lines of a 358 column: longer text, or a second paragraph, gets More. */
export function isLongText(text: string): boolean {
  return text.length > 150 || /\n\s*\n/.test(text);
}

/**
 * What the going row says, one line for each count the API sends: "{n} going" (Who's Going, as the web shows it),
 * "{n} say they’re going" (the ticketless count), or both, the first then saying whose it is. Two numbers, never a sum
 * or a difference (docs/architecture.md: a person can be in both). When this account is in the one count there is, it's told apart:
 * "You + 112 going" (E2; `via` says which count it's in). With neither, "You’re going" when this account
 * says it is, or "Who’s going?": below 3 the API reports none, one and two alike, so the row never claims nobody is.
 * Once it's over, "{n} went" (G1).
 */
export function goingRowLines(
  { going, saying }: GoingCounts,
  youreGoing: boolean,
  { via = null, ended = false }: { via?: GoingVia | null; ended?: boolean } = {},
): [string, ...string[]] {
  if (going !== null && saying !== null) return [holdersGoingLabel(going), sayingGoingLabel(saying)];
  if (going !== null) {
    if (ended) return [`${going.toLocaleString("en-AU")} went`];
    if (youreGoing && going > 1 && (via === "whos" || via === "external")) return [`You + ${goingLabel(going - 1)}`];
    return [goingLabel(going)];
  }
  if (saying !== null) return [sayingGoingLabel(saying)];
  return [youreGoing ? GOING_YOU_LABEL : GOING_EMPTY_LABEL];
}

/** A label that runs on into "Are you going too?": a full stop unless it ends in a question mark already. */
function withStop(text: string): string {
  return /[?.!]$/.test(text) ? text : `${text}.`;
}

/**
 * A new key each time a tap here makes the account going (the change the tap made at once, with its request out):
 * your square arrives then (03 C). Never as the page reads that you're already going, or comes back from checkout.
 */
function useArriveKey(you: boolean, busy: boolean): number {
  const [key, setKey] = useState(0);
  const was = useRef(you);
  useLayoutEffect(() => {
    if (you && !was.current && busy) setKey((n) => n + 1);
    was.current = you;
  }, [you, busy]);
  return key;
}

/**
 * The going row's left side: the brand tiles (your square in front once you're going) and what the row says (muted
 * while there's nothing to go on). As your square arrives the tiles and the words shift the place they've moved.
 */
function GoingLine({ lines, quiet, you, moving }: { lines: readonly string[]; quiet: boolean; you: boolean; moving: ReturnType<typeof useYouArrive> }) {
  return (
    <>
      <GoingTiles you={you} motion={moving} />
      <Animated.View style={[styles.goingWords, moving.others]}>
        {lines.map((line, index) => (
          <AppText key={line} variant="fBodyS" tone={quiet || index > 0 ? "muted" : undefined}>
            {line}
          </AppText>
        ))}
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: space(2), rowGap: space(2) },
  // G1's tag: 12 in, on the photo's bottom edge.
  missed: { position: "absolute", left: 12, bottom: 0, minHeight: 24, paddingHorizontal: space(1), justifyContent: "center", borderTopLeftRadius: radius.control, borderTopRightRadius: radius.control, backgroundColor: brand.ink },
  titleRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  titleStack: { alignItems: "flex-start", rowGap: space(1), paddingTop: space(1) },
  title: { flex: 1 },
  know: { marginTop: space(2) },
  more: { alignSelf: "flex-start" },
  underline: { textDecorationLine: "underline" },
  titleBlock: { rowGap: space(1) },
  metaRow: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  tagRow: { flex: 1 },
  // E1: a 24 heart and a 24 share, 16 apart (48 to touch, by slop).
  actions: { flexDirection: "row", columnGap: space(2) },
  // E1's going row: who's going on the left, the Going button (94 by 32) on the right.
  goingRow: { flexDirection: "row", alignItems: "center", columnGap: space(2) },
  going: { flex: 1, minHeight: 32, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  went: { minHeight: 24 },
  goingWords: { flex: 1 },
  about: { rowGap: space(1) },
  pressed: { opacity: 0.6 },
});
