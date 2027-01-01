import { useCallback, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
  type PanGestureActiveEvent,
  type PinchGestureActiveEvent,
  type TapGestureEvent,
} from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

/** The most a photo zooms (as iOS's pinch in the viewer). */
export const MAX_ZOOM = 3;
/** A double tap zooms to this. */
export const DOUBLE_TAP_ZOOM = 2;
const MOVE = { duration: 200 };

interface Props {
  width: number;
  height: number;
  /** The viewer's page is the one shown: one paged away from goes back to whole. */
  active: boolean;
  reducedMotion: boolean;
  /** Zoomed in (the viewer stops paging while it is, so a drag moves the photo). */
  onZoomChange: (zoomed: boolean) => void;
  children: ReactNode;
}

/**
 * A photo that zooms on Android (iOS's viewer uses its scroll view's own pinch): pinch to 3×, a double tap to 2× where
 * it was tapped (and back to whole), and a drag to move about while zoomed. The photo never leaves its page's edges.
 * Gestures only: a screen reader pages with Previous and Next, and Share opens the photo elsewhere, where it zooms too.
 */
export function ZoomablePhoto({ width, height, active, reducedMotion, onZoomChange, children }: Props) {
  // The transform about the page's centre: p → s·p + (x, y).
  const s = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ s: 1, x: 0, y: 0, fx: 0, fy: 0 });
  const zoomed = useSharedValue(false);

  // Drags move the photo only while it's zoomed: whole, they page the viewer.
  const [dragging, setDragging] = useState(false);
  const report = useCallback(
    (next: boolean) => {
      setDragging(next);
      onZoomChange(next);
    },
    [onZoomChange],
  );

  const moveTo = useCallback(
    (scale: number, tx: number, ty: number) => {
      "worklet";
      if (reducedMotion) {
        s.set(scale);
        x.set(tx);
        y.set(ty);
      } else {
        s.set(withTiming(scale, MOVE));
        x.set(withTiming(tx, MOVE));
        y.set(withTiming(ty, MOVE));
      }
      const now = scale > 1;
      if (now !== zoomed.get()) {
        zoomed.set(now);
        scheduleOnRN(report, now);
      }
    },
    [reducedMotion, s, x, y, zoomed, report],
  );

  // Paged away from: whole again.
  useEffect(() => {
    if (!active && zoomed.get()) moveTo(1, 0, 0);
  }, [active, moveTo, zoomed]);

  const halfW = width / 2;
  const halfH = height / 2;
  const clampX = (tx: number, scale: number) => {
    "worklet";
    const room = (width * (scale - 1)) / 2;
    return Math.min(room, Math.max(-room, tx));
  };
  const clampY = (ty: number, scale: number) => {
    "worklet";
    const room = (height * (scale - 1)) / 2;
    return Math.min(room, Math.max(-room, ty));
  };

  const pinch = usePinchGesture({
    testID: "photo-pinch",
    onActivate: (event: PinchGestureActiveEvent) => {
      "worklet";
      start.set({ s: s.get(), x: x.get(), y: y.get(), fx: event.focalX - halfW, fy: event.focalY - halfH });
    },
    onUpdate: (event: PinchGestureActiveEvent) => {
      "worklet";
      const from = start.get();
      const scale = Math.min(MAX_ZOOM, Math.max(1, from.s * event.scale));
      // The point of the photo under the fingers when the pinch began stays under them.
      const fx = event.focalX - halfW;
      const fy = event.focalY - halfH;
      s.set(scale);
      x.set(fx - (scale * (from.fx - from.x)) / from.s);
      y.set(fy - (scale * (from.fy - from.y)) / from.s);
    },
    onDeactivate: () => {
      "worklet";
      const scale = s.get() < 1.05 ? 1 : s.get();
      moveTo(scale, clampX(x.get(), scale), clampY(y.get(), scale));
    },
  });
  const pan = usePanGesture({
    testID: "photo-pan",
    enabled: dragging,
    maxPointers: 1,
    onUpdate: (event: PanGestureActiveEvent) => {
      "worklet";
      if (!zoomed.get()) return;
      x.set(clampX(x.get() + event.changeX, s.get()));
      y.set(clampY(y.get() + event.changeY, s.get()));
    },
  });
  const doubleTap = useTapGesture({
    testID: "photo-double-tap",
    numberOfTaps: 2,
    maxDistance: 20,
    onActivate: (event: TapGestureEvent) => {
      "worklet";
      if (zoomed.get()) {
        moveTo(1, 0, 0);
        return;
      }
      // The tapped point comes to where it was, at 2×.
      const fx = event.x - halfW;
      const fy = event.y - halfH;
      moveTo(DOUBLE_TAP_ZOOM, clampX(-fx, DOUBLE_TAP_ZOOM), clampY(-fy, DOUBLE_TAP_ZOOM));
    },
  });
  const gesture = useCompetingGestures(useSimultaneousGestures(pinch, pan), doubleTap);

  const live = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: s.get() }] }));

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.page, { width, height }]}>
        <Animated.View style={[{ width, height }, live]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  page: { overflow: "hidden" },
});
