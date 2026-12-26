import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Counters, COUNT_QUIET_AFTER_RESULT_MS, FewScanned } from "~/door/Counters";
import { DoorEventList } from "~/door/DoorEventList";
import { DoorSettings } from "~/door/DoorSettings";
import { parseDoorEvents } from "~/door/cached-door-events";
import { reachabilityConfig } from "~/door/net-reachability";
import { groupDoorEvents } from "~/door/picker";
import { useState, type ReactElement } from "react";
import { AccessibilityInfo, Alert, AppState, Linking, StyleSheet, Text, type AlertButton, type AlertOptions, type HostInstance } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, SignInNotRenewedError } from "~/api/client";
import {
  CAMERA_OFF,
  CAMERA_ON,
  CAMERA_RESTARTING,
  CameraScanner,
  controlsFitOver,
  decodeCounts,
  RETICLE_CONTROLS_CLEARANCE,
  reticleIn,
} from "~/door/CameraScanner";
import type { AppDoorResult } from "~/door/door-result";
import { announcementFor, panelCopy } from "~/door/door-words";
import { ManualEntry } from "~/door/ManualEntry";
import { focusTarget, markReviewedPrompt, NeedsReview, reviewLines } from "~/door/NeedsReview";
import type { DoorEntry } from "~/door/offline/store";
import { RecentScans } from "~/door/RecentScans";
import { ResultPanel } from "~/door/ResultPanel";
import { signOutWarning } from "~/door/sign-out";
import { reasonError, undoErrorOutcome } from "~/door/undo-reason";
import { UndoSheet } from "~/door/UndoSheet";
import type { CheckInResult, UndoTarget } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { door, doorTones } from "~/theme/tokens";
import { focusOn } from "~/ui/announce";
import { admitted, deferred, EARLIER, EVENT_ID, logEntry, NOW, summary, TICKET } from "./door-fixtures";

// expo-camera, faked: the permission the hook reports, and the props CameraView was last given.
type Permission = { granted: boolean; canAskAgain: boolean; status: string; expires: "never" };
let mockPermission: Permission | null = null;
const mockRequestPermission = jest.fn();
const mockGetPermission = jest.fn(async () => mockPermission);
let mockCameraProps: Record<string, unknown> | null = null;
/** How many times a camera was mounted, and whether it then says it's ready, as a real one does. */
let mockCameraMounts = 0;
let mockCameraGetsReady = true;
jest.mock("expo-camera", () => {
  const { createElement, useEffect } = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    useCameraPermissions: () => [mockPermission, mockRequestPermission, mockGetPermission],
    CameraView: (props: Record<string, unknown>) => {
      mockCameraProps = props;
      useEffect(() => {
        mockCameraMounts += 1;
        if (mockCameraGetsReady) (mockCameraProps?.onCameraReady as (() => void) | undefined)?.();
      }, []);
      return createElement(View, { testID: "door-camera" });
    },
  };
});

// Moving VoiceOver's focus is faked (its own test is below): the element it was sent to is read from its ref (Jest's
// host components keep their props), and what's said after the move waits for `finishFocus`, as for the frame.
jest.mock("~/ui/announce", () => ({ ...jest.requireActual<typeof import("~/ui/announce")>("~/ui/announce"), focusOn: jest.fn() }));
let afterFocus: (() => void)[] = [];
function finishFocus() {
  const pending = afterFocus;
  afterFocus = [];
  for (const after of pending) after();
}

/** The props of the element VoiceOver's focus was last sent to. */
function focusedProps(): { accessibilityLabel?: string; children?: unknown } | undefined {
  const ref = jest.mocked(focusOn).mock.calls.at(-1)?.[0];
  const target: unknown = ref?.current;
  return target && typeof target === "object" && "props" in target ? (target.props as { accessibilityLabel?: string; children?: unknown }) : undefined;
}

const SCAN = { code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" };
const ZONE = "Australia/Melbourne";
const shown = { includeHiddenElements: true } as const;

function wrapped(node: ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={door}>{node}</PaletteScope>
    </SafeAreaProvider>
  );
}

function wrap(node: ReactElement) {
  return render(wrapped(node));
}

beforeEach(() => {
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  // React Native's Jest setup makes these mocks already, so spying returns the same one: its calls are cleared here.
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
  // The app is in the foreground (the camera only runs then).
  Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" });
  mockPermission = null;
  mockCameraProps = null;
  mockCameraMounts = 0;
  mockCameraGetsReady = true;
  mockRequestPermission.mockReset().mockResolvedValue({ granted: true });
  afterFocus = [];
  jest.mocked(focusOn).mockReset().mockImplementation((_ref, after) => {
    if (after) afterFocus.push(after);
    return () => undefined;
  });
});
afterEach(() => jest.restoreAllMocks());

const permission = (granted: boolean, canAskAgain: boolean): Permission => ({
  granted,
  canAskAgain,
  status: granted ? "granted" : canAskAgain ? "undetermined" : "denied",
  expires: "never",
});

/** Lays the slot out at 390×292, as on an iPhone. */
async function layOut() {
  await fireEvent(screen.getByTestId("scanner-slot"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 292 } } });
}

/** The camera reads a code (by default one it can't place, which counts). */
const read = (data: string, bounds = { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } }) =>
  act(async () => (mockCameraProps?.onBarcodeScanned as (r: unknown) => void)({ data, type: "qr", cornerPoints: [], bounds }));

