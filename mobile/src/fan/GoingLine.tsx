import { StyleSheet, View } from "react-native";
import { cardState, type SheltuhEvent } from "~/shared";
import { dark, figma, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { GOING_EMPTY_LABEL, goingLabel } from "./card-labels";
import { useLargeText } from "./large-text";

/** The feed card's (24 squares, Body/S), or an event tile's (16, its logo and heart's size, Body/XS). */
export type GoingLineSize = 16 | 24;

/**
 * Whether a tile or row has its going line: every upcoming event's does, unless the host switched Who's going off;
 * never once it's over.
 */
export function hasGoingLine(event: SheltuhEvent, now: Date): boolean {
  return event.whosGoingShown !== false && cardState(event, now) !== "ended";
}

/**
 * An event card's going line: the avatar stack and "{n} going" when the API sent a count, or, without one, the
 * stack's three squares empty and "Who’s going?" (never names or faces: the squares are plain). Hidden from screen
 * readers: the card's name says the count, and with none there's nothing to say. At large text the words may take a
 * second line, so a narrow phone's row never cuts them off.
 */
export function GoingLine({ count, size = 24 }: { count: number | null; size?: GoingLineSize }) {
  const large = useLargeText();
  return (
    <View testID="going-line" style={styles.line} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <AvatarStack empty={count === null} size={size} />
      <AppText variant={size === 24 ? "fBodyS" : "fBodyXS"} tone={count === null ? "muted" : "foreground"} numberOfLines={large ? 2 : 1} style={styles.words}>
        {count === null ? GOING_EMPTY_LABEL : goingLabel(count)}
      </AppText>
    </View>
  );
}

/** The stack's fills: App v8's white, cream and grey, or, empty, three of the tab bar's white-16. */
const FILLS = [dark.foreground, figma.cream, dark.muted];
const EMPTY_FILLS = [figma.selected, figma.selected, figma.selected];

/**
 * App v8's `Avatar stack`: three 24 rounded squares, each 8 over the last, edged in black; at 16, the same shape by
 * two thirds, edged in the tile's fill. `empty`: in a quiet white-16, for a line with no count to show.
 */
export function AvatarStack({ empty = false, size = 24 }: { empty?: boolean; size?: GoingLineSize }) {
  const square = SQUARES[size];
  return (
    <View testID={empty ? "avatar-stack-empty" : "avatar-stack"} style={styles.stack}>
      {(empty ? EMPTY_FILLS : FILLS).map((fill, index) => (
        <View key={index} style={[square, { backgroundColor: fill, marginLeft: index === 0 ? 0 : -size / 3 }]} />
      ))}
    </View>
  );
}

const SQUARES = {
  24: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: dark.background },
  16: { width: 16, height: 16, borderRadius: 4, borderWidth: 1, borderColor: figma.raised },
} as const;

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  words: { flexShrink: 1 },
  stack: { flexDirection: "row" },
});
