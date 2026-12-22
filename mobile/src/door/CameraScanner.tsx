import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import {
  AccessibilityInfo,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type LayoutRectangle,
  type PressableInstance,
} from "react-native";
import { isInsideReticle, RETICLE_MIN_RATIO, RETICLE_RATIO, type DetectedBox } from "~/shared";
import { usePalette } from "~/theme/palette";
import { radius, space, strokeControl, TARGET_MIN } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { DoorIcon } from "./DoorIcon";

/** Said when the camera comes on, and when it's turned off. */
export const CAMERA_ON = "Camera on. Hold the ticket’s QR code inside the frame.";
export const CAMERA_OFF = "Camera off. You can still type codes below.";

interface Size {
  width: number;
  height: number;
}

/** The live controls (Torch, Stop camera) sit this far in from the slot's edges, this far apart. */
export const CONTROLS_INSET = space(1);
export const CONTROLS_GAP = space(2);

/**
 * Height kept clear of the controls over the camera, above and below the centred reticle, so they never cover a
 * corner: 2 × (48 + 8). The web's RETICLE_CONTROLS_CLEARANCE_PX, for the app's 48pt controls.
 */
export const RETICLE_CONTROLS_CLEARANCE = 2 * (TARGET_MIN + CONTROLS_INSET);

/**
 * The reticle (the web's `reticleSide`, docs/design/check-in.md §4): a centred square, RETICLE_RATIO of the shorter
 * side, but short enough to stay clear of the controls, and never under RETICLE_MIN_RATIO. It's both what's drawn
 * and where a decode counts. When the controls don't fit over the camera they're a row along the slot's bottom,
 * `controlsBand` tall: the reticle is then centred in the camera above them, with no clearance needed.
 */
export function reticleIn(slot: Size, controlsBand = 0): DetectedBox {
  const area = { width: slot.width, height: Math.max(0, slot.height - controlsBand) };
  const shorter = Math.min(area.width, area.height);
  const clearance = controlsBand > 0 ? 0 : RETICLE_CONTROLS_CLEARANCE;
  const side = Math.max(RETICLE_MIN_RATIO * shorter, Math.min(RETICLE_RATIO * shorter, area.height - clearance));
  return { x: (area.width - side) / 2, y: (area.height - side) / 2, width: side, height: side };
}

/**
 * Whether the controls fit over the camera: one row, inset from both edges, no taller than a 48pt target (so the
 * reticle's clearance holds). At large text sizes they don't, and go under the camera instead. Measured on the
 * controls themselves, whose size doesn't depend on where they are, so the choice never flips back and forth.
 */
export function controlsFitOver(slotWidth: number, controls: readonly Size[]): boolean {
  const width = controls.reduce((sum, control) => sum + control.width, 0) + CONTROLS_GAP * (controls.length - 1) + 2 * CONTROLS_INSET;
  return width <= slotWidth + 0.5 && controls.every((control) => control.height <= TARGET_MIN + 0.5);
}

function sizeOf(event: LayoutChangeEvent): Size {
  const { width, height } = event.nativeEvent.layout;
  return { width, height };
}

function sameSize(a: Size | undefined, b: Size): boolean {
  return a !== undefined && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

/**
 * Whether a decode counts: its centre inside the reticle, so a poster at the edge of the frame isn't scanned.
 * expo-camera reports the code's bounds in the view's own points on iOS (AVFoundation's preview layer converts
 * them) and Android (divided by the screen density). Bounds can be empty (no geometry) or, on some phone we
 * haven't seen, in another space; when they can't be placed inside the view the decode is taken rather than lost.
 */
export function decodeCounts(bounds: BarcodeScanningResult["bounds"] | undefined, slot: Size | null, controlsBand = 0): boolean {
  if (!slot || slot.width <= 0 || slot.height <= 0 || !bounds) return true;
  const box = { x: bounds.origin.x, y: bounds.origin.y, width: bounds.size.width, height: bounds.size.height };
  if (!(box.width > 0 && box.height > 0)) return true;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (!(cx >= 0 && cy >= 0 && cx <= slot.width && cy <= slot.height)) return true;
  return isInsideReticle(box, reticleIn(slot, controlsBand));
}

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => setActive(next === "active"));
    return () => subscription.remove();
  }, []);
  return active;
}

interface Props {
  /** Decodes are wanted now (not while a request is out or a panel holds the door). */
  accepting: boolean;
  onDecoded: (data: string) => void;
  /** A result panel or "Checking…", over the camera. */
  overlay: ReactNode;
}