describe("the camera scanner", () => {
  it("asks for the camera only on a tap, saying what it's for", async () => {
    mockPermission = permission(false, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    expect(screen.getByRole("header", { name: "Scan tickets with your camera" })).toBeTruthy();
    expect(screen.getByText("Next, your phone will ask to use the camera. Nothing is recorded: only the ticket code is sent to check it.")).toBeTruthy();
    expect(mockRequestPermission).not.toHaveBeenCalled();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    // Apple's HIG: a screen before the system prompt mustn't say "Allow".
    expect(screen.queryByText(/allow/i)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  });

  it("denied for good: says so, offers Settings, and leaves typing to the field below", async () => {
    mockPermission = permission(false, false);
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    expect(screen.getByRole("header", { name: "Camera access is off" })).toBeTruthy();
    expect(screen.getByText("Turn on Camera for Sheltüh in Settings, then come back. Until then, type codes below.")).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Open Settings" }));
    expect(openSettings).toHaveBeenCalled();
  });

  it("allowed: the rear camera reads QR codes only, and says it's on", async () => {
    mockPermission = permission(true, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    expect(screen.getByTestId("door-camera")).toBeTruthy();
    expect(mockCameraProps).toMatchObject({ facing: "back", barcodeScannerSettings: { barcodeTypes: ["qr"] }, enableTorch: false });
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Camera started. Hold the ticket’s QR code inside the frame. If nothing scans, restart the camera.");
  });

  it("takes a code centred in the reticle and ignores one at the edge of the frame", async () => {
    mockPermission = permission(true, true);
    const onDecoded = jest.fn();
    await wrap(<CameraScanner accepting onDecoded={onDecoded} overlay={null} />);
    await layOut();
    const scan = (r: unknown) => act(async () => (mockCameraProps?.onBarcodeScanned as (r: unknown) => void)(r));
    await scan({ data: "SH1:7KQM-2HXD", type: "qr", cornerPoints: [], bounds: { origin: { x: 150, y: 100 }, size: { width: 90, height: 90 } } });
    expect(onDecoded).toHaveBeenCalledWith("SH1:7KQM-2HXD");
    await scan({ data: "SH1:ABCD-EFGH", type: "qr", cornerPoints: [], bounds: { origin: { x: 0, y: 0 }, size: { width: 40, height: 40 } } });
    expect(onDecoded).toHaveBeenCalledTimes(1);
  });

  it("drops codes while it isn't taking them, without turning the native reader off (which rebuilds the camera)", async () => {
    mockPermission = permission(true, true);
    const onDecoded = jest.fn();
    const view = await wrap(<CameraScanner accepting onDecoded={onDecoded} overlay={null} />);
    await view.rerender(wrapped(<CameraScanner accepting={false} onDecoded={onDecoded} overlay={null} />));
    await read("SH1:7KQM-2HXD");
    expect(onDecoded).not.toHaveBeenCalled();
    await view.rerender(wrapped(<CameraScanner accepting onDecoded={onDecoded} overlay={null} />));
    await read("SH1:7KQM-2HXD");
    expect(onDecoded).toHaveBeenCalledTimes(1);
    expect(mockCameraMounts).toBe(1);
  });

  it("the torch is a toggle with a fixed name", async () => {
    mockPermission = permission(true, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    const torch = screen.getByRole("switch", { name: "Torch" });
    expect(torch.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(torch);
    expect(screen.getByRole("switch", { name: "Torch" }).props.accessibilityState).toMatchObject({ checked: true });
    expect(mockCameraProps?.enableTorch).toBe(true);
  });

  it("Stop camera unmounts it with the torch off, says so, and Start camera brings it back", async () => {
    mockPermission = permission(true, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    await fireEvent.press(screen.getByRole("switch", { name: "Torch" }));
    expect(mockCameraProps?.enableTorch).toBe(true);
    jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();

    await fireEvent.press(screen.getByRole("button", { name: "Stop camera" }));
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Torch" })).toBeNull();
    expect(screen.getByRole("header", { name: "Camera off" })).toBeTruthy();
    expect(screen.getByText("You can still type codes below.")).toBeTruthy();
    // VoiceOver's focus goes to Start camera, which replaced Stop; "Camera off" is said after the move, queued.
    expect(focusOn).toHaveBeenCalledTimes(1);
    expect(focusedProps()?.accessibilityLabel).toBe("Start camera");
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
    finishFocus();
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith(CAMERA_OFF, { queue: true });
    jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mockClear();

    mockCameraProps = null;
    await fireEvent.press(screen.getByRole("button", { name: "Start camera" }));
    expect(screen.getByRole("button", { name: "Stop camera" })).toBeTruthy();
    expect(focusOn).toHaveBeenCalledTimes(2);
    expect(focusedProps()?.accessibilityLabel).toBe("Stop camera");
    // "Camera on" waits until it is: half a second between two cameras, then ready.
    finishFocus();
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
    expect(await screen.findByTestId("door-camera")).toBeTruthy();
    // The torch stayed off: it doesn't come back on with the camera.
    expect(mockCameraProps).toMatchObject({ enableTorch: false });
    expect(screen.getByRole("switch", { name: "Torch" }).props.accessibilityState).toMatchObject({ checked: false });
    expect(focusOn).toHaveBeenCalledTimes(2);
    // Queued, so it doesn't cut off "Stop camera, button".
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    // Said once "ready" has rendered, which can be just after the camera is found.
    await waitFor(() => expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith(CAMERA_ON, { queue: true }));
    expect(screen.getByRole("button", { name: "Stop camera" }).props.accessibilityHint).toBe("Turns off the camera and torch");
  });

  it("the reticle keeps clear of the controls over the camera (the web's rule, for 48pt controls)", () => {
    expect(RETICLE_CONTROLS_CLEARANCE).toBe(112);
    // A 320pt phone's slot (288 wide, 240 tall): 70% would be 168, but the controls leave 240 − 112.
    expect(reticleIn({ width: 288, height: 240 })).toEqual({ x: 80, y: 56, width: 128, height: 128 });
    // A 390pt phone's: 180, not 204.
    expect(reticleIn({ width: 390, height: 292 }).width).toBe(180);
    // A tall slot keeps 70% of its shorter side.
    expect(reticleIn({ width: 300, height: 600 }).width).toBeCloseTo(210);
    // Never under half the shorter side.
    expect(reticleIn({ width: 600, height: 200 }).width).toBe(100);
    // Controls in a row of their own under the camera (120pt): centred in the camera above, at 70%, no clearance.
    const above = reticleIn({ width: 288, height: 336 }, 120);
    expect(above.width).toBeCloseTo(151.2);
    expect(above.y).toBeCloseTo((216 - 151.2) / 2);
    // Decodes go by the same reticle.
    const centredAbove = { origin: { x: 134, y: 98 }, size: { width: 20, height: 20 } };
    expect(decodeCounts(centredAbove, { width: 288, height: 336 }, 120)).toBe(true);
    const inTheBand = { origin: { x: 134, y: 290 }, size: { width: 20, height: 20 } };
    expect(decodeCounts(inTheBand, { width: 288, height: 336 }, 120)).toBe(false);
  });

  it("the controls sit over the camera when they fit in one 48pt row, and under it when they don't", async () => {
    expect(controlsFitOver(288, [{ width: 110, height: 48 }, { width: 130, height: 48 }])).toBe(true);
    // Too wide for one row inside the 8pt insets with the 16pt gap.
    expect(controlsFitOver(288, [{ width: 130, height: 48 }, { width: 130, height: 48 }])).toBe(false);
    // Taller than a 48pt target (large text): over the camera they'd cover the reticle.
    expect(controlsFitOver(390, [{ width: 110, height: 60 }, { width: 130, height: 60 }])).toBe(false);

    mockPermission = permission(true, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    await fireEvent(screen.getByTestId("scanner-slot"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 240 } } });
    const layOutControl = (name: "Torch" | "Stop camera", width: number, height: number) =>
      fireEvent(screen.getByRole(name === "Torch" ? "switch" : "button", { name }), "layout", { nativeEvent: { layout: { x: 0, y: 0, width, height } } });
    const controls = () => StyleSheet.flatten(screen.getByTestId("camera-controls").props.style);
    const slotHeight = () => StyleSheet.flatten(screen.getByTestId("scanner-slot").props.style).minHeight;

    await layOutControl("Torch", 110, 48);
    await layOutControl("Stop camera", 130, 48);
    expect(controls()).toMatchObject({ left: 8, right: 8, bottom: 8 });
    expect(slotHeight()).toBe(240);

    // Large text: they don't fit, so they're a row along the bottom and the slot grows by its height.
    await layOutControl("Torch", 150, 72);
    await layOutControl("Stop camera", 190, 72);
    expect(controls()).toMatchObject({ left: 0, right: 0, bottom: 0, padding: 8 });
    await fireEvent(screen.getByTestId("camera-controls"), "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 168 } } });
    expect(slotHeight()).toBe(240 + 168);
  });

  it("the torch's check has room kept while it's off, so turning it on doesn't move Stop camera", async () => {
    mockPermission = permission(true, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    // The 20pt check's room, empty while off; the check takes it when on.
    expect(StyleSheet.flatten(screen.getByTestId("torch-icon-room").props.style)).toMatchObject({ width: 20, height: 20 });
    await fireEvent.press(screen.getByRole("switch", { name: "Torch" }));
    expect(screen.queryByTestId("torch-icon-room")).toBeNull();
  });

  it("stopped: a typed code's result still shows in the slot, and Camera off comes back after it", async () => {
    mockPermission = permission(true, true);
    const view = await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    await fireEvent.press(screen.getByRole("button", { name: "Stop camera" }));
    await view.rerender(wrapped(<CameraScanner accepting={false} onDecoded={jest.fn()} overlay={<Text>LET IN</Text>} />));
    expect(screen.getByText("LET IN")).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Camera off" })).toBeNull();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    await view.rerender(wrapped(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />));
    expect(screen.getByRole("button", { name: "Start camera" })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
  });

  it("a camera that won't start: says so, and Try again starts it afresh", async () => {
    mockPermission = permission(true, true);
    mockCameraGetsReady = false;
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    await act(async () => (mockCameraProps?.onMountError as (e: { message: string }) => void)({ message: "busy" }));
    expect(await screen.findByRole("header", { name: "The camera couldn’t start" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("door-camera")).toBeTruthy();
    expect(mockCameraMounts).toBe(2);
  });

  it.each([
    ["centred", { origin: { x: 150, y: 100 }, size: { width: 90, height: 90 } }, true],
    ["at the edge", { origin: { x: 0, y: 0 }, size: { width: 40, height: 40 } }, false],
    ["with no geometry (zero bounds)", { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } }, true],
    ["outside the view (another coordinate space)", { origin: { x: 2000, y: 3000 }, size: { width: 200, height: 200 } }, true],
  ])("decodeCounts: a code %s", (_label, bounds, counts) => {
    expect(decodeCounts(bounds, { width: 390, height: 292 })).toBe(counts);
  });
});

describe("the camera scanner never looks live when it can't scan", () => {
  const said = () => jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.map(([message]) => message);
  const isLive = () => screen.queryByTestId("camera-reticle", shown) !== null;
  const mountFails = () => act(async () => (mockCameraProps?.onMountError as (e: { message: string }) => void)({ message: "Camera session was reset" }));
  let appState: (state: string) => void;

  async function pass(ms: number) {
    await act(async () => jest.advanceTimersByTime(ms));
  }

  async function open(props: { accepting?: boolean; onDecoded?: (data: string) => void } = {}) {
    const view = await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} {...props} />);
    await layOut();
    return view;
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    mockPermission = permission(true, true);
    const listeners = new Set<(state: "active" | "inactive" | "background") => void>();
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      listeners.add(listener as (state: "active" | "inactive" | "background") => void);
      return { remove: () => listeners.delete(listener as (state: "active" | "inactive" | "background") => void) } as ReturnType<typeof AppState.addEventListener>;
    });
    appState = (state) => listeners.forEach((listener) => listener(state as "active"));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("isn't live, or said to be on, until the camera says it's ready", async () => {
    mockCameraGetsReady = false;
    await open();
    expect(isLive()).toBe(false);
    expect(screen.getByRole("header", { name: "Starting the camera…" })).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    await act(async () => (mockCameraProps?.onCameraReady as () => void)());
    expect(isLive()).toBe(true);
    expect(screen.queryByText("Starting the camera…")).toBeNull();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(CAMERA_ON);
  });

  it("never ready: starts once more by itself, then says it didn't start", async () => {
    mockCameraGetsReady = false;
    await open();
    await pass(10_000);
    expect(said()).toEqual([CAMERA_RESTARTING]);
    // The old camera is gone before the new one is mounted.
    expect(screen.queryByTestId("door-camera")).toBeNull();
    await pass(500);
    expect(mockCameraMounts).toBe(2);
    await pass(10_000);
    expect(screen.getByRole("header", { name: "The camera didn’t start" })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(said().at(-1)).toMatch(/^The camera didn’t start\. Tickets aren’t being scanned\./);
    mockCameraGetsReady = true;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await pass(500);
    expect(isLive()).toBe(true);
  });

  it("the session stops while live: restarted once by itself; again within two minutes, said to have stopped", async () => {
    await open();
    expect(isLive()).toBe(true);
    await mountFails();
    expect(isLive()).toBe(false);
    expect(said()).toEqual([CAMERA_RESTARTING]);
    await pass(500);
    expect(isLive()).toBe(true);
    expect(said()).toEqual([CAMERA_RESTARTING, CAMERA_ON]);
    await mountFails();
    expect(screen.getByRole("header", { name: "The camera stopped" })).toBeTruthy();
    expect(isLive()).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Resume camera" }));
    await pass(500);
    expect(isLive()).toBe(true);
    // Two minutes on, it may restart itself again.
    await pass(120_000);
    await mountFails();
    await pass(500);
    expect(isLive()).toBe(true);
  });

  it.each(["inactive", "background"])("back from %s (a call, another app): a new camera, live only once it's ready", async (away) => {
    await open();
    await act(async () => appState(away));
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(isLive()).toBe(false);
    // Time away isn't time spent failing to start.
    await pass(60_000);
    expect(said()).toEqual([]);
    mockCameraGetsReady = false;
    await act(async () => appState("active"));
    await pass(0);
    expect(mockCameraMounts).toBe(2);
    expect(isLive()).toBe(false);
    await act(async () => (mockCameraProps?.onCameraReady as () => void)());
    expect(isLive()).toBe(true);
  });

  it("back in the app with a camera that had failed, or was turned off: it waits for its button", async () => {
    await open();
    await mountFails();
    await pass(500);
    await mountFails();
    expect(screen.getByRole("header", { name: "The camera stopped" })).toBeTruthy();
    const mounts = mockCameraMounts;
    const awayAndBack = async () => {
      await act(async () => appState("background"));
      await act(async () => appState("active"));
      await pass(1000);
    };
    await awayAndBack();
    expect(mockCameraMounts).toBe(mounts);
    await fireEvent.press(screen.getByRole("button", { name: "Resume camera" }));
    await pass(500);
    expect(isLive()).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Stop camera" }));
    await awayAndBack();
    expect(mockCameraMounts).toBe(mounts + 1);
    expect(screen.getByRole("button", { name: "Start camera" })).toBeTruthy();
  });

  it("the permission goes while it's live: says so, with no camera", async () => {
    const view = await open();
    mockPermission = permission(false, false);
    await view.rerender(wrapped(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />));
    expect(screen.getByRole("header", { name: "Camera access is off" })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
  });

  it("the door not taking codes, with nothing over the camera to say so: not shown as live", async () => {
    const view = await open({ accepting: false });
    // A moment of it is normal, between a scan and its answer.
    expect(isLive()).toBe(true);
    await pass(1000);
    expect(isLive()).toBe(false);
    expect(screen.getByRole("header", { name: "Not scanning yet" })).toBeTruthy();
    await view.rerender(wrapped(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />));
    expect(isLive()).toBe(true);
  });

  it("no code read for a minute: says so beside Restart camera, until any code is read", async () => {
    await open();
    expect(screen.getByRole("button", { name: "Not scanning? Restart camera" })).toBeTruthy();
    await pass(55_000);
    expect(screen.queryByText("No codes read for over a minute.")).toBeNull();
    // A poster's code at the edge isn't a scan, but it shows the camera reads.
    await read("https://example.com", { origin: { x: 0, y: 0 }, size: { width: 40, height: 40 } });
    await pass(55_000);
    expect(screen.queryByText("No codes read for over a minute.")).toBeNull();
    await pass(10_000);
    expect(screen.getByText("No codes read for over a minute.")).toBeTruthy();
    await read("SH1:7KQM-2HXD");
    expect(screen.queryByText("No codes read for over a minute.")).toBeNull();
  });

  it("Restart camera takes the old one out before a new one starts, however often it's pressed", async () => {
    await open();
    const restart = () => fireEvent.press(screen.getByRole("button", { name: "Not scanning? Restart camera" }));
    await restart();
    await restart();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(isLive()).toBe(false);
    await pass(500);
    expect(mockCameraMounts).toBe(2);
    expect(isLive()).toBe(true);
    expect(said()).toEqual([CAMERA_ON]);
  });
});

describe("few tickets checked in, well into the event (the web's rule)", () => {
  const event = summary().event;
  const midway = Date.parse(event.startsAt) + 31 * 60_000;
  afterEach(() => {
    jest.useRealTimers();
  });

  it("says how few, and says it once to VoiceOver without the numbers", async () => {
    jest.useFakeTimers({ now: midway });
    await wrap(<FewScanned summary={summary({ checkedIn: 2, ticketsSold: 140, recent: [] })} unsynced={0} />);
    expect(screen.getByText("Only 2 of 140 tickets are checked in. If more people are already inside, their tickets weren’t scanned.")).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledTimes(1);
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith(
      "Few tickets are checked in. If more people are already inside, their tickets weren’t scanned.",
      { queue: true },
    );
  });

  it.each([
    ["before half an hour in", midway - 2 * 60_000, 2, 0],
    ["once a tenth are checked in", midway, 14, 0],
    ["when this phone's unsynced let-ins make up the tenth", midway, 2, 12],
    ["after the event", Date.parse(event.endsAt), 2, 0],
  ])("says nothing %s", async (_label, now, checkedIn, unsynced) => {
    jest.useFakeTimers({ now });
    await wrap(<FewScanned summary={summary({ checkedIn, ticketsSold: 140, recent: [] })} unsynced={unsynced} />);
    expect(screen.queryByText(/tickets are checked in/)).toBeNull();
  });

  it("says nothing while people are being let in, and says it once that stops", async () => {
    jest.useFakeTimers({ now: midway });
    const at = (minutesAgo: number) => [logEntry({ at: new Date(midway - minutesAgo * 60_000).toISOString() })];
    const { rerender } = await wrap(<FewScanned summary={summary({ checkedIn: 2, ticketsSold: 140, recent: at(9) })} unsynced={0} />);
    expect(screen.queryByText(/tickets are checked in/)).toBeNull();
    await rerender(wrapped(<FewScanned summary={summary({ checkedIn: 2, ticketsSold: 140, recent: at(10) })} unsynced={0} />));
    expect(screen.getByText(/^Only 2 of 140 tickets are checked in/)).toBeTruthy();
  });
});

describe("moving VoiceOver's focus", () => {
  const { focusOn: realFocusOn } = jest.requireActual<typeof import("~/ui/announce")>("~/ui/announce");

  it("sends the focus event a frame later (a just-mounted view is there by then), then says what follows", () => {
    jest.useFakeTimers();
    // Stands in for the native view (only its identity matters to the mocked AccessibilityInfo).
    const element = {} as HostInstance;
    const ref: { current: HostInstance | null } = { current: null };
    const said = jest.fn();
    realFocusOn(ref, said);
    expect(AccessibilityInfo.sendAccessibilityEvent).not.toHaveBeenCalled();
    ref.current = element;
    jest.advanceTimersByTime(16);
    expect(AccessibilityInfo.sendAccessibilityEvent).toHaveBeenCalledWith(element, "focus");
    expect(said).toHaveBeenCalledTimes(1);
    expect(jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mock.invocationCallOrder[0]).toBeLessThan(said.mock.invocationCallOrder[0]);
    jest.useRealTimers();
  });

  it("cancelled before the frame, does nothing", () => {
    jest.useFakeTimers();
    jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mockClear();
    const said = jest.fn();
    const cancel = realFocusOn({ current: {} as HostInstance }, said);
    cancel();
    jest.advanceTimersByTime(16);
    expect(AccessibilityInfo.sendAccessibilityEvent).not.toHaveBeenCalled();
    expect(said).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});

describe("the result panel", () => {
  const handlers = () => ({
    onRetry: jest.fn(),
    onDismiss: jest.fn(),
    onSignIn: jest.fn(),
    onBack: jest.fn(),
    onLetInOffline: jest.fn(),
    onUndo: jest.fn(),
    onPauseChange: jest.fn(),
  });
  const buttons = () => screen.queryAllByRole("button").map((b) => b.props.accessibilityLabel as string);
  const server = (result: CheckInResult, ownAgoMs: number | null = null): AppDoorResult => ({ kind: "server", scan: SCAN, result, ownAgoMs });

  async function show(result: AppDoorResult, retrying = false, saving = false) {
    const h = handlers();
    await wrap(<ResultPanel result={result} retrying={retrying} saving={saving} timeZone={ZONE} {...h} />);
    return h;
  }

  it("admitted: LET IN on the green fill, the ticket, and no actions", async () => {
    await show(server(admitted));
    expect(screen.getByRole("header", { name: "LET IN" })).toBeTruthy();
    expect(screen.getByText("Checked in")).toBeTruthy();
    expect(screen.getByText("General admission")).toBeTruthy();
    expect(screen.getByText("Ticket 2 of 3 · Code ends 2HXD")).toBeTruthy();
    expect(buttons()).toEqual([]);
    expect(screen.getByTestId("result-panel")).toHaveStyle({ backgroundColor: doorTones.admit });
  });

  it("a seated ticket names its seat, larger", async () => {
    await show(server({ ...admitted, ticket: { ...TICKET, seat: { section: "Stalls", row: "F", seat: "12", kind: "standard" } } }));
    expect(screen.getByText("Stalls · Row F · Seat 12")).toBeTruthy();
  });

  it("already checked in: DON'T LET IN on red, when, and Undo for its admission", async () => {
    jest.useFakeTimers({ now: NOW });
    const h = await show(server({ outcome: "already_checked_in", ticket: TICKET, checkedInAt: EARLIER, checkInId: "c1" }, 4000));
    expect(screen.getByRole("header", { name: "DON’T LET IN" })).toBeTruthy();
    expect(screen.getByText("First checked in 8:42 pm (14 min ago)")).toBeTruthy();
    expect(screen.getByText("Checked in on this phone 4 sec ago.")).toBeTruthy();
    expect(screen.getByTestId("result-panel")).toHaveStyle({ backgroundColor: doorTones.refuse });
    expect(buttons()).toEqual(["Scan next", "Undo check-in"]);
    await fireEvent.press(screen.getByRole("button", { name: "Undo check-in" }));
    expect(h.onUndo).toHaveBeenCalledWith({ checkInId: "c1", at: EARLIER, codeLast4: "2HXD", ticketTypeName: "General admission" });
    jest.useRealTimers();
  });

  it("wrong event names it in bold", async () => {
    await show(server({ outcome: "other_event", ticket: TICKET, otherEventTitle: "Late Show" }));
    expect(screen.getByText("Late Show")).toHaveStyle({ fontFamily: "InstrumentSans-SemiBold" });
    expect(buttons()).toEqual(["Scan next"]);
  });

  it.each<[string, ApiError, string, string[]]>([
    ["network", new ApiError(0, "x"), "Couldn’t reach Sheltüh. Nothing was marked. Retry when you have signal.", ["Retry", "Scan another"]],
    ["429", new ApiError(429, "x"), "Too many scans in the last few minutes. Nothing was marked. Wait a few seconds, then retry.", ["Retry", "Scan another"]],
    ["5xx", new ApiError(502, "x"), "Sheltüh had a problem. Nothing was marked. Retry in a moment.", ["Retry", "Scan another"]],
    ["400", new ApiError(400, "x"), "This scan couldn’t be sent. Nothing was marked. Type the code below instead.", ["Scan another"]],
    [
      "an expired sign-in",
      new SignInNotRenewedError(),
      "Your sign-in has expired and couldn’t be renewed. Nothing was marked. Check your connection, then check again: if the sign-in is good, the scan is sent again.",
      ["Check again", "Scan another"],
    ],
    [
      "401",
      new ApiError(401, "x"),
      "Sheltüh didn’t accept this sign-in. Nothing was marked. Check again: if it’s still good, the scan is sent again.",
      ["Check again", "Scan another"],
    ],
    ["404", new ApiError(404, "x"), "This account can’t check people in for this event. Nothing was marked.", ["Back to your events", "Scan another"]],
  ])("Not verified, %s: the amber frame, why, and the right actions", async (_label, error, detail, actions) => {
    const { unverifiedReasonOf } = jest.requireActual<typeof import("~/door/scan-errors")>("~/door/scan-errors");
    await show({ kind: "unverified", scan: SCAN, reason: unverifiedReasonOf(error) });
    expect(screen.getByRole("header", { name: "NOT VERIFIED" })).toBeTruthy();
    expect(screen.getByText("Don’t let in yet")).toBeTruthy();
    expect(screen.getByText(detail)).toBeTruthy();
    expect(buttons()).toEqual(actions);
    expect(screen.getByTestId("result-panel")).toHaveStyle({ borderColor: doorTones.hold, backgroundColor: door.background });
  });

  it("retrying: Retry is busy and the panel stays", async () => {
    await show({ kind: "unverified", scan: SCAN, reason: "network" }, true);
    expect(buttons()).toEqual(["Retrying…", "Scan another"]);
    expect(screen.getByRole("button", { name: "Retrying…" }).props.accessibilityState).toMatchObject({ busy: true });
  });

  it("an outcome this build doesn't know fails closed: Not verified, only Scan another", async () => {
    await show(server({ ...admitted, outcome: "admitted_vip" } as unknown as CheckInResult));
    expect(screen.getByRole("header", { name: "NOT VERIFIED" })).toBeTruthy();
    expect(screen.queryByText("LET IN")).toBeNull();
    expect(screen.getByText("Sheltüh sent an answer this app doesn’t recognise. Update the app, then check the code again.")).toBeTruthy();
    expect(buttons()).toEqual(["Scan another"]);
  });

  it("offline: amber, can't verify, Retry first, then the staff's two choices", async () => {
    const h = await show({ kind: "offline", scan: SCAN, reason: "network", problem: null });
    expect(screen.getByRole("header", { name: "OFFLINE" })).toBeTruthy();
    expect(screen.getByText("Can’t verify")).toBeTruthy();
    expect(buttons()).toEqual(["Retry", "Let in, check later", "Don’t let in"]);
    await fireEvent.press(screen.getByRole("button", { name: "Retry" }));
    expect(h.onRetry).toHaveBeenCalled();
    expect(screen.getByTestId("result-panel")).toHaveStyle({ borderColor: doorTones.hold });
    await fireEvent.press(screen.getByRole("button", { name: "Let in, check later" }));
    expect(h.onLetInOffline).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Don’t let in" }));
    expect(h.onDismiss).toHaveBeenCalled();
  });

  it("offline and full: no let-in", async () => {
    await show({ kind: "offline", scan: SCAN, reason: "network", problem: "full" });
    expect(buttons()).toEqual(["Retry", "Don’t let in"]);
  });

  it("offline, retrying: Retry says Retrying… (never Saving…); saving a let-in only holds the buttons", async () => {
    await show({ kind: "offline", scan: SCAN, reason: "network", problem: null }, true);
    expect(buttons()).toEqual(["Retrying…", "Let in, check later", "Don’t let in"]);
    expect(screen.queryByText("Saving…")).toBeNull();
  });

  it("offline, saving: the labels stay, every button waits", async () => {
    await show({ kind: "offline", scan: SCAN, reason: "network", problem: null }, false, true);
    expect(buttons()).toEqual(["Retry", "Let in, check later", "Don’t let in"]);
    for (const button of screen.getAllByRole("button")) expect(button.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("scanned on this phone: refused with no override", async () => {
    await show({ kind: "seen-here", scan: SCAN, sighting: { how: "queued", at: Date.parse(EARLIER), pending: true } });
    expect(screen.getByRole("header", { name: "DON’T LET IN" })).toBeTruthy();
    expect(screen.getByText("Scanned on this phone")).toBeTruthy();
    expect(screen.getByText("Let in offline on this phone at 8:42 pm. Sheltüh hasn’t checked it yet.")).toBeTruthy();
    expect(buttons()).toEqual(["Scan next"]);
  });

  it("queued: amber, never green, and no actions", async () => {
    await show({ kind: "queued", scan: SCAN });
    expect(screen.getByRole("header", { name: "OFFLINE" })).toBeTruthy();
    expect(screen.getByText("Let in, check later")).toBeTruthy();
    expect(screen.queryByText("LET IN")).toBeNull();
    expect(buttons()).toEqual([]);
  });

  it("a finger on the panel pauses its countdown", async () => {
    const h = await show(server({ outcome: "invalid" }));
    await fireEvent(screen.getByTestId("result-panel"), "touchStart");
    expect(h.onPauseChange).toHaveBeenLastCalledWith(true);
    await fireEvent(screen.getByTestId("result-panel"), "touchEnd");
    expect(h.onPauseChange).toHaveBeenLastCalledWith(false);
  });
});

describe("the door's words", () => {
  it("says the web's announcements, and the app's for the Offline door", () => {
    expect(announcementFor({ kind: "server", scan: SCAN, result: admitted, ownAgoMs: null }, ZONE)).toBe("Let in. General admission, ticket 2 of 3.");
    expect(announcementFor({ kind: "foreign" }, ZONE)).toBe("Don’t let in. Not a Sheltüh ticket.");
    expect(announcementFor({ kind: "unverified", scan: SCAN, reason: "network" }, ZONE)).toBe(
      "Not verified. Don’t let in yet. Couldn’t reach Sheltüh. Retry when you have signal.",
    );
    expect(announcementFor({ kind: "server", scan: SCAN, result: { outcome: "vip" } as unknown as CheckInResult, ownAgoMs: null }, ZONE)).toBe(
      "Not verified. Don’t let in yet. Update the app, then check the code again.",
    );
    expect(announcementFor({ kind: "offline", scan: SCAN, reason: "network", problem: null }, ZONE)).toBe(
      "Offline. Can’t verify. Let in, check later, or don’t let in.",
    );
    expect(announcementFor({ kind: "queued", scan: SCAN }, ZONE)).toBe("Let in offline. Sheltüh checks it when this phone is back online.");
    expect(announcementFor({ kind: "seen-here", scan: SCAN, sighting: { how: "admitted", at: Date.parse(EARLIER), pending: false } }, ZONE)).toBe(
      "Don’t let in. Checked in on this phone at 8:42 pm.",
    );
  });

  it("names a foreign QR code without sending it", () => {
    expect(panelCopy({ kind: "foreign" }, NOW, ZONE)).toEqual({
      headline: "Don’t let in",
      reason: "Not a Sheltüh ticket",
      lines: [{ text: "This QR code isn’t a Sheltüh ticket. Ask for the ticket email or the Sheltüh confirmation page." }],
    });
  });
});

describe("typing a code", () => {
  it("refuses what isn't a code, says why, and sends nothing", async () => {
    const onSubmit = jest.fn();
    await wrap(<ManualEntry busy={false} onSubmit={onSubmit} />);
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "hello");
    await fireEvent.press(screen.getByRole("button", { name: "Check" }));
    const error = "That’s not a ticket code. Codes have 8 letters and numbers, like 7KQM-2HXD.";
    expect(screen.getByText(error, shown)).toBeTruthy();
    expect(screen.getByLabelText(`Type a code. ${error}`)).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(error);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends the canonical code; clears after an answer, keeps it after Not verified", async () => {
    const onSubmit = jest.fn().mockResolvedValueOnce("unverified").mockResolvedValueOnce("verified");
    await wrap(<ManualEntry busy={false} onSubmit={onSubmit} />);
    const field = screen.getByLabelText("Type a code");
    await fireEvent.changeText(field, " sh1:7kqm 2hxd ");
    await fireEvent.press(screen.getByRole("button", { name: "Check" }));
    expect(onSubmit).toHaveBeenCalledWith("7KQM-2HXD");
    await waitFor(() => expect(screen.getByLabelText("Type a code").props.value).toBe(" sh1:7kqm 2hxd "));
    await fireEvent(screen.getByLabelText("Type a code"), "submitEditing");
    await waitFor(() => expect(screen.getByLabelText("Type a code").props.value).toBe(""));
  });

  it("busy: Check says Checking… and sends nothing more", async () => {
    const onSubmit = jest.fn();
    await wrap(<ManualEntry busy onSubmit={onSubmit} />);
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "7KQM-2HXD");
    expect(screen.getByRole("button", { name: "Checking…" })).toBeTruthy();
    await fireEvent(screen.getByLabelText("Type a code"), "submitEditing");
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("undo", () => {
  const target: UndoTarget = { checkInId: "c1", at: EARLIER, codeLast4: "2HXD", ticketTypeName: "General admission" };

  async function open(onSubmit = jest.fn().mockResolvedValue({ ok: true })) {
    const onClose = jest.fn();
    const onSignIn = jest.fn();
    await wrap(<UndoSheet target={target} timeZone={ZONE} onClose={onClose} onSubmit={onSubmit} onSignIn={onSignIn} />);
    return { onSubmit, onClose, onSignIn };
  }

  it("says what it undoes, and needs a reason of 3 to 200 characters, counted as the server does", async () => {
    const { onSubmit } = await open();
    expect(screen.getByRole("header", { name: "Undo this check-in?" })).toBeTruthy();
    expect(
      screen.getByText("General admission · code ends 2HXD · checked in 8:42 pm. They’ll count as not checked in, and the ticket can be scanned again."),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Reason"), " ok ");
    await fireEvent.press(screen.getByRole("button", { name: "Undo check-in" }));
    expect(screen.getByText("Give a reason of at least 3 characters.", shown)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(reasonError("👍👍")).toBe("Give a reason of at least 3 characters.");
    expect(reasonError("👍👍👍")).toBeNull();
    expect(reasonError("x".repeat(201))).toBe("Keep the reason to 200 characters or fewer.");
  });

  it("a suggestion fills the reason and says so; it's sent trimmed", async () => {
    const { onSubmit } = await open();
    const chip = screen.getByRole("button", { name: "Scanned by mistake" });
    expect(chip.props.accessibilityHint).toBe("Fills in the reason");
    await fireEvent.press(chip);
    expect(screen.getByLabelText("Reason").props.value).toBe("Scanned by mistake");
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("Reason: Scanned by mistake", { queue: true });
    await fireEvent.press(screen.getByRole("button", { name: "Undo check-in" }));
    expect(onSubmit).toHaveBeenCalledWith(target, "Scanned by mistake");
  });

  it("shows the server's field error and notices, with Check again after a 401", async () => {
    const onSubmit = jest
      .fn()
      .mockResolvedValueOnce(undoErrorOutcome(new ApiError(400, "x", { reason: "Reasons can’t contain links." })))
      .mockResolvedValueOnce(undoErrorOutcome(new ApiError(401, "x")));
    const { onSignIn } = await open(onSubmit);
    await fireEvent.changeText(screen.getByLabelText("Reason"), "see http://x");
    await fireEvent.press(screen.getByRole("button", { name: "Undo check-in" }));
    expect(await screen.findByText("Reasons can’t contain links.", shown)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Undo check-in" }));
    expect(await screen.findByText("Sheltüh didn’t accept this sign-in. Check again, then undo.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    expect(onSignIn).toHaveBeenCalled();
  });

  it("Keep it closes without undoing", async () => {
    const { onSubmit, onClose } = await open();
    const keep = screen.getAllByRole("button", { name: "Keep it" });
    await fireEvent.press(keep[keep.length - 1]);
    expect(onClose).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each<[number, string]>([
    [404, "That check-in can’t be found. Refresh the list and try again."],
    [429, "Too many scans and undos right now. Wait a few seconds and try again."],
    // No answer: the undo may have gone through, so nothing is promised.
    [0, "Couldn’t confirm the undo. Check Recent scans to see whether it went through, then try again if not."],
  ])("the API's %i in words", (status, notice) => {
    expect(undoErrorOutcome(new ApiError(status, "x"))).toEqual({ ok: false, notice });
  });
});

describe("recent scans", () => {
  it("lists the newest 20 with their labels, and Undo named for its ticket", async () => {
    const onUndo = jest.fn();
    const entries = [
      logEntry(),
      logEntry({ checkInId: "c2", result: "invalid", codeLast4: null, ticketTypeName: null, undoable: false }),
      logEntry({ checkInId: "c3", result: "undone", reason: "Scanned by mistake", undoable: false }),
      ...Array.from({ length: 25 }, (_, i) => logEntry({ checkInId: `x${i}`, result: "already_checked_in", undoable: false })),
    ];
    await wrap(<RecentScans entries={entries} refreshing={false} refreshFailed={false} onRefresh={jest.fn()} onUndo={onUndo} timeZone={ZONE} />);
    expect(screen.getByRole("header", { name: "Recent scans" })).toBeTruthy();
    expect(screen.getByText("Checked in")).toBeTruthy();
    expect(screen.getByText("Not valid")).toBeTruthy();
    expect(screen.getByText("General admission · Code ends 2HXD · Reason: Scanned by mistake")).toBeTruthy();
    expect(screen.getAllByText("Already checked in")).toHaveLength(17);
    const undo = screen.getByRole("button", { name: /^Undo check-in, General admission, code ends 2HXD, / });
    await fireEvent.press(undo);
    expect(onUndo).toHaveBeenCalledWith(entries[0]);
  });

  it("empty, and a failed refresh, say so", async () => {
    await wrap(<RecentScans entries={[]} refreshing={false} refreshFailed onRefresh={jest.fn()} onUndo={jest.fn()} />);
    expect(screen.getByText("No scans yet. Scanned tickets show here.")).toBeTruthy();
    expect(screen.getByText("Couldn’t refresh the list. It updates again when you’re back online.")).toBeTruthy();
  });
});

describe("needs review", () => {
  const entry = (overrides: Partial<DoorEntry>): DoorEntry => ({
    id: 1,
    eventId: "evt-1",
    kind: "queued",
    state: "review",
    createdAt: 0,
    settledAt: 0,
    payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: null, at: Date.parse(EARLIER) },
    ...overrides,
  });

  it("each shows Sheltüh's answer, the ticket type, the last 4 and when it was let in", () => {
    const now = NOW;
    expect(
      reviewLines(
        entry({ payload: { code: null, last4: "2HXD", requestId: null, at: Date.parse(EARLIER), answer: { outcome: "already_checked_in", ticketTypeName: "General admission", checkedInAt: "2026-10-17T09:30:00.000Z" } } }),
        ZONE,
        now,
      ),
    ).toEqual({ title: "Already checked in at 8:30 pm", detail: "General admission · Code ends 2HXD · Let in offline Sat 17 Oct, 8:42 pm" });
    expect(reviewLines(entry({ state: "failed", payload: { code: null, last4: "2HXD", requestId: null, at: Date.parse(EARLIER), failedStatus: 404 } }), ZONE, now).title).toBe(
      "Couldn’t sync: this account can’t check people in for this event any more",
    );
    expect(reviewLines(entry({ payload: { code: null, last4: "2HXD", requestId: null, at: 0, answer: { outcome: "mystery" } } }), ZONE, now).title).toBe(
      "An answer this app doesn’t recognise",
    );
  });
});

describe("signing out", () => {
  it("warns, with the number, when let-ins haven't synced", () => {
    expect(signOutWarning(0)).toEqual({
      title: "Sign out of Sheltüh?",
      message: "You’ll need your email and password to sign in again on this phone.",
      confirm: "Sign out",
    });
    expect(signOutWarning(3)).toEqual({
      title: "3 offline let-ins haven’t synced",
      message: "Signing out deletes them from this phone, and Sheltüh never checks them. Stay signed in with a connection until they sync.",
      confirm: "Sign out and delete",
    });
    expect(signOutWarning(1)).toEqual({
      title: "1 offline let-in hasn’t synced",
      message: "Signing out deletes it from this phone, and Sheltüh never checks it. Stay signed in with a connection until it syncs.",
      confirm: "Sign out and delete",
    });
    expect(signOutWarning(null).confirm).toBe("Sign out and delete");
  });
});

describe("review fixes", () => {
  it("the camera re-reads its permission when the app is active (back from Settings)", async () => {
    mockPermission = permission(false, false);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={null} />);
    expect(mockGetPermission).toHaveBeenCalled();
  });

  it("the Torch is hidden from VoiceOver while a result covers it", async () => {
    mockPermission = permission(true, true);
    await wrap(<CameraScanner accepting onDecoded={jest.fn()} overlay={<></>} />);
    expect(screen.queryByRole("switch", { name: "Torch" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Torch", includeHiddenElements: true })).toBeTruthy();
  });

  it("the result headline stops growing at 1.5× text size", async () => {
    await wrap(
      <ResultPanel
        result={{ kind: "server", scan: SCAN, result: { outcome: "invalid" }, ownAgoMs: null }}
        retrying={false}
        saving={false}
        timeZone={ZONE}
        onRetry={jest.fn()}
        onDismiss={jest.fn()}
        onSignIn={jest.fn()}
        onBack={jest.fn()}
        onLetInOffline={jest.fn()}
        onPauseChange={jest.fn()}
      />,
    );
    expect(screen.getByRole("header", { name: "DON’T LET IN" }).props.maxFontSizeMultiplier).toBe(1.5);
  });

  it("says a 401 in the app's words: check again, never sign in", () => {
    expect(announcementFor({ kind: "unverified", scan: SCAN, reason: "signed-out" }, ZONE)).toBe(
      "Not verified. Don’t let in yet. Sheltüh didn’t accept this sign-in. Check again.",
    );
  });

  it("each settings row is the switch: its name, its state, and a tap anywhere on it", async () => {
    const onVibrate = jest.fn(async () => undefined);
    const onOffline = jest.fn(async () => undefined);
    await wrap(
      <DoorSettings
        snapshot={{ status: "ready", error: null, enabled: false, vibrate: true, pending: 0, reviews: {}, reviewEvents: [], sync: { kind: "idle" } }}
        onVibrate={onVibrate}
        onOffline={onOffline}
      />,
    );
    const vibrate = screen.getByRole("switch", { name: "Vibrate" });
    expect(vibrate.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(vibrate);
    expect(onVibrate).toHaveBeenCalledWith(false);
    await fireEvent.press(screen.getByRole("switch", { name: "Offline door" }));
    expect(onOffline).toHaveBeenCalledWith(true);
    // The visual Switch isn't a second control for VoiceOver.
    expect(screen.getAllByRole("switch")).toHaveLength(2);
  });

  it("the undo sheet stays while its undo is out: the scrim does nothing", async () => {
    const pending = deferred<{ ok: true }>();
    const onClose = jest.fn();
    await wrap(
      <UndoSheet
        target={{ checkInId: "c1", at: EARLIER, codeLast4: "2HXD", ticketTypeName: "General admission" }}
        timeZone={ZONE}
        onClose={onClose}
        onSubmit={() => pending.promise}
        onSignIn={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByRole("button", { name: "Scanned by mistake" }));
    await fireEvent.press(screen.getByRole("button", { name: "Undo check-in" }));
    const keep = screen.getAllByRole("button", { name: "Keep it" });
    await fireEvent.press(keep[0]);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ ok: true }));
    await fireEvent.press(screen.getAllByRole("button", { name: "Keep it" })[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it("a changed count is said after the rest (queued), but not within 4 s of a result", async () => {
    jest.useFakeTimers({ now: NOW });
    const view = await wrap(<Counters summary={summary()} updatedAt={null} refreshFailed={false} unsynced={0} lastResultAt={NOW.getTime()} />);
    await view.rerender(
      <SafeAreaProvider>
        <PaletteScope palette={door}>
          <Counters summary={summary({ checkedIn: 101 })} updatedAt={null} refreshFailed={false} unsynced={0} lastResultAt={NOW.getTime()} />
        </PaletteScope>
      </SafeAreaProvider>,
    );
    await act(async () => jest.advanceTimersByTime(2000));
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
    await view.rerender(
      <SafeAreaProvider>
        <PaletteScope palette={door}>
          <Counters
            summary={summary({ checkedIn: 102 })}
            updatedAt={null}
            refreshFailed={false}
            unsynced={0}
            lastResultAt={NOW.getTime() - COUNT_QUIET_AFTER_RESULT_MS}
          />
        </PaletteScope>
      </SafeAreaProvider>,
    );
    await act(async () => jest.advanceTimersByTime(2000));
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("102 of 240 checked in.", { queue: true });
    jest.useRealTimers();
  });

  describe("Mark reviewed", () => {
    const row = (id: number, last4: string): DoorEntry => ({
      id,
      eventId: EVENT_ID,
      kind: "queued",
      state: "review",
      createdAt: 0,
      settledAt: 0,
      payload: { code: null, last4, requestId: null, at: 0 },
    });
    let buttons: AlertButton[] = [];
    let options: AlertOptions | undefined;
    let alert: jest.SpyInstance;
    let onReviewed: jest.Mock<Promise<void>, [number]>;

    /** The review list as the screen keeps it: a marked row leaves it. */
    function List({ initial }: { initial: DoorEntry[] }) {
      const [entries, setEntries] = useState(initial);
      return (
        <NeedsReview
          entries={entries}
          timeZone={ZONE}
          onReviewed={async (id) => {
            await onReviewed(id);
            setEntries((now) => now.filter((e) => e.id !== id));
          }}
        />
      );
    }

    async function open(entries: DoorEntry[], last4: string) {
      buttons = [];
      options = undefined;
      alert = jest.spyOn(Alert, "alert").mockImplementation((_title, _message, given, opts) => {
        buttons = given ?? [];
        options = opts;
      });
      onReviewed = jest.fn(async (_id: number) => undefined);
      await wrap(<List initial={entries} />);
      await fireEvent.press(screen.getByRole("button", { name: `Mark reviewed, code ends ${last4}` }));
    }

    it("asks first, in words that say it can't be put back; Cancel (or Android's Back) leaves the row", async () => {
      await open([row(1, "2HXD")], "2HXD");
      expect(markReviewedPrompt("2HXD").message).toBe(
        "Code ends 2HXD comes off this list on this phone, and you can’t put it back. Check with the ticket holder first.",
      );
      expect(alert).toHaveBeenCalledWith("Mark reviewed?", markReviewedPrompt("2HXD").message, expect.any(Array), expect.objectContaining({ cancelable: true }));
      expect(buttons.map((b) => [b.text, b.style])).toEqual([
        ["Cancel", "cancel"],
        ["Mark reviewed", undefined],
      ]);
      await act(async () => buttons[0].onPress?.());
      expect(onReviewed).not.toHaveBeenCalled();
      expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Mark reviewed, code ends 2HXD" })).toBeTruthy();
      // Dismissed with Back: asked again on the next tap.
      await fireEvent.press(screen.getByRole("button", { name: "Mark reviewed, code ends 2HXD" }));
      await act(async () => options?.onDismiss?.());
      await fireEvent.press(screen.getByRole("button", { name: "Mark reviewed, code ends 2HXD" }));
      expect(alert).toHaveBeenCalledTimes(3);
      expect(onReviewed).not.toHaveBeenCalled();
    });

    it("a second tap before the question is answered doesn't ask twice", async () => {
      await open([row(1, "2HXD")], "2HXD");
      await fireEvent.press(screen.getByRole("button", { name: "Mark reviewed, code ends 2HXD" }));
      expect(alert).toHaveBeenCalledTimes(1);
      await act(async () => buttons[0].onPress?.());
      await fireEvent.press(screen.getByRole("button", { name: "Mark reviewed, code ends 2HXD" }));
      expect(alert).toHaveBeenCalledTimes(2);
    });

    it("confirmed: marks the row, moves focus to the next row's Mark reviewed, then says so", async () => {
      await open([row(1, "2HXD"), row(2, "9PLM")], "2HXD");
      await act(async () => buttons[1].onPress?.());
      expect(onReviewed).toHaveBeenCalledWith(1);
      await waitFor(() => expect(focusOn).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("button", { name: "Mark reviewed, code ends 2HXD" })).toBeNull();
      expect(focusedProps()?.accessibilityLabel).toBe("Mark reviewed, code ends 9PLM");
      expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
      finishFocus();
      expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("Marked reviewed. Code ends 2HXD.", { queue: true });
    });

    it("saves that finish out of order: focus goes to a row still shown, not the one taken first", async () => {
      await open([row(1, "2HXD"), row(2, "9PLM"), row(3, "4RTW")], "2HXD");
      // Row 1's save is slow; row 2 is marked and saved while it waits.
      let finishFirst: () => void = () => undefined;
      onReviewed.mockImplementationOnce(() => new Promise<undefined>((resolve) => (finishFirst = () => resolve(undefined))));
      await act(async () => buttons[1].onPress?.());
      await fireEvent.press(screen.getByRole("button", { name: "Mark reviewed, code ends 9PLM" }));
      await act(async () => buttons[1].onPress?.());
      await waitFor(() => expect(focusOn).toHaveBeenCalledTimes(1));
      expect(focusedProps()?.accessibilityLabel).toBe("Mark reviewed, code ends 4RTW");
      await act(async () => finishFirst());
      await waitFor(() => expect(focusOn).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole("button", { name: "Mark reviewed, code ends 2HXD" })).toBeNull();
      expect(focusedProps()?.accessibilityLabel).toBe("Mark reviewed, code ends 4RTW");
    });

    it("the last row marked: focus goes to the empty list's words", async () => {
      await open([row(1, "2HXD")], "2HXD");
      await act(async () => buttons[1].onPress?.());
      await waitFor(() => expect(focusOn).toHaveBeenCalledTimes(1));
      expect(focusedProps()?.children).toBe("Nothing to review. Let-ins Sheltüh refuses when this phone syncs show here.");
      finishFocus();
      expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("Marked reviewed. Code ends 2HXD.", { queue: true });
    });
  });

  it("focusTarget: nearest row after, else before, else any row shown, else the empty words", () => {
    const b = new Map([[1, "b1"], [2, "b2"], [3, "b3"], [4, "b4"]]);
    expect(focusTarget([{ id: 1 }, { id: 3 }], [2, 3], [1], b, "empty")).toBe("b3");
    expect(focusTarget([{ id: 1 }], [2, 3], [1], b, "empty")).toBe("b1");
    expect(focusTarget([{ id: 4 }], [2, 3], [1], b, "empty")).toBe("b4");
    expect(focusTarget([], [2], [1], b, "empty")).toBe("empty");
  });

  it("the picker badges an event with let-ins to review", async () => {
    const events = [
      {
        eventId: EVENT_ID,
        title: "Night Market",
        startsAt: "2026-10-17T08:00:00.000Z",
        endsAt: "2026-10-17T12:00:00.000Z",
        timeZone: ZONE,
        venueName: "Queen Vic",
        suburb: "Melbourne",
        runBy: "organiser" as const,
      },
    ];
    await wrap(<DoorEventList groups={groupDoorEvents(events, NOW.getTime())} reviews={{ [EVENT_ID]: 2 }} onOpen={jest.fn()} />);
    expect(screen.getByText("2 need review")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Offline let-ins: 2 need review$/ })).toBeTruthy();
  });

  it("reads back a saved event list only when every event in it is whole", () => {
    const event = { eventId: EVENT_ID, title: "Night Market", startsAt: "a", endsAt: "b", timeZone: ZONE, venueName: "v", suburb: "s", runBy: "organiser" };
    expect(parseDoorEvents(JSON.stringify([event]))).toEqual([event]);
    expect(parseDoorEvents(JSON.stringify([{ ...event, eventId: "../admin" }]))).toBeNull();
    expect(parseDoorEvents("not json")).toBeNull();
  });

  it("NetInfo checks Sheltüh's own origin, never Google's", async () => {
    const config = reachabilityConfig("https://sheltuh.com.au");
    expect(config.reachabilityUrl).toBe("https://sheltuh.com.au/");
    expect(config.reachabilityMethod).toBe("HEAD");
    expect(await config.reachabilityTest(new Response(null, { status: 200 }))).toBe(true);
    expect(await config.reachabilityTest(new Response(null, { status: 204 }))).toBe(true);
    expect(await config.reachabilityTest(new Response(null, { status: 503 }))).toBe(false);
  });
});

describe("CodeRabbit minors", () => {
  it("counts an undo reason as the server does, after NFC (undo-reason.ts:19)", () => {
    // 101 "é" written as e + combining accent: 202 code points, 101 characters once normalised.
    expect(reasonError("e\u0301".repeat(101))).toBeNull();
    expect(reasonError("e\u0301".repeat(201))).toBe("Keep the reason to 200 characters or fewer.");
    expect(reasonError("ab")).toBe("Give a reason of at least 3 characters.");
    expect(reasonError("👍".repeat(200))).toBeNull();
  });

  it.each<[string, AppDoorResult]>([
    ["Let in", { kind: "server", scan: SCAN, result: admitted, ownAgoMs: null }],
    ["queued", { kind: "queued", scan: SCAN }],
  ])("%s offers Scan next while VoiceOver is on, and nothing otherwise (ResultPanel.tsx:90)", async (_label, result) => {
    const props = {
      result,
      retrying: false,
      saving: false,
      timeZone: ZONE,
      onRetry: jest.fn(),
      onDismiss: jest.fn(),
      onSignIn: jest.fn(),
      onBack: jest.fn(),
      onLetInOffline: jest.fn(),
      onPauseChange: jest.fn(),
    };
    const view = await wrap(<ResultPanel {...props} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    await view.rerender(
      <SafeAreaProvider>
        <PaletteScope palette={door}>
          <ResultPanel {...props} screenReader />
        </PaletteScope>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByRole("button", { name: "Scan next" }));
    expect(props.onDismiss).toHaveBeenCalled();
  });

  it("a count still waiting to be said survives another change, and is said once (Counters.tsx:43)", async () => {
    jest.useFakeTimers({ now: NOW });
    const at = (checkedIn: number, ticketsSold = 240) => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <PaletteScope palette={door}>
          <Counters summary={summary({ checkedIn, ticketsSold })} updatedAt={null} refreshFailed={false} unsynced={0} />
        </PaletteScope>
      </SafeAreaProvider>
    );
    const view = await render(at(100));
    await view.rerender(at(101));
    await act(async () => jest.advanceTimersByTime(500));
    // Tickets sold changes before the count is said: the timer goes, the count is still said.
    await view.rerender(at(101, 241));
    await act(async () => jest.advanceTimersByTime(2000));
    const said = jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.map(([message]) => message);
    expect(said.filter((message) => message.includes("checked in."))).toEqual(["101 of 241 checked in."]);
    jest.useRealTimers();
  });

  it("an earlier check doesn't clear a code typed while it was out (ManualEntry.tsx:47)", async () => {
    const answer = deferred<"verified">();
    await wrap(<ManualEntry busy={false} onSubmit={() => answer.promise} />);
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "7KQM-2HXD");
    await fireEvent.press(screen.getByRole("button", { name: "Check" }));
    await fireEvent.changeText(screen.getByLabelText("Type a code"), "7KQM-2HXF");
    await act(async () => answer.resolve("verified"));
    expect(screen.getByLabelText("Type a code").props.value).toBe("7KQM-2HXF");
  });
});
