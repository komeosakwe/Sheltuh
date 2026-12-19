import { useEffect, useMemo, type ReactNode } from "react";
import { PanResponder, Pressable, StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { AppText } from "~/ui/AppText";
import { space } from "~/theme/tokens";

/** Where the sheet rests: C1's peek, C5's taller peek over a tapped stack, or C2's full feed. */
export type SheetSnap = "peek" | "nearby" | "full";

/** How much of the screen the sheet covers at rest (App v8 on an 844pt phone: C1's top at 544, C5's at 444). */
export const PEEK_HEIGHT = 300;
export const NEARBY_HEIGHT = 400;
/** How far a drag must go, or how fast, before the sheet moves on rather than back. */
const FLING = 0.5;
/** The sheet's spring between its places (on the UI thread). */
export const SHEET_SPRING = { damping: 26, stiffness: 260, mass: 1 } as const;
/** How far from the top the sheet starts squaring off and the black closes over the map above it. */
export const SQUARE_OFF = 64;
/** The sheet's top corners away from the top (App v8: 16). */
export const CORNER = 16;

/** How far the sheet has squared off at `y` from the top: 0 from 64 down, to 1 at the top. */
export function squaredOff(y: number): number {
  "worklet";
  return Math.min(1, Math.max(0, 1 - y / SQUARE_OFF));
}

interface Props {
  snap: SheetSnap;
  onSnap: (snap: SheetSnap) => void;
  /** Whether a stack is tapped, so C5's middle rest is there to stop at. */
  nearby: boolean;
  /** The sheet's room: from its top at full (just under the top bar) to the screen's foot. */
  height: number;
  /** The room above it at full: the top bar and the status bar, which turn black with it. */
  above: number;
  reducedMotion: boolean;
  title: string;
  /** The mono lines under it: the count, then the filters other than When ("Free · Live music"); empty ones left out. */
  lines: string[];
  /** The heading's extra row (a refresh notice), if any. */
  notice?: ReactNode;
  /** The feed; it scrolls only at full (until then a drag on it moves the sheet). */
  children: (full: boolean) => ReactNode;
}

/**
 * App v8's feed sheet over the map (C1, C5, C2): black, radius-16 top, a grabber, then the heading. Dragged or
 * flung, it rests at the nearest of its places; the grabber is also a button that opens the whole feed (and the
 * screen's Map button closes it), so it never needs a drag (WCAG 2.5.7). It moves on the UI thread (Reanimated),
 * and jumps with Reduce Motion on. Over its last 64 to the top its corners square off and the room above it (the
 * top bar, the status bar) turns black, so the open feed is black edge to edge with no map showing at its corners.
 */
export function FeedSheet({
  snap,
  onSnap,
  nearby,
  height,
  above,
  reducedMotion,
  title,
  lines,
  notice,
  children,
}: Props) {
  const rests = useMemo(
    () => ({
      full: 0,
      nearby: Math.max(0, height - NEARBY_HEIGHT),
      peek: Math.max(0, height - PEEK_HEIGHT),
    }),
    [height],
  );
  const y = useSharedValue(rests[snap]);
  useEffect(() => {
    y.set(reducedMotion ? rests[snap] : withSpring(rests[snap], SHEET_SPRING));
  }, [y, rests, snap, reducedMotion]);
  const moved = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }],
  }));
  // Near the top: square corners, and black over the map above.
  const corners = useAnimatedStyle(() => {
    const corner = CORNER * (1 - squaredOff(y.value));
    return { borderTopLeftRadius: corner, borderTopRightRadius: corner };
  });
  const cap = useAnimatedStyle(() => ({ opacity: squaredOff(y.value) }));

  const pan = useMemo(() => {
    const start = rests[snap];
    const vertical = (dx: number, dy: number) => Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx);
    return PanResponder.create({
      // Until the feed is open, any vertical drag on the sheet moves it.
      onMoveShouldSetPanResponderCapture: (_, gesture) => snap !== "full" && vertical(gesture.dx, gesture.dy),
      onMoveShouldSetPanResponder: (_, gesture) => vertical(gesture.dx, gesture.dy),
      onPanResponderMove: (_, gesture) => {
        y.set(Math.min(rests.peek, Math.max(0, start + gesture.dy)));
      },
      onPanResponderRelease: (_, gesture) => {
        const projected = start + gesture.dy + gesture.vy * 200;
        const choices: SheetSnap[] = nearby ? ["full", "nearby", "peek"] : ["full", "peek"];
        const moved = Math.abs(gesture.dy) > 24 || Math.abs(gesture.vy) > FLING;
        const to = moved
          ? choices.reduce((best, choice) =>
              Math.abs(rests[choice] - projected) < Math.abs(rests[best] - projected) ? choice : best,
            )
          : snap;
        if (to === snap) {
          // Back to where it was: the effect won't run for an unchanged rest.
          y.set(reducedMotion ? rests[snap] : withSpring(rests[snap], SHEET_SPRING));
        } else onSnap(to);
      },
      onPanResponderTerminate: () => {
        y.set(rests[snap]);
      },
    });
  }, [y, rests, snap, nearby, reducedMotion, onSnap]);

  const full = snap === "full";
  return (
    <Animated.View testID="feed-sheet" style={[styles.sheet, { height }, moved]} {...(full ? {} : pan.panHandlers)}>
      {/* Black over the room above the sheet, there only near the top. */}
      <Animated.View
        testID="feed-sheet-cap"
        pointerEvents="none"
        style={[styles.cap, { top: -above, height: above }, cap]}
      />
      <Animated.View testID="feed-sheet-body" style={[styles.inner, corners]}>
        <View {...(full ? pan.panHandlers : {})}>
          {/* The grabber is the button too: a 44pt strip across the sheet's top. Open, the Map button goes back. */}
          {full ? (
            <View style={styles.topGap} />
          ) : (
            <Pressable
              testID="feed-sheet-grabber"
              accessibilityRole="button"
              accessibilityLabel="Show all events"
              onPress={() => onSnap("full")}
              hitSlop={{ top: 10, bottom: 10 }}
              style={styles.grab}
            >
              <View style={styles.grabber} />
            </Pressable>
          )}
          <View style={styles.head}>
            <AppText variant="fH3" accessibilityRole="header" maxFontSizeMultiplier={1.6}>
              {title}
            </AppText>
            {lines.filter(Boolean).map((line) => (
              <AppText key={line} variant="fMonoRegular" tone="muted">
                {line}
              </AppText>
            ))}
          </View>
          {notice}
        </View>
        <View style={styles.body}>{children(full)}</View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0 },
  cap: { position: "absolute", left: 0, right: 0, backgroundColor: "#000000" },
  inner: {
    flex: 1,
    backgroundColor: "#000000",
    borderTopLeftRadius: CORNER,
    borderTopRightRadius: CORNER,
    overflow: "hidden",
  },
  grab: {
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    marginTop: space(0.5),
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#4a4a4a",
  },
  topGap: { height: space(2) },
  head: { paddingHorizontal: space(2), paddingBottom: space(2), rowGap: 2 },
  body: { flex: 1 },
});
