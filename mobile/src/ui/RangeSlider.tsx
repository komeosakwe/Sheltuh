import { useRef, useState } from "react";
import {
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewProps,
} from "react-native";
import { usePalette } from "~/theme/palette";
import { brand, TARGET_MIN } from "~/theme/tokens";

/** A thumb's drawn size (App v8's 12pt rounded-square handle); its touch target is TARGET_MIN square around it. */
const THUMB = 12;
/** The track's thickness. */
const TRACK = 2;
/** From the slider's edge to a thumb's centre at either end, and to the track's ends (App v8: 12). */
const INSET = 12;
/** From the slider's edge to the track's ends: where stop labels under it line up. */
export const RANGE_SLIDER_END_INSET = INSET;

export type Thumb = "low" | "high";

export interface RangeStops {
  low: number;
  high: number;
}

/**
 * `thumb` moved to stop `to`, within 0 to `last`, never past the other: the thumbs stay a stop apart except where
 * `mayMeet` lets them share one.
 */
export function moveThumb(range: RangeStops, thumb: Thumb, to: number, last: number, mayMeet: (stop: number) => boolean): RangeStops {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
  if (thumb === "low") return { low: clamp(to, 0, mayMeet(range.high) ? range.high : range.high - 1), high: range.high };
  return { low: range.low, high: clamp(to, mayMeet(range.low) ? range.low : range.low + 1, last) };
}

/** The stop nearest `x` points along a slider `width` wide with `count` stops. */
export function stopAt(x: number, width: number, count: number): number {
  const usable = width - 2 * INSET;
  if (usable <= 0 || count < 2) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(((x - INSET) / usable) * (count - 1))));
}

/** The thumb a touch at `x` takes: the nearer one; where they're level, the one on the side the touch is. */
function nearerThumb(x: number, range: RangeStops, width: number, count: number): Thumb {
  const lowX = centreOf(range.low, width, count);
  const highX = centreOf(range.high, width, count);
  const toLow = Math.abs(x - lowX);
  const toHigh = Math.abs(x - highX);
  if (toLow === toHigh) return x < lowX ? "low" : "high";
  return toLow < toHigh ? "low" : "high";
}

function centreOf(stop: number, width: number, count: number): number {
  const usable = Math.max(0, width - 2 * INSET);
  return INSET + (count > 1 ? (stop / (count - 1)) * usable : 0);
}

interface Props {
  /** How many stops (at least 2): 0 is the left end, count − 1 the right. */
  count: number;
  low: number;
  high: number;
  onChange: (range: RangeStops) => void;
  /** Where the two thumbs may share a stop (never, by default). */
  mayMeet?: (stop: number) => boolean;
  /** Each thumb's name for a screen reader ("Minimum price", "Maximum price"). */
  names: Record<Thumb, string>;
  /** A stop's value for a screen reader ("Free", "A$30", "A$100+"). */
  valueText: (stop: number) => string;
}

const never = () => false;

/**
 * A two-thumb range slider over `count` stops, with no dependency: RN's gesture responder on the whole 48pt-tall
 * slider, so a touch anywhere takes the nearer thumb (a tap moves it there) and a drag slides it stop by stop. Each
 * thumb is a 48pt "adjustable" element for screen readers, named and valued ("Minimum price", "Free"), that swipe
 * up or down moves a stop. Drawn in the palette in scope: the track `surfaceBorder`, the chosen part and the thumbs
 * `foreground` (black on the light sheet, as the Figma's A7). No text inside, so large text never crowds it.
 */
export function RangeSlider({ count, low, high, onChange, mayMeet = never, names, valueText }: Props) {
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const last = count - 1;

  // The drag in progress: the thumb it took, and where it started (on the slider, and on the page).
  const drag = useRef<{ thumb: Thumb; x0: number; pageX0: number } | null>(null);

  const slideTo = (thumb: Thumb, x: number) => {
    if (width <= 0) return;
    const next = moveThumb({ low, high }, thumb, stopAt(x, width, count), last, mayMeet);
    if (next.low !== low || next.high !== high) onChange(next);
  };

  // The responder system's own props (no PanResponder: these handlers are rebuilt with each render's values). A move
  // is measured on the page from where the touch began, as locationX can be relative to whatever is under the finger.
  const responder: Pick<
    ViewProps,
    | "onStartShouldSetResponder"
    | "onMoveShouldSetResponder"
    | "onResponderTerminationRequest"
    | "onResponderGrant"
    | "onResponderMove"
    | "onResponderRelease"
    | "onResponderTerminate"
  > = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    // The sheet's scroll view never takes a drag that started here.
    onResponderTerminationRequest: () => false,
    onResponderGrant: (event: GestureResponderEvent) => {
      const { locationX, pageX } = event.nativeEvent;
      const thumb = nearerThumb(locationX, { low, high }, width, count);
      drag.current = { thumb, x0: locationX, pageX0: pageX };
      slideTo(thumb, locationX);
    },
    onResponderMove: (event: GestureResponderEvent) => {
      const active = drag.current;
      if (active) slideTo(active.thumb, active.x0 + event.nativeEvent.pageX - active.pageX0);
    },
    onResponderRelease: () => {
      drag.current = null;
    },
    onResponderTerminate: () => {
      drag.current = null;
    },
  };

  const step = (thumb: Thumb) => (event: AccessibilityActionEvent) => {
    const by = event.nativeEvent.actionName === "increment" ? 1 : event.nativeEvent.actionName === "decrement" ? -1 : 0;
    if (by === 0) return;
    const range = { low, high };
    const next = moveThumb(range, thumb, range[thumb] + by, last, mayMeet);
    if (next.low !== low || next.high !== high) onChange(next);
  };

  const lowX = centreOf(low, width, count);
  const highX = centreOf(high, width, count);
  const thumb = (which: Thumb, stop: number, x: number) => (
    <View
      key={which}
      testID={`range-thumb-${which}`}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={names[which]}
      accessibilityValue={{ text: valueText(stop) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={step(which)}
      // Touches fall through to the slider, which picks the thumb (and gets its own coordinates).
      pointerEvents="box-none"
      style={[styles.target, { left: x - TARGET_MIN / 2 }]}
    >
      <View testID={`range-thumb-dot-${which}`} pointerEvents="none" style={[styles.thumb, { backgroundColor: palette.foreground }]} />
    </View>
  );

  return (
    <View
      testID="range-slider"
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
      style={styles.slider}
      {...responder}
    >
      <View testID="range-track" pointerEvents="none" style={[styles.track, styles.fullTrack, { backgroundColor: palette.surfaceBorder }]} />
      <View
        testID="range-chosen"
        pointerEvents="none"
        style={[styles.track, { left: lowX, width: Math.max(0, highX - lowX), backgroundColor: brand.signal }]}
      />
      {/* The high thumb last, so it's on top where they meet (at the left end, only it can move). */}
      {thumb("low", low, lowX)}
      {thumb("high", high, highX)}
    </View>
  );
}

const styles = StyleSheet.create({
  slider: { height: TARGET_MIN, justifyContent: "center" },
  track: { position: "absolute", top: (TARGET_MIN - TRACK) / 2, height: TRACK, borderRadius: TRACK / 2 },
  fullTrack: { left: RANGE_SLIDER_END_INSET, right: RANGE_SLIDER_END_INSET },
  target: { position: "absolute", top: 0, width: TARGET_MIN, height: TARGET_MIN, alignItems: "center", justifyContent: "center" },
  thumb: { width: THUMB, height: THUMB, borderRadius: 4, boxShadow: "0px 2px 6px rgba(0, 0, 0, 0.35)" },
});
