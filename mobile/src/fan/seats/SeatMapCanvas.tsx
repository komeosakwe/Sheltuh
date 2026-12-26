import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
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
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Defs, Ellipse, G, Line, Path, Pattern, Rect, Text as SvgText } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import type { Bounds, FlatSeat } from "~/shared";
import { fonts, radius, space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { MAP_COLOURS, markColour, seatLayers, WHEELCHAIR_PATHS } from "./draw";
import type { SeatModel } from "./model";
import {
  buildSeatIndex,
  clampView,
  fitView,
  GLYPHS_FROM_PX,
  mapBounds,
  MAX_K,
  minK,
  NUMBERS_FROM_PX,
  seatAt,
  seatInBounds,
  seatPx,
  SELECT_FROM_PX,
  tapAction,
  tapRadius,
  visibleBounds,
  zoomAbout,
  ZOOM_STEP,
  type Size,
  type View as MapView,
} from "./viewport";

/** What the picker can ask of the map: the zoom buttons, section chips and "show my seats". */
export interface SeatMapControl {
  zoomBy(factor: number): void;
  fitAll(): void;
  fitBounds(bounds: Bounds): void;
  /** Whether zoom in / zoom out can go further (the buttons say they're at a limit). */
  limits(): { canZoomIn: boolean; canZoomOut: boolean };
}

interface Props {
  model: SeatModel;
  unavailable: ReadonlySet<number>;
  selected: ReadonlySet<string>;
  onSeat: (seat: FlatSeat) => void;
  reducedMotion: boolean;
  /** What a screen reader hears for the map: it's one image (the List is the accessible route, §5.3). */
  accessibilityLabel: string;
  controlRef?: Ref<SeatMapControl | null>;
  /** The view settled (after a gesture, a button or a fit): the picker updates the zoom buttons and the hint. */
  onViewSettled?: (info: { seatPx: number; canZoomIn: boolean; canZoomOut: boolean }) => void;
}

/** The drawn map reaches this far past the canvas on each side (of its size), so a pan shows seats, not blank paper. */
const OVERDRAW = 0.35;
/** Button, chip and tap-to-zoom moves (§6): 200ms on the brand's ease; none under Reduce Motion. */
const MOVE = { duration: 200, easing: Easing.bezier(0.2, 0.7, 0.2, 1) } as const;

/**
 * The seat map (docs/design/seating.md §5.3): the venue's seats on a cream plate, tiers told apart by pattern, the
 * buyer's seats in Signal Orange with a check, unavailable seats grey with an ×. One finger pans, two pinch (no
 * inertia); a tap below SELECT_FROM_PX zooms in, from it chooses the seat. Only the seats in sight are drawn, batched
 * into a path per look, and redrawn when the view settles; while a finger moves the map, the drawn map is only
 * transformed on the UI thread.
 */
export function SeatMapCanvas({ model, unavailable, selected, onSeat, reducedMotion, accessibilityLabel, controlRef, onViewSettled }: Props) {
  const [canvas, setCanvas] = useState<Size | null>(null);
  const [view, setView] = useState<MapView | null>(null);
  const map = useMemo(() => ({ width: model.template.width, height: model.template.height }), [model.template]);
  const index = useMemo(() => buildSeatIndex(model.seats), [model.seats]);

  // The live transform over the drawn map: p → s·p + (dx, dy), from the canvas's top left. Identity once settled.
  const s = useSharedValue(1);
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const pinching = useSharedValue(false);
  const pinchStart = useSharedValue({ s: 1, dx: 0, dy: 0, fx: 0, fy: 0 });
  // The settled view's zoom limits, as live scale factors (the pinch stops there).
  const scaleRange = useSharedValue({ lo: 0, hi: Infinity });

  const viewRef = useRef<MapView | null>(null);
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setCanvas((previous) => (previous && previous.width === width && previous.height === height ? previous : { width, height }));
  };

  // The whole map fitted on first layout and for a new map; a new canvas size keeps the view within range.
  const fittedFor = useRef<SeatModel["template"] | null>(null);
  useEffect(() => {
    if (!canvas) return;
    if (fittedFor.current !== model.template) {
      fittedFor.current = model.template;
      setView(fitView(mapBounds(map), canvas));
      return;
    }
    setView((previous) => (previous ? clampView(previous, map, canvas) : fitView(mapBounds(map), canvas)));
  }, [canvas, map, model.template]);

  // A new settled view is drawn with the transform back at identity (in the same commit, so nothing jumps).
  useLayoutEffect(() => {
    if (!view || !canvas) return;
    s.set(1);
    dx.set(0);
    dy.set(0);
    scaleRange.set({ lo: minK(map, canvas) / view.k, hi: MAX_K / view.k });
    onViewSettled?.({
      seatPx: seatPx(view.k),
      canZoomIn: view.k < MAX_K - 1e-6,
      canZoomOut: view.k > minK(map, canvas) + 1e-6,
    });
  }, [view, canvas, map, s, dx, dy, scaleRange, onViewSettled]);

  /** The gesture ended: its transform becomes the settled view (clamped). Safe to call twice. */
  const settle = useCallback(() => {
    const current = viewRef.current;
    if (!current || !canvas) return;
    const k = current.k * s.get();
    const next = clampView({ k, tx: current.tx * s.get() + dx.get(), ty: current.ty * s.get() + dy.get() }, map, canvas);
    setView(next);
  }, [canvas, map, s, dx, dy]);

  /** Move to `target`, animated unless Reduce Motion is on; settled at the end. */
  const moveTo = useCallback(
    (target: MapView) => {
      const current = viewRef.current;
      if (!current) return;
      if (reducedMotion) {
        setView(target);
        return;
      }
      const scale = target.k / current.k;
      const done = (finished?: boolean) => {
        "worklet";
        if (finished) scheduleOnRN(setView, target);
      };
      s.set(withTiming(scale, MOVE));
      dx.set(withTiming(target.tx - current.tx * scale, MOVE));
      dy.set(withTiming(target.ty - current.ty * scale, MOVE, done));
    },
    [reducedMotion, s, dx, dy],
  );

  useImperativeHandle(
    controlRef,
    () => ({
      zoomBy(factor: number) {
        const current = viewRef.current;
        if (!current || !canvas) return;
        moveTo(zoomAbout(current, factor, { x: canvas.width / 2, y: canvas.height / 2 }, map, canvas));
      },
      fitAll() {
        if (canvas) moveTo(fitView(mapBounds(map), canvas));
      },
      fitBounds(bounds: Bounds) {
        if (canvas) moveTo(clampView(fitView(bounds, canvas), map, canvas));
      },
      limits() {
        const current = viewRef.current;
        if (!current || !canvas) return { canZoomIn: false, canZoomOut: false };
        return { canZoomIn: current.k < MAX_K - 1e-6, canZoomOut: current.k > minK(map, canvas) + 1e-6 };
      },
    }),
    [canvas, map, moveTo],
  );

  const onTap = useCallback(
    (x: number, y: number) => {
      const current = viewRef.current;
      if (!current || !canvas) return;
      const action = tapAction(current, { x, y }, map, canvas);
      if (action.kind === "zoom") {
        moveTo(action.view);
        return;
      }
      const seat = seatAt(index, action.at, tapRadius(current.k));
      if (seat) onSeat(seat);
    },
    [canvas, map, index, moveTo, onSeat],
  );

  const pan = usePanGesture({
    testID: "seat-map-pan",
    maxPointers: 2,
    onUpdate: (event: PanGestureActiveEvent) => {
      "worklet";
      // While two fingers pinch, the pinch's focal point moves the map; the pan only adds its own steps after.
      if (pinching.get()) return;
      dx.set(dx.get() + event.changeX);
      dy.set(dy.get() + event.changeY);
    },
    onDeactivate: () => {
      "worklet";
      scheduleOnRN(settle);
    },
  });
  const pinch = usePinchGesture({
    testID: "seat-map-pinch",
    onActivate: (event: PinchGestureActiveEvent) => {
      "worklet";
      pinching.set(true);
      pinchStart.set({ s: s.get(), dx: dx.get(), dy: dy.get(), fx: event.focalX, fy: event.focalY });
    },
    onUpdate: (event: PinchGestureActiveEvent) => {
      "worklet";
      const start = pinchStart.get();
      const range = scaleRange.get();
      const scale = Math.min(range.hi, Math.max(range.lo, start.s * event.scale));
      // The map point under the fingers when the pinch began stays under them.
      const qx = (start.fx - start.dx) / start.s;
      const qy = (start.fy - start.dy) / start.s;
      s.set(scale);
      dx.set(event.focalX - scale * qx);
      dy.set(event.focalY - scale * qy);
    },
    onDeactivate: () => {
      "worklet";
      pinching.set(false);
      scheduleOnRN(settle);
    },
  });
  const tap = useTapGesture({
    testID: "seat-map-tap",
    maxDistance: 10,
    runOnJS: true,
    onActivate: (event: TapGestureEvent) => onTap(event.x, event.y),
  });
  const moves = useSimultaneousGestures(pan, pinch);
  const gesture = useCompetingGestures(moves, tap);

  const live = useAnimatedStyle(() => ({
    transform: [{ translateX: dx.get() }, { translateY: dy.get() }, { scale: s.get() }],
  }));

  return (
    <View style={styles.canvas} onLayout={onLayout} accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      {canvas && view ? (
        <GestureDetector gesture={gesture}>
          <View style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Animated.View style={[StyleSheet.absoluteFill, styles.origin, live]}>
              <SeatDrawing model={model} view={view} canvas={canvas} unavailable={unavailable} selected={selected} />
            </Animated.View>
          </View>
        </GestureDetector>
      ) : null}
    </View>
  );
}

