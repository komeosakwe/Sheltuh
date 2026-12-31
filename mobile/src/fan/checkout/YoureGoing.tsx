import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Pressable, ScrollView, StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { motion, radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { announceQueued, focusOn } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { JoiningDots } from "~/ui/Dots";
import { Icon, type IconName } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { IMAGE_CACHE } from "~/ui/image-cache";
import { reducedFade, timing } from "~/ui/motion";
import { topBarTop } from "~/ui/Screen";
import { Sheet } from "~/ui/Sheet";
import { useMotionPreference } from "~/ui/useReducedMotion";
import { EventImage } from "../EventImage";
import { ADD_YOURSELF_TITLE, ADDED, AddYourself, type AddYourselfFailure } from "../people/AddYourself";
import {
  ADD_TO_CALENDAR,
  CLOSE,
  CONTINUE,
  COPY_FAILED,
  COPY_LINK,
  LINK_COPIED,
  OPENING_STORY,
  SHARE_EVENT,
  SHARE_TO_STORY,
  VIEW_TICKETS,
  YOURE_IN,
  doneCopy,
  ticketsSentTo,
} from "./checkout-copy";
import type { DraftEvent } from "./checkout-draft";
import { GOING_NOT_SHOWN, type GoingNote } from "./show-going";
import { StoryFrame } from "./StoryFrame";

interface Props {
  event: DraftEvent;
  /** "Sat 14 Nov · 5–9 pm". */
  when: string;
  /** Where the tickets went. */
  email: string | undefined;
  /** The name on the order: the initials on the story, and where a first display name starts. */
  buyerName: string;
  /** The event's page is public, so there's a card and a link to share. */
  shareable: boolean;
  /** The people the order admits. */
  people: number;
  /** The event's "I’m going." story card (the web's /events/{slug}/story-card?format=story, a public JPEG). */
  storyCardUrl: string;
  /** The photo's absolute address, for the card's place while it loads or if it can't. */
  imageUrl: string | undefined;
  onClose: () => void;
  /** Resolves once Instagram (or the share sheet) has been opened, or couldn't be. */
  onShareStory: () => Promise<void>;
  onShareEvent: () => void;
  /** Whether the link was copied. */
  onCopyLink: () => Promise<boolean>;
  onAddToCalendar: () => void;
  onViewTickets: () => void;
  /** Sharing couldn't open: said under the buttons. */
  shareFailed?: string | null;
  /** "Show me as going" didn't show the buyer (show-going.ts): Add yourself, or a line. */
  goingNote?: GoingNote | null;
  onAddYourself?: (displayName: string) => Promise<AddYourselfFailure | null>;
}

/** App v8 E5's story card: 240 by 427 (the card's 9:16), radius 16. */
const CARD = { width: 240, height: 427 } as const;

/** How long "You’re in." stays before it moves on by itself (the web's YOURE_IN_MS). */
export const YOURE_IN_MS = 1_800;
/** How long E5 takes no taps as it replaces "You’re in.", so the second of a double tap presses nothing (the web's). */
export const SETTLE_MS = 400;

/**
 * What a buyer sees once their order is confirmed, in the web's two moments (components/share/BookedSharePrompt.tsx):
 * "You’re in.", with the event and where the tickets went, which moves on by itself after YOURE_IN_MS or at once with a
 * tap; then App v8's E5, sharing that they're going. With a screen reader it waits for Continue, so nothing is cut off.
 */
export function YoureGoing(props: Props) {
  const [moment, setMoment] = useState<"in" | "share">("in");
  useEffect(() => {
    if (moment !== "in") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const start = (screenReader: boolean) => {
      if (!gone && !screenReader) timer = setTimeout(() => setMoment("share"), YOURE_IN_MS);
    };
    AccessibilityInfo.isScreenReaderEnabled().then(start, () => start(false));
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [moment]);
  return moment === "in" ? <YoureIn {...props} onContinue={() => setMoment("share")} /> : <ShareIt {...props} />;
}

/** "You’re in." rises from WORDS_AT, the event's lines from LINES_AT (the owner's 01 B: after the dots start to join). */
export const WORDS_AT = 200;
export const LINES_AT = 300;
/** How far the words rise into place (the web's `.rise`: 1rem). */
const RISE = space(2);

/**
 * The words' arrival (01 B): each group rises RISE and fades in over motion.moment with ease-settle, from its delay.
 * Reduce Motion: they fade in over motion.reduced. A screen reader: they're there at once (nothing is hidden while
 * focus moves to the heading), and focus goes to it then.
 */
function useWordsArrive(reducedMotion: boolean | null, titleRef: { current: TextInstance | null }) {
  const [words] = useState(() => new Animated.Value(0));
  const [lines] = useState(() => new Animated.Value(0));
  useEffect(() => {
    // Until the phone says whether it wants less motion, the words wait (a moment), unmoved.
    if (reducedMotion === null) return undefined;
    let run: Animated.CompositeAnimation | null = null;
    let cancelFocus: (() => void) | null = null;
    let gone = false;
    const start = (screenReader: boolean) => {
      if (gone) return;
      if (screenReader) {
        words.setValue(1);
        lines.setValue(1);
        cancelFocus = focusOn(titleRef);
        return;
      }
      run = reducedMotion
        ? Animated.parallel([reducedFade(words, 1), reducedFade(lines, 1)])
        : Animated.parallel([timing(words, 1, motion.moment, "settle", WORDS_AT), timing(lines, 1, motion.moment, "settle", LINES_AT)]);
      run.start();
    };
    AccessibilityInfo.isScreenReaderEnabled().then(start, () => start(false));
    return () => {
      gone = true;
      run?.stop();
      cancelFocus?.();
    };
  }, [reducedMotion, words, lines, titleRef]);
  const rise = (value: Animated.Value) => ({
    opacity: value,
    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [reducedMotion ? 0 : RISE, 0] }) }],
  });
  return { words: rise(words), lines: rise(lines) };
}

