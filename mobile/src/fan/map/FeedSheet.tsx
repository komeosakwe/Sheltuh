import { useEffect, useMemo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  GestureDetector,
  usePanGesture,
  type PanGestureActiveEvent,
  type PanGestureEvent,
} from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { AppText } from "~/ui/AppText";
import { space } from "~/theme/tokens";

/** Where the sheet rests: C1's peek, C5's taller peek over a tapped stack, or C2's full feed. */
export type SheetSnap = "peek" | "nearby" | "full";

/** How much of the screen the sheet covers at rest (App v8 on an 844pt phone: C1's top at 544, C5's at 444). */
export const PEEK_HEIGHT = 300;
export const NEARBY_HEIGHT = 400;
/**
 * UIScrollView's normal deceleration rate, per ms: where a flick would coast to is the release point plus
 * v * rate / (1 - rate) / 1000 (Apple's "projected destination", WWDC 2018 "Designing Fluid Interfaces").
 */
export const DECELERATION = 0.998;
/** Faster than this (pt/s), a release is a flick: the sheet moves on that way, at least one rest. */
export const FLICK = 300;
/**
 * The sheet's spring between its places (on the UI thread): physical, not timed, so it takes up a flick's speed
 * and its time comes from the distance left. Critically damped, about 0.35s to settle from rest.
 */
export const SHEET_SPRING = { stiffness: 420, damping: 41, mass: 1 } as const;
/** How far a drag past its lowest rest goes for each point the finger moves on (a rubber band). */
export const RUBBER = 0.35;
/** How far from the top the sheet starts squaring off and the black closes over the map above it. */
export const SQUARE_OFF = 64;
/** The sheet's top corners away from the top (App v8: 16). */
export const CORNER = 16;

/** How far the sheet has squared off at `y` from the top: 0 from 64 down, to 1 at the top. */
export function squaredOff(y: number): number {
  "worklet";
  return Math.min(1, Math.max(0, 1 - y / SQUARE_OFF));
}

/** Where a release at `y` moving at `velocity` (pt/s, down positive) would coast to (UIScrollView's deceleration). */
export function projected(y: number, velocity: number): number {
  "worklet";
  return y + ((velocity / 1000) * DECELERATION) / (1 - DECELERATION);
}

/**
 * The rest a release goes to: the one nearest where it would coast to, so a flick carries over any rest on the way;
 * a flick (past FLICK) always moves on at least one rest its way, and a slow let-go settles at the nearest.
 * `rests` are tops from the screen's top, any order; `from` is the rest the drag started at.
 */
export function settleAt(rests: readonly number[], from: number, y: number, velocity: number): number {
  "worklet";
  const goal = projected(y, velocity);
  let best = rests[0] ?? 0;
  for (const rest of rests) if (Math.abs(rest - goal) < Math.abs(best - goal)) best = rest;
  if (Math.abs(velocity) > FLICK) {
    const up = velocity < 0;
    const ahead = rests.filter((rest) => (up ? rest < from : rest > from));
    if (ahead.length > 0 && (up ? best >= from : best <= from)) {
      // The flick went its way: never back to where it started. The nearest rest that way.
      best = ahead.reduce((a, b) => (Math.abs(b - from) < Math.abs(a - from) ? b : a));
    }
  }
  return best;
}

/** The sheet's top for a drag to `raw`: free between the top and its lowest rest, a rubber band below; never above the top. */
export function dragTo(raw: number, lowest: number): number {
  "worklet";
  if (raw < 0) return 0;
  if (raw > lowest) return lowest + (raw - lowest) * RUBBER;
  return raw;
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
  // A prop's change (the grabber, the Map button, a tapped stack): spring there, unless a drag already put it there.
  useEffect(() => {
    const to = rests[snap];
    if (y.get() === to) return;
    y.set(reducedMotion ? to : withSpring(to, SHEET_SPRING));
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

  // Dragged or flung, all on the UI thread (no JS between the finger and the sheet): the sheet follows the finger,
  // and on release springs on from the finger's speed to where the flick would coast to. The screen hears where it
  // rests once it's there, so nothing re-renders or moves under it on the way.
  const choices = useMemo(
    () => (nearby ? [rests.full, rests.nearby, rests.peek] : [rests.full, rests.peek]),
    [nearby, rests],
  );
  const drag = { y, rests, choices, snap, nearby, reducedMotion, onSnap };
  const sheetPan = useSheetPan(drag, "feed-sheet-pan", snap !== "full");
  // Open, the feed scrolls (and pulls to refresh): only its heading drags the sheet back down.
  const headPan = useSheetPan(drag, "feed-sheet-head-pan", snap === "full");

  const full = snap === "full";
  return (
    <GestureDetector gesture={sheetPan}>
      <Animated.View testID="feed-sheet" style={[styles.sheet, { height }, moved]}>
        {/* Black over the room above the sheet, there only near the top. */}
        <Animated.View
          testID="feed-sheet-cap"
          pointerEvents="none"
          style={[styles.cap, { top: -above, height: above }, cap]}
        />
        <Animated.View testID="feed-sheet-body" style={[styles.inner, corners]}>
          <GestureDetector gesture={headPan}>
            <View>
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
          </GestureDetector>
          <View style={styles.body}>{children(full)}</View>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * The sheet's drag, as Gesture Handler's callbacks (worklets: they run on the UI thread). Built on the same
 * principles as @gorhom/bottom-sheet (MIT): follow the finger 1:1, project the release with the scroll view's
 * deceleration, spring on with the finger's velocity.
 */
function useSheetPan(
  {
    y,
    rests,
    choices,
    snap,
    nearby,
    reducedMotion,
    onSnap,
  }: {
    y: SharedValue<number>;
    rests: Record<SheetSnap, number>;
    choices: number[];
    snap: SheetSnap;
    nearby: boolean;
    reducedMotion: boolean;
    onSnap: (snap: SheetSnap) => void;
  },
  testID: string,
  enabled: boolean,
) {
  const start = useSharedValue(0);
  const lowest = rests.peek;
  const middle = rests.nearby;
  return usePanGesture({
    testID,
    enabled,
    // A vertical drag only: sideways is the filter chips' and the cards' own.
    activeOffsetY: [-8, 8],
    failOffsetX: [-16, 16],
    onBegin: (_event: PanGestureEvent) => {
      "worklet";
      // Caught mid-spring, it stops under the finger and goes on from there.
      cancelAnimation(y);
      start.set(y.get());
    },
    onUpdate: (event: PanGestureActiveEvent) => {
      "worklet";
      y.set(dragTo(start.get() + event.translationY, lowest));
    },
    onDeactivate: (event: PanGestureActiveEvent) => {
      "worklet";
      const from = start.get();
      const at = y.get();
      const to = settleAt(choices, from, at, event.velocityY);
      const next: SheetSnap = to === 0 ? "full" : nearby && to === middle ? "nearby" : "peek";
      const report = () => {
        "worklet";
        if (next !== snap) scheduleOnRN(onSnap, next);
      };
      if (reducedMotion || at === to) {
        y.set(to);
        report();
        return;
      }
      // Up to the top it stops there (no bounce past it: there's nothing under the sheet's foot to show).
      y.set(
        withSpring(
          to,
          {
            ...SHEET_SPRING,
            velocity: event.velocityY,
            overshootClamping: to === 0,
          },
          (finished) => {
            "worklet";
            if (finished) report();
          },
        ),
      );
    },
  });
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
