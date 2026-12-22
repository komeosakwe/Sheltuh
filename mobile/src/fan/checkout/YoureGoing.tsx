import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, type TextInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePalette } from "~/theme/palette";
import { radius, space, TARGET_MIN } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { announceQueued, focusOn } from "~/ui/announce";
import { Button } from "~/ui/Button";
import { Icon, type IconName } from "~/ui/Icon";
import { IconButton } from "~/ui/IconButton";
import { IMAGE_CACHE } from "~/ui/image-cache";
import { topBarTop } from "~/ui/Screen";
import { EventImage } from "../EventImage";
import { ADD_TO_CALENDAR, CLOSE, SHARE_EVENT, SHARE_TO_STORY, VIEW_TICKETS, doneCopy } from "./checkout-copy";
import type { DraftEvent } from "./checkout-draft";
import { GOING_NOT_SHOWN, GOING_PROFILE_LINK, type GoingNote } from "./show-going";

interface Props {
  event: DraftEvent;
  /** The people the order admits. */
  people: number;
  /** The event's "I’m going." story card (the web's /events/{slug}/story-card?format=story, a public JPEG). */
  storyCardUrl: string;
  /** The photo's absolute address, for the card's place while it loads or if it can't. */
  imageUrl: string | undefined;
  onClose: () => void;
  onShareStory: () => void;
  onShareEvent: () => void;
  onAddToCalendar: () => void;
  onViewTickets: () => void;
  /** Sharing couldn't open: said under the buttons. */
  shareFailed?: string | null;
  /** "Show me as going" didn't show the buyer (show-going.ts): a quiet link to make a profile, or a line. */
  goingNote?: GoingNote | null;
  onMakeProfile?: () => void;
}

/** App v8 E5's story card: 240 by 427 (the card's 9:16), radius 16. */
const CARD = { width: 240, height: 427 } as const;

/**
 * App v8 E5 "You’re going.": Close at the top right; the heading in Bootzy and its line, centred; the event's story card;
 * Share event (outline) and Share to story (orange); then Add to calendar and View tickets. The Figma's "Send Sam's
 * ticket" and "Change template · Photo" wait for sending tickets and card templates in the app.
 */
export function YoureGoing({
  event,
  people,
  storyCardUrl,
  imageUrl,
  onClose,
  onShareStory,
  onShareEvent,
  onAddToCalendar,
  onViewTickets,
  shareFailed,
  goingNote = null,
  onMakeProfile,
}: Props) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const copy = doneCopy(people);
  const [cardFailed, setCardFailed] = useState(false);
  // As every outcome: focus on the heading as it appears, then its line is said once.
  const titleRef = useRef<TextInstance>(null);
  useEffect(() => focusOn(titleRef, () => announceQueued(copy.body)), [copy.body]);
  return (
    <View testID="youre-going" style={[styles.fill, { backgroundColor: palette.background }]}>
      <View style={[styles.top, { paddingTop: topBarTop(insets.top), paddingRight: space(2) + insets.right }]}>
        <IconButton glass={40} icon="close" label={CLOSE} onPress={onClose} />
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, space(2)) + space(2) }]}>
        <View style={styles.column}>
          <AppText ref={titleRef} variant="fDisplay" accessibilityRole="header" style={styles.centred}>
            {copy.title}
          </AppText>
          <AppText variant="fBodyM" tone="muted" style={[styles.centred, styles.body]}>
            {copy.body}
          </AppText>
          <View style={[styles.card, { backgroundColor: palette.surface }]} accessible accessibilityRole="image" accessibilityLabel={`I’m going to ${event.title}: the story card`}>
            {cardFailed ? (
              <EventImage event={event} uri={imageUrl} aspect={CARD.width / CARD.height} radius={radius.card} />
            ) : (
              <Image source={{ uri: storyCardUrl }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy={IMAGE_CACHE} onError={() => setCardFailed(true)} />
            )}
          </View>
          <View style={styles.pair}>
            <View style={styles.half}>
              <Button variant="outline" label={SHARE_EVENT} onPress={onShareEvent} hint="Opens sharing with the event’s link" />
            </View>
            <View style={styles.half}>
              <Button variant="signal" label={SHARE_TO_STORY} onPress={onShareStory} hint="Opens sharing with the story card" />
            </View>
          </View>
          {shareFailed ? (
            <AppText variant="fBodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
              {shareFailed}
            </AppText>
          ) : null}
          <View style={styles.more}>
            <MoreLink icon="calendar" label={ADD_TO_CALENDAR} hint="Opens the event’s calendar file" onPress={onAddToCalendar} />
            <MoreLink icon="ticket" label={VIEW_TICKETS} onPress={onViewTickets} />
          </View>
          {goingNote === "profile" && onMakeProfile ? (
            <Pressable
              testID="going-profile-link"
              accessibilityRole="link"
              accessibilityLabel={GOING_PROFILE_LINK}
              accessibilityHint="Opens in your browser"
              onPress={onMakeProfile}
              hitSlop={(TARGET_MIN - 24) / 2}
              style={({ pressed }) => [styles.note, pressed && styles.pressed]}
            >
              <AppText variant="fBodyS" tone="muted" style={[styles.centred, styles.underline]}>
                {GOING_PROFILE_LINK}
              </AppText>
            </Pressable>
          ) : goingNote === "failed" ? (
            <AppText testID="going-not-shown" variant="fBodyS" tone="muted" style={[styles.centred, styles.note]}>
              {GOING_NOT_SHOWN}
            </AppText>
          ) : null}
        </View>
      </ScrollView>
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
  body: { marginTop: space(1) },
  card: { alignSelf: "center", width: CARD.width, height: CARD.height, borderRadius: radius.card, overflow: "hidden", marginTop: space(2) },
  pair: { flexDirection: "row", flexWrap: "wrap", gap: space(2), marginTop: space(2) },
  half: { flexGrow: 1, flexBasis: 136 },
  more: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: space(3), rowGap: space(1), marginTop: space(2) },
  link: { minHeight: 24, flexDirection: "row", alignItems: "center", columnGap: space(1) },
  pressed: { opacity: 0.7 },
  note: { marginTop: space(2), minHeight: 24, justifyContent: "center" },
  underline: { textDecorationLine: "underline" },
});