/** The patterns' ids (one map on screen at a time). */
const PATTERN = { dots: "seat-dots", hatch: "seat-hatch", cross: "seat-cross" } as const;

/** The drawn map for a settled view: the seats in sight, with the glyphs and labels their size allows. */
function SeatDrawing({
  model,
  view,
  canvas,
  unavailable,
  selected,
}: {
  model: SeatModel;
  view: MapView;
  canvas: Size;
  unavailable: ReadonlySet<number>;
  selected: ReadonlySet<string>;
}) {
  const px = seatPx(view.k);
  const glyphs = px >= GLYPHS_FROM_PX;
  const numbers = px >= NUMBERS_FROM_PX;
  // The drawing covers the canvas plus OVERDRAW each side, in map units.
  const extraX = canvas.width * OVERDRAW;
  const extraY = canvas.height * OVERDRAW;
  const width = canvas.width + 2 * extraX;
  const height = canvas.height + 2 * extraY;
  const vb = { x: (-extraX - view.tx) / view.k, y: (-extraY - view.ty) / view.k, w: width / view.k, h: height / view.k };
  const inSight = useMemo(() => {
    const bounds = visibleBounds({ k: view.k, tx: view.tx + extraX, ty: view.ty + extraY }, { width, height });
    return model.seats.filter((seat) => seatInBounds(seat, bounds));
  }, [model.seats, view, extraX, extraY, width, height]);
  const layers = useMemo(
    () => seatLayers({ seats: inSight, unavailable, selected, tierById: model.tierById, treatments: model.treatments, glyphs, numbers }),
    [inSight, unavailable, selected, model.tierById, model.treatments, glyphs, numbers],
  );
  /** A screen size in points, in map units at this zoom (labels stay 12pt whatever the zoom). */
  const pt = (n: number) => n / view.k;
  const stroke = px < SELECT_FROM_PX ? pt(1) : pt(1.5);
  const stage = model.template.stage;
  const labelSize = pt(12);

  return (
    <Svg
      width={width}
      height={height}
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      style={{ position: "absolute", left: -extraX, top: -extraY }}
    >
      <Defs>
        <Pattern id={PATTERN.dots} patternUnits="userSpaceOnUse" width={6} height={6}>
          <Rect width={6} height={6} fill={MAP_COLOURS.white} />
          <Rect x={2.25} y={2.25} width={1.5} height={1.5} fill={MAP_COLOURS.ink} />
        </Pattern>
        <Pattern id={PATTERN.hatch} patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(45)">
          <Rect width={5} height={5} fill={MAP_COLOURS.white} />
          <Line x1={0} y1={0} x2={0} y2={5} stroke={MAP_COLOURS.ink} strokeWidth={1.5} />
        </Pattern>
        <Pattern id={PATTERN.cross} patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(45)">
          <Rect width={5} height={5} fill={MAP_COLOURS.white} />
          <Line x1={0} y1={0} x2={0} y2={5} stroke={MAP_COLOURS.ink} strokeWidth={1.25} />
          <Line x1={0} y1={0} x2={5} y2={0} stroke={MAP_COLOURS.ink} strokeWidth={1.25} />
        </Pattern>
      </Defs>
      <Rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill={MAP_COLOURS.paper} />
      {stage ? (
        <G>
          {stage.shape === "ellipse" ? (
            <Ellipse cx={stage.x + stage.width / 2} cy={stage.y + stage.height / 2} rx={stage.width / 2} ry={stage.height / 2} fill={MAP_COLOURS.ink} />
          ) : (
            <Rect x={stage.x} y={stage.y} width={stage.width} height={stage.height} rx={8} fill={MAP_COLOURS.ink} />
          )}
          <SvgText
            x={stage.x + stage.width / 2}
            y={stage.y + stage.height / 2}
            fill={MAP_COLOURS.paper}
            fontFamily={fonts.medium}
            fontSize={labelSize}
            textAnchor="middle"
            alignmentBaseline="middle"
          >
            {stage.label}
          </SvgText>
        </G>
      ) : null}
      {layers.unavailable ? (
        <Path d={layers.unavailable} fill={MAP_COLOURS.unavailableFill} stroke={MAP_COLOURS.unavailableMark} strokeWidth={pt(1)} />
      ) : null}
      {layers.available.outline ? <Path d={layers.available.outline} fill={MAP_COLOURS.white} stroke={MAP_COLOURS.ink} strokeWidth={stroke} /> : null}
      {layers.available.dots ? <Path d={layers.available.dots} fill={`url(#${PATTERN.dots})`} stroke={MAP_COLOURS.ink} strokeWidth={stroke} /> : null}
      {layers.available.hatch ? <Path d={layers.available.hatch} fill={`url(#${PATTERN.hatch})`} stroke={MAP_COLOURS.ink} strokeWidth={stroke} /> : null}
      {layers.available.cross ? <Path d={layers.available.cross} fill={`url(#${PATTERN.cross})`} stroke={MAP_COLOURS.ink} strokeWidth={stroke} /> : null}
      {layers.available.solid ? <Path d={layers.available.solid} fill={MAP_COLOURS.ink} stroke={MAP_COLOURS.ink} strokeWidth={stroke} /> : null}
      {layers.selected ? <Path d={layers.selected} fill={MAP_COLOURS.selected} stroke={MAP_COLOURS.ink} strokeWidth={pt(2)} /> : null}
      {layers.plates ? <Path d={layers.plates} fill={MAP_COLOURS.white} /> : null}
      {layers.checks ? (
        <Path d={layers.checks} fill="none" stroke={MAP_COLOURS.ink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      ) : null}
      {layers.crosses ? <Path d={layers.crosses} fill="none" stroke={MAP_COLOURS.unavailableMark} strokeWidth={2} strokeLinecap="round" /> : null}
      {layers.labelled.map(({ seat, state, treatment }) => {
        const colour = markColour(state, treatment);
        if (seat.kind === "wheelchair") {
          const scale = (24 * 0.65) / 24;
          return (
            <G key={seat.id} transform={`translate(${seat.x - 12 * scale} ${seat.y - 12 * scale}) scale(${scale})`}>
              {WHEELCHAIR_PATHS.map((d) => (
                <Path key={d} d={d} fill="none" stroke={colour} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
              ))}
            </G>
          );
        }
        return (
          <SvgText
            key={seat.id}
            x={seat.x}
            y={seat.y}
            fill={colour}
            fontFamily={fonts.medium}
            fontSize={seat.kind === "companion" ? 12 : px >= 40 ? pt(14) : pt(12)}
            textAnchor="middle"
            alignmentBaseline="middle"
          >
            {seat.kind === "companion" ? "C" : seat.seat}
          </SvgText>
        );
      })}
      {glyphs
        ? model.rows.map((row) => {
            if (!row.label || row.seats.length === 0) return null;
            const first = row.seats[0] as FlatSeat;
            const last = row.seats[row.seats.length - 1] as FlatSeat;
            if (!seatInBounds(first, { minX: vb.x, minY: vb.y, maxX: vb.x + vb.w, maxY: vb.y + vb.h }) &&
              !seatInBounds(last, { minX: vb.x, minY: vb.y, maxX: vb.x + vb.w, maxY: vb.y + vb.h })) {
              return null;
            }
            const len = Math.hypot(last.x - first.x, last.y - first.y);
            const ux = len > 0 ? (last.x - first.x) / len : 1;
            const uy = len > 0 ? (last.y - first.y) / len : 0;
            const gap = 12 + pt(8) + pt(6);
            return (
              <G key={row.key}>
                <SvgText x={first.x - ux * gap} y={first.y - uy * gap} fill={MAP_COLOURS.unavailableMark} fontFamily={fonts.regular} fontSize={labelSize} textAnchor="middle" alignmentBaseline="middle">
                  {row.label}
                </SvgText>
                <SvgText x={last.x + ux * gap} y={last.y + uy * gap} fill={MAP_COLOURS.unavailableMark} fontFamily={fonts.regular} fontSize={labelSize} textAnchor="middle" alignmentBaseline="middle">
                  {row.label}
                </SvgText>
              </G>
            );
          })
        : null}
      {model.template.sections.map((section) => (
        <SvgText
          key={section.id}
          x={section.labelAnchor.x}
          y={section.labelAnchor.y}
          fill={MAP_COLOURS.ink}
          fontFamily={fonts.semibold}
          fontSize={labelSize}
          textAnchor="middle"
          alignmentBaseline="middle"
        >
          {section.label}
        </SvgText>
      ))}
    </Svg>
  );
}

/** The caption at overview (§5.3): what a tap does, hidden once seats can be chosen by tapping. */
export function MapHint({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <View style={styles.hint} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <AppText variant="metaS" style={{ color: MAP_COLOURS.ink }}>
        Tap a section to zoom in
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1, overflow: "hidden", backgroundColor: MAP_COLOURS.paper },
  origin: { transformOrigin: "left top" },
  hint: {
    position: "absolute",
    left: space(1.5),
    bottom: space(1.5),
    paddingHorizontal: space(1),
    paddingVertical: space(0.5),
    borderRadius: radius.control,
    backgroundColor: MAP_COLOURS.paper,
  },
});

export { ZOOM_STEP };