function YoureIn({ event, when, email, people, onContinue }: Props & { onContinue: () => void }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const reducedMotion = useMotionPreference();
  const titleRef = useRef<TextInstance>(null);
  const arrive = useWordsArrive(reducedMotion, titleRef);
  return (
    <View testID="youre-in" style={[styles.fill, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={[styles.in, { paddingTop: topBarTop(insets.top) + space(2), paddingBottom: insets.bottom + space(2) }]}>
        {/* The brand's two dots, centred above the heading, join once: connected (01 B). */}
        <View style={styles.mark}>
          <JoiningDots reducedMotion={reducedMotion} />
        </View>
        <Animated.View testID="youre-in-words" style={arrive.words}>
          <AppText ref={titleRef} variant="fDisplay" accessibilityRole="header" style={styles.centred}>
            {YOURE_IN}
          </AppText>
        </Animated.View>
        <Animated.View testID="youre-in-lines" style={[styles.lines, arrive.lines]}>
          <AppText variant="fBodyMStrong" style={styles.centred}>
            {event.title}
          </AppText>
          <AppText variant="fMonoRegular" tone="muted" style={styles.centred}>
            {when}
          </AppText>
          {email ? (
            <AppText variant="fBodyS" tone="muted" style={styles.centred}>
              {ticketsSentTo(people, email)}
            </AppText>
          ) : null}
        </Animated.View>
      </ScrollView>
      {/* A tap anywhere moves on. Last, so a screen reader hears what's booked first. */}
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={CONTINUE} onPress={onContinue} />
    </View>
  );
}

/**
 * App v8 E5: Close at the top right; the heading in Bootzy and its line, centred; the event's story card, drawn as it'll
 * look once posted (StoryFrame); Share event (outline) and Share to story (orange); then Add to calendar, View tickets
 * and Copy event link. The Figma's "Send Sam's ticket" and "Change template · Photo" wait for sending tickets and card
 * templates in the app. An event whose page isn't public has no card or link: its photo and View tickets.
 */
function ShareIt({
  event,
  buyerName,
  shareable,
  people,
  storyCardUrl,
  imageUrl,
  onClose,
  onShareStory,
  onShareEvent,
  onCopyLink,
  onAddToCalendar,
  onViewTickets,
  shareFailed,
  goingNote = null,
  onAddYourself,
}: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const copy = doneCopy(people, shareable);
  const [cardFailed, setCardFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const addRef = useRef<PressableInstance>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  // As every outcome: focus on the heading as it appears, then its line is said once.
  const titleRef = useRef<TextInstance>(null);
  useEffect(() => focusOn(titleRef, () => announceQueued(copy.body)), [copy.body]);
  const shareStory = async () => {
    if (opening) return;
    setCopied(null);
    setOpening(true);
    await onShareStory();
    setOpening(false);
  };
  const copyLink = async () => {
    const said = (await onCopyLink()) ? LINK_COPIED : COPY_FAILED;
    setCopied(said);
    announceQueued(said);
  };
  const photo = <EventImage event={event} uri={imageUrl} aspect={CARD.width / CARD.height} radius={radius.card} />;
  return (
    <View testID="youre-going" pointerEvents={settled ? "auto" : "none"} style={[styles.fill, { backgroundColor: palette.background }]}>
      <View style={[styles.top, { paddingTop: topBarTop(insets.top), paddingRight: space(2) + insets.right }]}>
        <IconButton glass={40} icon="close" label={CLOSE} onPress={onClose} />
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, space(2)) + space(2) }]}>
        <View style={styles.column}>
          <AppText ref={titleRef} variant={shareable ? "fTitleM" : "fDisplay"} accessibilityRole="header" style={styles.centred}>
            {copy.title}
          </AppText>
          <AppText variant="fBodyM" tone="muted" style={[styles.centred, styles.body]}>
            {copy.body}
          </AppText>
          <View
            style={[styles.card, { backgroundColor: palette.surface }]}
            accessible
            accessibilityRole="image"
            accessibilityLabel={shareable ? `I’m going to ${event.title}: the story card` : event.title}
          >
            {shareable ? (
              <StoryFrame width={CARD.width} name={buyerName}>
                {cardFailed ? (
                  photo
                ) : (
                  <Image testID="story-card" source={{ uri: storyCardUrl }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy={IMAGE_CACHE} onError={() => setCardFailed(true)} />
                )}
              </StoryFrame>
            ) : (
              photo
            )}
          </View>
          {shareable ? (
            <View style={styles.pair}>
              <View style={styles.half}>
                <Button variant="outline" label={SHARE_EVENT} onPress={onShareEvent} hint="Opens sharing with the event’s link" />
              </View>
              <View style={styles.half}>
                <Button variant="signal" label={SHARE_TO_STORY} busy={opening} busyLabel={OPENING_STORY} onPress={() => void shareStory()} hint="Opens Instagram, or sharing, with the story card" />
              </View>
            </View>
          ) : null}
          {shareFailed ? (
            <AppText variant="fBodyS" tone="danger" accessibilityRole="alert" style={[styles.centred, styles.status]}>
              {shareFailed}
            </AppText>
          ) : copied ? (
            <AppText variant="fBodyS" tone="muted" style={[styles.centred, styles.status]}>
              {copied}
            </AppText>
          ) : null}
          <View style={styles.more}>
            {shareable ? <MoreLink icon="calendar" label={ADD_TO_CALENDAR} hint="Opens the event’s calendar file" onPress={onAddToCalendar} /> : null}
            <MoreLink icon="ticket" label={VIEW_TICKETS} onPress={onViewTickets} />
            {shareable ? <MoreLink icon="copy" label={COPY_LINK} onPress={() => void copyLink()} /> : null}
          </View>
          {goingNote === "profile" && onAddYourself ? (
            <Pressable
              ref={addRef}
              testID="going-add-yourself"
              accessibilityRole="button"
              accessibilityLabel={ADD_YOURSELF_TITLE}
              onPress={() => setAdding(true)}
              hitSlop={(TARGET_MIN - 24) / 2}
              style={({ pressed }) => [styles.note, pressed && styles.pressed]}
            >
              <AppText variant="fBodyS" tone="muted" style={[styles.centred, styles.underline]}>
                {ADD_YOURSELF_TITLE}
              </AppText>
            </Pressable>
          ) : goingNote === "failed" || goingNote === "added" ? (
            <AppText testID={goingNote === "failed" ? "going-not-shown" : "going-added"} variant="fBodyS" tone="muted" style={[styles.centred, styles.note]}>
              {goingNote === "failed" ? GOING_NOT_SHOWN : `${ADDED}.`}
            </AppText>
          ) : null}
        </View>
      </ScrollView>
      {onAddYourself ? (
        <Sheet visible={adding && goingNote === "profile"} keyboard title={ADD_YOURSELF_TITLE} subtitle={event.title} onClose={() => setAdding(false)} returnFocusTo={addRef}>
          {adding ? <AddYourself ticketName={buyerName} onAdd={onAddYourself} /> : null}
        </Sheet>
      ) : null}
    </View>
  );
}