/**
 * The scanner slot (docs/design/check-in.md §5.A3): the camera's permission, then the rear camera reading QR
 * codes only, with a static reticle, a Torch toggle and Stop camera. Without the camera (not allowed yet, turned
 * off in Settings, failing, or stopped), typing a code below still works, and its result shows here. Nothing is
 * recorded: the camera's frames never leave the phone, only a decoded ticket code is sent. The camera stops while
 * the app is in the background.
 */
export function CameraScanner({ accepting, onDecoded, overlay }: Props) {
  const palette = usePalette();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const active = useAppActive();
  // Back from Settings (or anywhere): the permission may have changed there.
  useEffect(() => {
    if (active) void getPermission().catch(() => undefined);
  }, [active, getPermission]);
  const [torch, setTorch] = useState(false);
  const [mountError, setMountError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [slot, setSlot] = useState<LayoutRectangle | null>(null);
  const [asking, setAsking] = useState(false);
  // Turned off by the person at the door: the camera unmounts (and the torch with it) until Start camera.
  const [stopped, setStopped] = useState(false);
  const stopRef = useRef<PressableInstance>(null);
  const startRef = useRef<PressableInstance>(null);
  const toggled = useRef<"stop" | "start" | null>(null);
  const [controlSizes, setControlSizes] = useState<{ torch?: Size; stop?: Size }>({});
  const [band, setBand] = useState(0);

  const live = permission?.granted === true && !mountError && !stopped;
  const below = Boolean(slot && controlSizes.torch && controlSizes.stop && !controlsFitOver(slot.width, [controlSizes.torch, controlSizes.stop]));
  const controlsBand = live && below ? band : 0;
  const previewHeight = slot ? Math.max(240, Math.round(slot.width * 0.75)) : 240;
  const minHeight = previewHeight + controlsBand;

  // Said as the camera comes on. After Stop or Start, the button that replaced the pressed one takes VoiceOver's
  // focus first, then the change is said after it (queued), so neither cuts the other off.
  useEffect(() => {
    const toggle = toggled.current;
    toggled.current = null;
    if (toggle === "stop") return focusOn(startRef, () => announceQueued(CAMERA_OFF));
    if (toggle === "start") return focusOn(stopRef, () => announceQueued(CAMERA_ON));
    if (live) AccessibilityInfo.announceForAccessibility(CAMERA_ON);
  }, [live, stopped]);

  function stop() {
    toggled.current = "stop";
    setTorch(false);
    setStopped(true);
  }

  function start() {
    toggled.current = "start";
    setStopped(false);
  }

  function measured(control: "torch" | "stop") {
    return (event: LayoutChangeEvent) => {
      const size = sizeOf(event);
      setControlSizes((sizes) => (sameSize(sizes[control], size) ? sizes : { ...sizes, [control]: size }));
    };
  }

  let body: ReactNode;
  if (!permission) {
    body = <State title="Checking the camera…" />;
  } else if (!permission.granted && permission.canAskAgain) {
    body = (
      <State
        title="Scan tickets with your camera"
        body="Next, your phone will ask to use the camera. Nothing is recorded: only the ticket code is sent to check it."
        action={{
          label: "Continue",
          busy: asking,
          onPress: () => {
            setAsking(true);
            void requestPermission().finally(() => setAsking(false));
          },
        }}
      />
    );
  } else if (!permission.granted) {
    body = (
      <State
        alert
        title="Camera access is off"
        body="Turn on Camera for Sheltüh in Settings, then come back. Until then, type codes below."
        action={{ label: "Open Settings", onPress: () => void Linking.openSettings() }}
        actionRole="link"
      />
    );
  } else if (mountError) {
    body = (
      <State
        alert
        title="The camera couldn’t start"
        body="Close any other app using the camera, then try again. Until then, type codes below."
        action={{
          label: "Try again",
          onPress: () => {
            setMountError(false);
            setAttempt((n) => n + 1);
          },
        }}
      />
    );
  } else if (stopped) {
    body = <State title="Camera off" body="You can still type codes below." action={{ label: "Start camera", onPress: start }} actionRef={startRef} />;
  } else {
    const reticle = slot ? reticleIn(slot, controlsBand) : null;
    body = (
      <>
        <CameraView
          key={attempt}
          testID="door-camera"
          style={StyleSheet.absoluteFill}
          facing="back"
          active={active}
          enableTorch={torch && active}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={
            accepting
              ? (scanned: BarcodeScanningResult) => {
                  if (decodeCounts(scanned.bounds, slot, controlsBand)) onDecoded(scanned.data);
                }
              : undefined
          }
          onMountError={() => setMountError(true)}
        />
        {reticle ? (
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.reticle, { left: reticle.x, top: reticle.y, width: reticle.width, height: reticle.height, borderColor: palette.foreground }]}
          />
        ) : null}
        {/* Under a result the controls are covered: VoiceOver mustn't find them there. When they don't fit over the
            camera in one row, they're a row of their own along the bottom, and the slot grows by its height. */}
        <View
          testID="camera-controls"
          style={[styles.controls, below ? [styles.controlsBelow, { backgroundColor: palette.surface }] : styles.controlsOver]}
          onLayout={below ? (event) => setBand(event.nativeEvent.layout.height) : undefined}
          accessibilityElementsHidden={Boolean(overlay)}
          importantForAccessibility={overlay ? "no-hide-descendants" : "auto"}
        >
          <Pressable
            onLayout={measured("torch")}
            accessibilityRole="switch"
            accessibilityLabel="Torch"
            accessibilityHint="For paper tickets. Turn it off for phone screens: it glares."
            accessibilityState={{ checked: torch }}
            onPress={() => setTorch((on) => !on)}
            style={({ pressed }) => [
              styles.control,
              { backgroundColor: torch ? palette.accent : palette.background, borderColor: palette.foreground },
              pressed && styles.pressed,
            ]}
          >
            {/* The check's room is kept while it's off, so turning the torch on doesn't move Stop camera. */}
            {torch ? <DoorIcon name="check" size={20} color={palette.accentForeground} /> : <View testID="torch-icon-room" style={styles.iconRoom} />}
            <AppText variant="button" style={{ color: torch ? palette.accentForeground : palette.foreground }}>
              Torch
            </AppText>
          </Pressable>
          <Pressable
            ref={stopRef}
            onLayout={measured("stop")}
            accessibilityRole="button"
            accessibilityLabel="Stop camera"
            accessibilityHint="Turns off the camera and torch"
            onPress={stop}
            style={({ pressed }) => [styles.control, { backgroundColor: palette.background, borderColor: palette.foreground }, pressed && styles.pressed]}
          >
            <AppText variant="button" style={{ color: palette.foreground }}>
              Stop camera
            </AppText>
          </Pressable>
        </View>
      </>
    );
  }

  return (
    <View
      testID="scanner-slot"
      style={[styles.slot, { minHeight, backgroundColor: palette.surface }]}
      onLayout={(event) => setSlot(event.nativeEvent.layout)}
    >
      {/* The camera stays running under a result (no restart between scans); a camera message gives way to it. */}
      {overlay && !live ? null : body}
      {overlay ? <View style={[styles.overlay, { minHeight }]}>{overlay}</View> : null}
    </View>
  );
}

