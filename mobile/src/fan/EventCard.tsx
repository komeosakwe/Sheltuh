import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { cardState, type SheltuhEvent } from "~/shared";
import { useFanLook } from "~/theme/fan-look";
import { usePalette } from "~/theme/palette";
import { figma, radius, space, type } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { cardAccessibilityLabel, cardPrice } from "./card-labels";
import { stateTags } from "./CategoryTag";
import { EventImage } from "./EventImage";
import { factColor } from "./fact-tone";
import { whenLine } from "./figma-labels";
import { useLargeText } from "./large-text";

interface Props {
  event: SheltuhEvent;
  imageUri: string | undefined;
  now: Date;
  onPress: () => void;
}

/** The words on the photo: white and cream, whatever the palette (they sit on the photo's shade, never the page). */
export const ON_PHOTO = { name: "#ffffff", line: figma.cream } as const;

/**
 * How dark the shade under the words gets. Over the words it never drops below 0.6 black, so white and cream text
 * keep at least 4.5:1 even on a white photo (white over 0.6 black on white is #666: 5.7:1); the 64 above them fades
 * it in from clear.
 */
export const SHADE = { fadeIn: 48, under: 0.6, foot: 0.9, top: 0.3 } as const;

/** The photo's frame: App v8's `Feed post` photo, 342 × 184 at 390 (radius 8), across the column. */
export const PHOTO_ASPECT = 342 / 184;

/** The event's when, as the card's mono line in capitals: "TUE 22 DEC · 8 PM", "NOW ON · UNTIL 9 PM". */
export function cardWhenCaps(event: SheltuhEvent, now: Date): string {
  return whenLine(event, now).toUpperCase();
}

/**
 * How many lines a name can have on a photo `width` wide: two (the owner's look), and a third when all the words still
 * end under the price tag (36 from the top), as at 390. Bootzy's +2% tracking makes long names a line longer.
 */
export function nameLines(width: number, fontScale: number): 2 | 3 {
  const words = space(2) + space(1) + (2 * type.fMonoRegular.lineHeight + 3 * type.fDisplayS.lineHeight) * fontScale;
  return width / PHOTO_ASPECT - words >= PRICE_TAG_END ? 3 : 2;
}
const PRICE_TAG_END = 36;

/** Where, under the name: "The Tote, Collingwood" (either alone when the other is missing). */
export function cardWhere(event: Pick<SheltuhEvent, "venueName" | "suburb">): string {
  return [event.venueName.trim(), event.suburb.trim()].filter(Boolean).join(", ");
}

/**
 * The feed's event card, the owner's pick of the editorial look (21 Dec 2026) in App v8's photo frame (342 × 184,
 * radius 8: "the one we made, the size of Latte's"), with the
 * words on its shaded foot: the mono "when" in capitals, the event's name in Bootzy (fDisplayS, two lines, or a third where the photo has room: nameLines)
 * and the mono "venue, suburb"; the all-inclusive price (or Free, Sold out, Ended) in a black tag at the top right,
 * in orange mono. One link, one label. The host row above and the actions below are its siblings (FeedItem). At
 * large text the words move under the photo, where they can grow without covering it.
 */
export function EventCard({ event, imageUri, now, onPress }: Props) {
  const palette = usePalette();
  const fanLook = useFanLook();
  const large = useLargeText();
  const { width, fontScale } = useWindowDimensions();
  const price = cardPrice(event, now) ?? stateTags(event, now)[0] ?? null;
  const state = cardState(event, now);
  const where = cardWhere(event);
  const words = (
    <>
      <AppText variant="fMonoRegular" numberOfLines={large ? 3 : 1} style={[styles.caps, { color: large ? palette.muted : ON_PHOTO.line }]}>
        {cardWhenCaps(event, now)}
      </AppText>
      <AppText variant="fDisplayS" numberOfLines={large ? 4 : nameLines(width - 2 * space(2), fontScale)} maxFontSizeMultiplier={1.5} style={{ color: large ? palette.foreground : ON_PHOTO.name }}>
        {event.title}
      </AppText>
      {where ? (
        <AppText variant="fMonoRegular" numberOfLines={large ? 3 : 1} style={{ color: large ? palette.muted : ON_PHOTO.line }}>
          {where}
        </AppText>
      ) : null}
    </>
  );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={cardAccessibilityLabel(event, now)}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
    >
      <View style={styles.photo}>
        <EventImage event={event} uri={imageUri} aspect={PHOTO_ASPECT} radius={radius.control} dimmed={state === "sold-out" || state === "ended"} />
        <Shade id={`card-top-${event.id}`} stops={[[0, SHADE.top], [1, 0]]} style={styles.topShade} />
        {price ? (
          <View testID="card-price" style={styles.priceTag}>
            <AppText variant="fMono" style={{ color: factColor(fanLook, palette) }}>
              {price}
            </AppText>
          </View>
        ) : null}
        {large ? null : (
          <View testID="card-words" style={styles.words}>
            <Shade id={`card-fade-${event.id}`} stops={[[0, 0], [1, SHADE.under]]} style={styles.fadeIn} />
            <Shade id={`card-foot-${event.id}`} stops={[[0, SHADE.under], [1, SHADE.foot]]} style={StyleSheet.absoluteFill} />
            {words}
          </View>
        )}
      </View>
      {large ? <View style={styles.wordsUnder}>{words}</View> : null}
    </Pressable>
  );
}

/** A black vertical shade, decorative, from its stops ([offset, opacity] top to bottom). */
function Shade({ id, stops, style }: { id: string; stops: [number, number][]; style: object }) {
  return (
    <View pointerEvents="none" style={style} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" viewBox="0 0 1 1" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            {stops.map(([offset, opacity]) => (
              <Stop key={offset} offset={offset} stopColor="#000000" stopOpacity={opacity} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="1" height="1" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { rowGap: space(1) },
  photo: { borderRadius: radius.control, overflow: "hidden" },
  topShade: { position: "absolute", left: 0, right: 0, top: 0, height: "25%" },
  priceTag: {
    position: "absolute",
    top: space(1.5),
    right: space(1.5),
    backgroundColor: "#000000",
    borderRadius: 4,
    paddingHorizontal: space(1),
    paddingVertical: space(0.5),
  },
  // The words on the photo's foot, 16 in; the shade reaches 48 above them.
  words: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space(2), paddingBottom: space(2), rowGap: space(0.5) },
  fadeIn: { position: "absolute", left: 0, right: 0, top: -SHADE.fadeIn, height: SHADE.fadeIn },
  wordsUnder: { rowGap: space(0.5) },
  caps: { letterSpacing: 1.2 },
});