/** E5's text actions: a 24 icon, 8, the underlined words (Body/S); 48 tall to touch. */
function MoreLink({ icon, label, hint, onPress }: { icon: IconName; label: string; hint?: string; onPress: () => void }) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} hitSlop={(TARGET_MIN - 24) / 2} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
      <Icon name={icon} size={24} color={palette.foreground} />
      <AppText variant="fBodyS" style={styles.underline}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { flexDirection: "row", justifyContent: "flex-end" },
  content: { paddingHorizontal: space(2), paddingTop: 29 },
  column: { width: "100%", maxWidth: 560, alignSelf: "center" },
  centred: { textAlign: "center" },
  in: { flexGrow: 1, justifyContent: "center", paddingHorizontal: space(3), rowGap: space(1.5) },
  // The dots 12 over the heading's gap (24 in all), as the web's mark sits above "You’re in.".
  mark: { alignItems: "center", marginBottom: space(1.5) },
  lines: { rowGap: space(1.5) },
  body: { marginTop: space(1) },
  status: { marginTop: space(1) },
  card: { alignSelf: "center", width: CARD.width, height: CARD.height, borderRadius: radius.card, overflow: "hidden", marginTop: space(2) },
  pair: { flexDirection: "row", flexWrap: "wrap", gap: space(2), marginTop: space(2) },
  // On the narrowest phones one above the other, so neither label breaks.
  half: { flexGrow: 1, flexBasis: 144 },
  more: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: space(3), rowGap: space(1), marginTop: space(2) },
  link: { minHeight: 24, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  pressed: { opacity: 0.7 },
  note: { marginTop: space(2), minHeight: 24, justifyContent: "center" },
  underline: { textDecorationLine: "underline" },
});