function State({
  title,
  body,
  action,
  alert = false,
  actionRole,
  actionRef,
}: {
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void; busy?: boolean };
  /** The action's button, for moving VoiceOver's focus to it. */
  actionRef?: Ref<PressableInstance>;
  alert?: boolean;
  actionRole?: "link";
}) {
  const palette = usePalette();
  return (
    <View style={styles.state} accessibilityRole={alert ? "alert" : undefined}>
      <View style={styles.stateTitle}>
        {alert ? <DoorIcon name="alert" size={20} color={palette.danger} /> : null}
        <AppText variant="heading" accessibilityRole="header" style={styles.flexText}>
          {title}
        </AppText>
      </View>
      {body ? <AppText tone="muted">{body}</AppText> : null}
      {action ? (
        <Button
          ref={actionRef}
          label={action.label}
          onPress={action.onPress}
          busy={action.busy}
          hint={actionRole === "link" ? "Opens the Settings app" : undefined}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { overflow: "hidden", justifyContent: "center", borderRadius: radius.card },
  overlay: { flexGrow: 1 },
  state: { padding: space(2), rowGap: space(1.5) },
  stateTitle: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  flexText: { flexShrink: 1 },
  reticle: { position: "absolute", borderWidth: 3, borderRadius: radius.control },
  // Right-aligned, and wrapping rather than running off the slot's left edge (then they're below the camera).
  controls: { position: "absolute", flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: CONTROLS_GAP },
  controlsOver: { left: CONTROLS_INSET, right: CONTROLS_INSET, bottom: CONTROLS_INSET },
  controlsBelow: { left: 0, right: 0, bottom: 0, padding: CONTROLS_INSET },
  iconRoom: { width: 20, height: 20 },
  control: {
    minHeight: TARGET_MIN,
    minWidth: TARGET_MIN,
    paddingHorizontal: space(2),
    borderRadius: radius.control,
    borderWidth: strokeControl,
    flexDirection: "row",
    alignItems: "center",
    columnGap: space(1),
  },
  pressed: { opacity: 0.8 },
});
