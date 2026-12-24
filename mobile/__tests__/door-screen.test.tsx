import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { notificationAsync } from "expo-haptics";
import { AccessibilityInfo, Alert, AppState, ScrollView, type AlertButton } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, RequestAbortedError, SignInNotRenewedError, type ApiClient, type RequestOptions } from "~/api/client";
import { appEnv, parseApiOrigin } from "~/config/env";
import EventDoorScreen, { notForgotten } from "~/app/(host)/door/[eventId]/index";
import DoorPickerScreen from "~/app/(host)/door/index";
import ReviewScreen from "~/app/(host)/door/[eventId]/review";
import { AuthContext, SignOutFailedError, type AuthContextValue, type SignOutOptions } from "~/auth/AuthProvider";
import { useCachedDoorEvents } from "~/door/cached-door-events";
import { OfflineDoor } from "~/door/offline/offline-door";
import { OfflineDoorProvider, type useOfflineDoor } from "~/door/offline/OfflineDoorProvider";
import { useEventLog } from "~/door/offline/useEventLog";
import type { DoorEvent } from "~/door/picker";
import type { DoorEventsState } from "~/door/useDoorEvents";
import type { DoorStore } from "~/door/offline/store";
import { LIVE_QUIET_MS } from "~/door/offline/sync";
import type { CheckInInput } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { door } from "~/theme/tokens";
import { admitted, deferred, EVENT_ID, logEntry, NOW, summary } from "./door-fixtures";
import { fakeAuth } from "./fake-auth";
import { testStore } from "./door-store-helpers";
import { summaryItem } from "./fixtures";

/**
 * The event's door screen end to end, with the phone's pieces faked (camera, haptics, keep-awake, NetInfo) and
 * the Offline door on real SQLite and AES-GCM: a camera scan, the counters, and an offline let-in from the staff's
 * choice through its sync. Nothing here proves a real camera reads a real QR code.
 */

type Permission = { granted: boolean; canAskAgain: boolean; status: string; expires: "never" };
let mockPermission: Permission | null = null;
let mockCameraProps: Record<string, unknown> | null = null;
/** How many times a camera was mounted, and whether it then says it's ready, as a real one does. */
let mockCameraMounts = 0;
let mockCameraGetsReady = true;
const mockGetPermission = jest.fn(async () => mockPermission);
jest.mock("expo-camera", () => {
  const { createElement, useEffect } = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    useCameraPermissions: () => [mockPermission, jest.fn(async () => mockPermission), mockGetPermission],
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
jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(async () => undefined),
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}));
jest.mock("expo-keep-awake", () => ({ useKeepAwake: jest.fn() }));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: {
    addEventListener: (listener: (state: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
      mockNetListeners.push(listener);
      return () => {
        mockNetListeners = mockNetListeners.filter((l) => l !== listener);
      };
    },
    configure: jest.fn(),
  },
}));
let mockUuid = 0;
let mockNetListeners: ((state: { isConnected: boolean; isInternetReachable: boolean }) => void)[] = [];
let mockScreenReader = false;
jest.mock("expo-crypto", () => ({
  ...jest.requireActual("expo-crypto"),
  randomUUID: () => {
    mockUuid += 1;
    return `00000000-0000-4000-8000-${String(mockUuid).padStart(12, "0")}`;
  },
}));
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ eventId: "33333333-3333-4333-8333-333333333333" }),
  useFocusEffect: jest.fn(),
}));
let mockApi: ApiClient;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));
// Unset: the provider's own door. Set: what the screens see instead (say, the account's door not made yet).
let mockOfflineDoor: ReturnType<typeof useOfflineDoor> | undefined;
jest.mock("~/door/offline/OfflineDoorProvider", () => {
  const actual = jest.requireActual<typeof import("~/door/offline/OfflineDoorProvider")>("~/door/offline/OfflineDoorProvider");
  return {
    ...actual,
    useOfflineDoor: () => {
      const provided = actual.useOfflineDoor();
      return mockOfflineDoor === undefined ? provided : mockOfflineDoor;
    },
  };
});

const scanPath = `/organisers/me/events/${EVENT_ID}/check-ins`;
let scans: jest.Mock<Promise<unknown>, [CheckInInput]>;
let summaries: jest.Mock<Promise<unknown>, []>;
let pickerLoads: jest.Mock<Promise<unknown>, []>;
let undos: jest.Mock<Promise<unknown>, []>;
/** The latest scan request's signal: the scan rules abort it after 8 seconds. */
let scanSignal: AbortSignal | undefined;

function fakeApi(): ApiClient {
  return {
    origin: "https://sheltuh.example",
    assetUrl: () => undefined,
    request: async <T,>(path: string, options: RequestOptions = {}) => {
      if (path === scanPath && options.method === "POST") {
        scanSignal = options.signal;
        return (await scans(options.body as CheckInInput)) as T;
      }
      if (path === scanPath) return (await summaries()) as T;
      if (path.startsWith(`${scanPath}/`) && path.endsWith("/undo")) return (await undos()) as T;
      if (path.startsWith("/organisers/me/events/summary")) return (await pickerLoads()) as T;
      throw new ApiError(404, `No route for ${path}`);
    },
  };
}

function authValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return fakeAuth({ status: "signed-in", userId: "acct-1", email: "door@example.com", isAdmin: false, emailConfirmed: true }, overrides);
}

async function renderDoor(store: DoorStore, screenNode = <EventDoorScreen />, auth = authValue()) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={auth}>
        <OfflineDoorProvider store={store}>
          <PaletteScope palette={door}>{screenNode}</PaletteScope>
        </OfflineDoorProvider>
      </AuthContext.Provider>
    </SafeAreaProvider>,
  );
  await advance();
  return auth;
}

async function advance(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 10; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  });
}

async function typeAndCheck(code: string) {
  await fireEvent.changeText(screen.getByLabelText(/^Type a code/), code);
  await fireEvent.press(screen.getByRole("button", { name: "Check" }));
  await advance();
}

const camera = (data: string) =>
  act(async () => (mockCameraProps?.onBarcodeScanned as (r: unknown) => void)({ data, type: "qr", cornerPoints: [], bounds: { origin: { x: 0, y: 0 }, size: { width: 0, height: 0 } } }));

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(mockScreenReader);
  Object.defineProperty(AppState, "currentState", { configurable: true, value: "active" });
  mockPermission = { granted: true, canAskAgain: true, status: "granted", expires: "never" };
  mockCameraProps = null;
  mockCameraMounts = 0;
  mockCameraGetsReady = true;
  mockUuid = 0;
  mockScreenReader = false;
  scans = jest.fn();
  summaries = jest.fn(async () => summary());
  pickerLoads = jest.fn(async () => ({ items: [], counts: {} }));
  undos = jest.fn(async () => ({ outcome: "undone", checkInId: "66666666-6666-4666-8666-666666666666", ticket: { ticketTypeName: "General admission", codeLast4: "2HXD" } }));
  mockApi = fakeApi();
  mockOfflineDoor = undefined;
  jest.mocked(notificationAsync).mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("the event's door", () => {
  it("a camera scan: sent with a fresh request id, LET IN, a buzz, said, and counted at once", async () => {
    scans.mockResolvedValue(admitted);
    await renderDoor(testStore().store);
    expect(screen.getByRole("header", { name: "Night Market" })).toBeTruthy();
    expect(screen.getByLabelText("100 of 240 checked in. 140 to come. Capacity 300.")).toBeTruthy();
    await camera("SH1:7KQM-2HXD");
    await advance();
    expect(scans).toHaveBeenCalledWith({ code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" });
    expect(screen.getByRole("header", { name: "LET IN" })).toBeTruthy();
    expect(notificationAsync).toHaveBeenCalledWith("success");
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Let in. General admission, ticket 2 of 3.");
    expect(screen.getByLabelText("101 of 240 checked in. 139 to come. Capacity 300.")).toBeTruthy();
    // Back to the viewfinder after 2.5 s; the counts refresh a second after the result.
    await advance(2500);
    expect(screen.queryByTestId("result-panel")).toBeNull();
    expect(summaries).toHaveBeenCalledTimes(2);
  });

  it("scans ticket after ticket on one camera, its reader never turned off between them", async () => {
    scans.mockResolvedValue(admitted);
    await renderDoor(testStore().store);
    const codes = ["7KQM-2HXD", "7KQM-2HXF", "7KQM-2HXG", "7KQM-2HXH"];
    for (const [index, code] of codes.entries()) {
      await camera(`SH1:${code}`);
      // With the answer on screen, the camera under it still has its reader.
      expect(mockCameraProps?.onBarcodeScanned).toBeDefined();
      await advance();
      expect(scans).toHaveBeenCalledTimes(index + 1);
      expect(mockCameraProps?.onBarcodeScanned).toBeDefined();
      await advance(2500);
    }
    expect(mockCameraMounts).toBe(1);
  });

  it("Restart camera with a scan's request out: its answer still shows, it's sent once, and the new camera scans the next", async () => {
    await renderDoor(testStore().store);
    const answer = deferred<unknown>();
    scans.mockReturnValueOnce(answer.promise);
    await camera("SH1:7KQM-2HXD");
    expect(scans).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Not scanning? Restart camera" }));
    expect(screen.queryByTestId("door-camera")).toBeNull();
    await advance(500);
    expect(mockCameraMounts).toBe(2);
    expect(scanSignal?.aborted).toBe(false);
    // The same ticket is still in front of the new camera: not sent again while it's being checked.
    await camera("SH1:7KQM-2HXD");
    expect(scans).toHaveBeenCalledTimes(1);
    answer.resolve(admitted);
    await advance();
    expect(screen.getByTestId("result-panel")).toBeTruthy();
    await advance(2500);
    await camera("SH1:9MSP-4KZF");
    await advance();
    expect(scans).toHaveBeenCalledTimes(2);
    expect(mockCameraMounts).toBe(2);
  });

  it("an expired sign-in that can't be renewed says so, on the scan and the counts, not that Sheltüh can't be reached", async () => {
    summaries.mockRejectedValue(new SignInNotRenewedError());
    // Renewing it outlasts the scan's 8 seconds: the client stops while it's still waiting for the token.
    scans.mockImplementation(() => new Promise((_, reject) => scanSignal?.addEventListener("abort", () => reject(new RequestAbortedError(true)))));
    const auth = await renderDoor(testStore().store);
    expect(screen.getByText("Counts unavailable. Your sign-in has expired and couldn’t be renewed. Check your connection, then try again.")).toBeTruthy();
    await typeAndCheck("7KQM-2HXD");
    await advance(8000);
    expect(screen.getByText(/^Your sign-in has expired and couldn’t be renewed\. Nothing was marked\./)).toBeTruthy();
    expect(screen.queryByText(/reach(ed)?/)).toBeNull();
    scans.mockResolvedValue(admitted);
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    await advance();
    expect(auth.recheckSession).toHaveBeenCalled();
    expect(screen.getByRole("header", { name: "LET IN" })).toBeTruthy();
  });

  it("a 401: Check again re-checks the session (never a sign-out) and, if it's good, retries the same scan", async () => {
    scans.mockRejectedValueOnce(new ApiError(401, "x")).mockResolvedValue(admitted);
    const auth = await renderDoor(testStore().store);
    await typeAndCheck("7KQM-2HXD");
    expect(screen.getByText("Sheltüh didn’t accept this sign-in. Nothing was marked. Check again: if it’s still good, the scan is sent again.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    await advance();
    expect(auth.recheckSession).toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(scans.mock.calls[1][0]).toEqual(scans.mock.calls[0][0]);
    expect(screen.getByRole("header", { name: "LET IN" })).toBeTruthy();
  });

  it("a success with no JSON body (a Wi-Fi sign-in page) is Not verified", async () => {
    scans.mockRejectedValue(new ApiError(0, "Sheltüh’s answer didn’t come through in full. Check your connection, then try again."));
    await renderDoor(testStore().store);
    await typeAndCheck("7KQM-2HXD");
    expect(screen.getByRole("header", { name: "NOT VERIFIED" })).toBeTruthy();
  });

  it.each([
    ["no answer", new ApiError(0, "x")],
    ["a 5xx", new ApiError(503, "x")],
  ])("offline at opening (%s): the door stays usable, with the counts unavailable", async (_label, error) => {
    summaries.mockRejectedValue(error);
    scans.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(testStore().store);
    expect(screen.getByLabelText("Counts unavailable: Sheltüh can’t be reached.")).toBeTruthy();
    expect(screen.getByTestId("door-camera")).toBeTruthy();
    await fireEvent.press(screen.getByRole("switch", { name: "Offline door" }));
    await advance();
    await typeAndCheck("7KQM-2HXD");
    expect(screen.getByRole("header", { name: "OFFLINE" })).toBeTruthy();
    // Back online: Try again brings the counts.
    summaries.mockResolvedValue(summary());
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await advance();
    expect(screen.getByLabelText("100 of 240 checked in. 140 to come. Capacity 300.")).toBeTruthy();
  });

  it("holds scans with Getting the door ready… until the event's offline log is open", async () => {
    const t = testStore();
    const opening = deferred<void>();
    const slow: DoorStore = { ...t.store, entries: (account, eventId) => opening.promise.then(() => t.store.entries(account, eventId)) };
    scans.mockResolvedValue(admitted);
    await renderDoor(slow);
    expect(screen.getAllByText("Getting the door ready…").length).toBeGreaterThan(0);
    await camera("SH1:7KQM-2HXD");
    await advance(1000);
    expect(scans).not.toHaveBeenCalled();
    // Still opening a second later: the camera doesn't look as if it's scanning.
    expect(screen.getByRole("header", { name: "Not scanning yet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Getting the door ready…" }).props.accessibilityState).toMatchObject({ disabled: true });
    opening.resolve();
    await advance();
    expect(screen.queryByText("Getting the door ready…")).toBeNull();
    expect(screen.queryByRole("header", { name: "Not scanning yet" })).toBeNull();
    await camera("SH1:7KQM-2HXD");
    expect(scans).toHaveBeenCalledTimes(1);
  });

  it("a store that can't be opened doesn't hold the door, but says copies can't be refused", async () => {
    const t = testStore();
    const broken: DoorStore = { ...t.store, open: () => Promise.reject(new Error("locked")) };
    scans.mockResolvedValue(admitted);
    await renderDoor(broken);
    expect(screen.getByText("Copies of earlier offline let-ins can’t be refused on this phone: its storage couldn’t be opened.")).toBeTruthy();
    await typeAndCheck("7KQM-2HXD");
    expect(screen.getByRole("header", { name: "LET IN" })).toBeTruthy();
  });

  it("no camera decodes while the undo sheet is open", async () => {
    await renderDoor(testStore().store);
    await fireEvent.press(screen.getByRole("button", { name: /^Undo check-in, General admission/ }));
    await advance();
    expect(screen.getByRole("header", { name: "Undo this check-in?" })).toBeTruthy();
    await camera("SH1:7KQM-2HXD");
    expect(scans).not.toHaveBeenCalled();
  });

  it("a live scan's 429 pauses the sync for its Retry-After, kept on the phone", async () => {
    const t = testStore();
    scans.mockRejectedValue(new ApiError(429, "x", undefined, undefined, 120_000));
    await renderDoor(t.store);
    await typeAndCheck("7KQM-2HXD");
    expect(await t.store.getSetting("rate-limit-until")).toBe(String(NOW.getTime() + 120_000));
  });

  it("with VoiceOver on, a result stays until it's dismissed", async () => {
    mockScreenReader = true;
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
    scans.mockResolvedValue(admitted);
    await renderDoor(testStore().store);
    await typeAndCheck("7KQM-2HXD");
    await advance(10_000);
    expect(screen.getByRole("header", { name: "LET IN" })).toBeTruthy();
  });

  it("checks reachability with Sheltüh, never Google", async () => {
    const NetInfo = jest.requireMock<{ default: { configure: jest.Mock } }>("@react-native-community/netinfo").default;
    await renderDoor(testStore().store);
    expect(NetInfo.configure).toHaveBeenCalledWith(
      expect.objectContaining({ reachabilityUrl: `${parseApiOrigin(appEnv.apiOrigin)}/`, reachabilityMethod: "HEAD" }),
    );
  });

  it.each<[number, string]>([
    [403, "For approved organisers"],
    [404, "Event not found"],
    [409, "Tickets are sold elsewhere"],
  ])("a refresh that answers %i closes the door, numbers from before or not (CodeRabbit 4730300185)", async (status, title) => {
    scans.mockResolvedValue(admitted);
    await renderDoor(testStore().store);
    expect(screen.getByLabelText("100 of 240 checked in. 140 to come. Capacity 300.")).toBeTruthy();
    summaries.mockRejectedValue(new ApiError(status, "x"));
    await advance(15_000);
    expect(screen.getByRole("header", { name: title })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(screen.queryByLabelText(/^Type a code/)).toBeNull();
  });

  it.each([
    ["succeeds", () => Promise.resolve(summary())],
    ["fails with a 5xx", () => Promise.reject(new ApiError(503, "x"))],
  ])("an older refresh that %s after a newer 403 can't reopen the door (CodeRabbit 4730340009)", async (_label, older) => {
    await renderDoor(testStore().store);
    // The 15-second refresh goes out and hangs.
    const pending = deferred<unknown>();
    summaries.mockReturnValueOnce(pending.promise);
    await advance(15_000);
    // A newer one (Refresh) says this account can't check in here: the door closes.
    summaries.mockRejectedValueOnce(new ApiError(403, "x"));
    await fireEvent.press(screen.getByRole("button", { name: "Refresh" }));
    await advance();
    expect(screen.getByRole("header", { name: "For approved organisers" })).toBeTruthy();
    // Then the older one answers: it's dropped, and the door stays closed.
    older().then(pending.resolve, pending.reject);
    await advance();
    expect(screen.getByRole("header", { name: "For approved organisers" })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
  });

  it("a newer success after a 403 reopens the door; a newer failure with no answer doesn't", async () => {
    await renderDoor(testStore().store);
    summaries.mockRejectedValueOnce(new ApiError(403, "x"));
    await advance(15_000);
    expect(screen.getByRole("header", { name: "For approved organisers" })).toBeTruthy();
    // Back online: a load with no answer keeps it closed.
    summaries.mockRejectedValueOnce(new ApiError(0, "x"));
    await act(async () => {
      for (const listener of mockNetListeners) listener({ isConnected: false, isInternetReachable: false });
      for (const listener of mockNetListeners) listener({ isConnected: true, isInternetReachable: true });
    });
    await advance();
    expect(screen.getByRole("header", { name: "For approved organisers" })).toBeTruthy();
    expect(summaries).toHaveBeenCalledTimes(3);
    // Back online again, and this time Sheltüh answers: the door opens.
    await act(async () => {
      for (const listener of mockNetListeners) listener({ isConnected: false, isInternetReachable: false });
      for (const listener of mockNetListeners) listener({ isConnected: true, isInternetReachable: true });
    });
    await advance();
    expect(screen.getByTestId("door-camera")).toBeTruthy();
  });

  it.each([
    ["no answer", new ApiError(0, "x")],
    ["a 503", new ApiError(503, "x")],
  ])("after a 401 and a good session check, the door stays closed until Sheltüh answers (%s first) (CodeRabbit 4730348762)", async (_label, failure) => {
    summaries.mockRejectedValueOnce(new ApiError(401, "x"));
    await renderDoor(testStore().store);
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    // The session is fine; the summary request then hangs.
    const pending = deferred<unknown>();
    summaries.mockReturnValueOnce(pending.promise);
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    await advance();
    expect(screen.getByText("Checking…")).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(screen.queryByLabelText(/^Type a code/)).toBeNull();
    // It fails without an answer: still closed.
    pending.reject(failure);
    await advance();
    expect(screen.getByRole("header", { name: "Couldn’t reach Sheltüh" })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Offline door" })).toBeNull();
    // A later success opens it.
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await advance();
    expect(screen.getByTestId("door-camera")).toBeTruthy();
    expect(screen.getByLabelText("100 of 240 checked in. 140 to come. Capacity 300.")).toBeTruthy();
  });

  it("a refresh 401 asks to check the session, with the door closed", async () => {
    await renderDoor(testStore().store);
    summaries.mockRejectedValue(new ApiError(401, "x"));
    await advance(15_000);
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    expect(screen.queryByTestId("door-camera")).toBeNull();
  });

  it("a refresh with no answer keeps the door open, with the last numbers", async () => {
    await renderDoor(testStore().store);
    summaries.mockRejectedValue(new ApiError(0, "x"));
    await advance(15_000);
    expect(screen.getByTestId("door-camera")).toBeTruthy();
    expect(screen.getByLabelText("100 of 240 checked in. 140 to come. Capacity 300.")).toBeTruthy();
  });

  it("a first load with no answer is tried again every 15 seconds, so the counts come back by themselves", async () => {
    summaries.mockRejectedValueOnce(new ApiError(503, "x"));
    await renderDoor(testStore().store);
    expect(screen.getByLabelText("Counts unavailable: Sheltüh can’t be reached.")).toBeTruthy();
    await advance(15_000);
    expect(screen.getByLabelText("100 of 240 checked in. 140 to come. Capacity 300.")).toBeTruthy();
  });

  it("refreshes the counts every 15 seconds", async () => {
    await renderDoor(testStore().store);
    expect(summaries).toHaveBeenCalledTimes(1);
    await advance(15_000);
    expect(summaries).toHaveBeenCalledTimes(2);
  });

  it("without the camera, typing a code still checks it", async () => {
    mockPermission = { granted: false, canAskAgain: false, status: "denied", expires: "never" };
    scans.mockResolvedValue({ outcome: "invalid" });
    await renderDoor(testStore().store);
    expect(screen.getByRole("header", { name: "Camera access is off" })).toBeTruthy();
    await typeAndCheck("7kqm2hxd");
    expect(scans).toHaveBeenCalledWith({ code: "7KQM-2HXD", requestId: expect.any(String) });
    expect(screen.getByRole("header", { name: "DON’T LET IN" })).toBeTruthy();
    expect(notificationAsync).toHaveBeenCalledWith("error");
  });

  it("a typed code scrolls the camera, where its result shows, back into view if typing scrolled it away", async () => {
    scans.mockResolvedValue(admitted);
    const scrollTo = jest.spyOn(ScrollView.prototype, "scrollTo").mockClear();
    await renderDoor(testStore().store);
    await fireEvent(screen.getByTestId("door-scanner"), "layout", { nativeEvent: { layout: { x: 0, y: 180, width: 288, height: 240 } } });
    let scroll = screen.getByTestId("door-scanner").parent;
    while (scroll && !("keyboardShouldPersistTaps" in scroll.props)) scroll = scroll.parent;
    if (!scroll) throw new Error("No scroll view");
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled");

    // Still in view: left where it is.
    await fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { x: 0, y: 120 } } });
    await typeAndCheck("7KQM-2HXD");
    expect(scrollTo).not.toHaveBeenCalled();

    // Scrolled past the camera's top to reach the field: back to it (24pt of the screen's top padding, then 180).
    await fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { x: 0, y: 420 } } });
    await typeAndCheck("7KQM-2HXF");
    expect(scrollTo).toHaveBeenCalledWith({ y: 204, animated: false });
    expect(scans).toHaveBeenCalledTimes(2);
  });

  it("an event this account can't check in at: says why, with the way back", async () => {
    summaries.mockRejectedValue(new ApiError(404, "Event not found."));
    await renderDoor(testStore().store);
    expect(screen.getByRole("header", { name: "Event not found" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to your events" })).toBeTruthy();
  });

  it("the Offline door is off by default: offline is plain Not verified", async () => {
    scans.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(testStore().store);
    expect(screen.getByRole("switch", { name: "Offline door" }).props.accessibilityState).toMatchObject({ checked: false });
    await typeAndCheck("7KQM-2HXD");
    expect(screen.getByRole("header", { name: "NOT VERIFIED" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Let in, check later" })).toBeNull();
  });

  it("Offline door on: staff let them in, it's queued (never green), refused here until it syncs, then synced", async () => {
    const t = testStore();
    scans.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(t.store);
    await fireEvent.press(screen.getByRole("switch", { name: "Offline door" }));
    await advance();
    expect(await t.store.getSetting("offline-door")).toBe("on");

    await typeAndCheck("7KQM-2HXD");
    expect(screen.getByRole("header", { name: "OFFLINE" })).toBeTruthy();
    expect(notificationAsync).toHaveBeenLastCalledWith("warning");
    await fireEvent.press(screen.getByRole("button", { name: "Let in, check later" }));
    await advance();
    expect(screen.getByText("Let in, check later")).toBeTruthy();
    expect(screen.queryByRole("header", { name: "LET IN" })).toBeNull();
    expect(screen.getByText("Plus 1 let in offline on this phone: not counted until it syncs.")).toBeTruthy();
    // The sync waits a moment after a live scan, then tries; Sheltüh still can't be reached.
    expect(scans).toHaveBeenCalledTimes(1);
    await advance(LIVE_QUIET_MS);
    expect(scans).toHaveBeenCalledTimes(2);
    expect(scans.mock.calls[1][0]).toEqual(scans.mock.calls[0][0]);
    expect(screen.getByText("1 let in offline, waiting to sync. Sheltüh can’t be reached: trying again shortly.")).toBeTruthy();

    // The same ticket again (a copy?) is refused here, with nothing sent.
    await advance(3000);
    const sent = scans.mock.calls.length;
    await camera("SH1:7KQM-2HXD");
    await advance();
    expect(screen.getByText("Scanned on this phone")).toBeTruthy();
    expect(scans.mock.calls.length).toBe(sent);

    // Back online: the sync replays it with the same request id.
    scans.mockResolvedValue(admitted);
    await advance(60_000);
    expect(scans.mock.calls[scans.mock.calls.length - 1][0]).toEqual({ code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" });
    expect(screen.queryByText(/waiting to sync/)).toBeNull();
    expect(await t.store.pendingCount("acct-1")).toBe(0);
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("All offline let-ins synced.", { queue: true });
  });

  it("a let-in Sheltüh refuses at sync needs review", async () => {
    const t = testStore();
    scans.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(t.store);
    await fireEvent.press(screen.getByRole("switch", { name: "Offline door" }));
    await advance();
    await typeAndCheck("7KQM-2HXD");
    scans.mockResolvedValue({ outcome: "already_checked_in", ticket: admitted.ticket, checkedInAt: "2026-10-17T09:30:00.000Z" });
    await fireEvent.press(screen.getByRole("button", { name: "Let in, check later" }));
    await advance(LIVE_QUIET_MS);
    const review = screen.getByRole("link", { name: "1 offline let-in needs review" });
    await fireEvent.press(review);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/door/[eventId]/review", params: { eventId: EVENT_ID } });
  });
});

describe("the picker without a connection", () => {
  it("shows the list this phone last loaded, says when, and badges let-ins to review", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    const saved = [
      {
        eventId: EVENT_ID,
        title: "Night Market",
        startsAt: "2026-10-17T08:00:00.000Z",
        endsAt: "2026-10-17T12:00:00.000Z",
        timeZone: "Australia/Melbourne",
        venueName: "Queen Vic",
        suburb: "Melbourne",
        runBy: "organiser",
      },
    ];
    await t.store.setCached("acct-1", "door-events", JSON.stringify(saved));
    const entry = await t.store.add("acct-1", EVENT_ID, {
      kind: "queued",
      state: "pending",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: "00000000-0000-4000-8000-000000000009", at: 1 },
    });
    if (entry) await t.store.update("acct-1", { ...entry, state: "review", settledAt: NOW.getTime() });
    pickerLoads.mockRejectedValue(new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again."));
    await renderDoor(t.store, <DoorPickerScreen />);
    expect(screen.getByRole("header", { name: "Couldn’t load your events" })).toBeTruthy();
    expect(screen.getByText("Saved on this phone Sat 17 Oct, 8:56 pm. It may be out of date.")).toBeTruthy();
    // The door's own row, and the Needs review section's.
    expect(screen.getAllByRole("link", { name: /^Night Market\..*Offline let-ins: 1 needs review$/ })).toHaveLength(2);
    expect(screen.getByRole("header", { name: "Needs review" })).toBeTruthy();
  });

  it("saves the list each time it loads, sealed for the account", async () => {
    const t = testStore();
    pickerLoads.mockResolvedValue({ items: [summaryItem({ eventId: EVENT_ID, startsAt: "2026-10-17T08:00:00.000Z", endsAt: "2026-10-17T12:00:00.000Z" })], counts: {} });
    await renderDoor(t.store, <DoorPickerScreen />);
    const saved = await t.store.getCached("acct-1", "door-events");
    expect(saved && JSON.parse(saved.value)).toMatchObject([{ eventId: EVENT_ID, title: "Basement jazz" }]);
  });
});

describe("Needs review on the picker (CodeRabbit 4730300187)", () => {
  /** A let-in Sheltüh refused at sync, for `eventId`. */
  async function refusedLetIn(store: DoorStore, eventId: string) {
    await store.claim("acct-1");
    const entry = await store.add("acct-1", eventId, {
      kind: "queued",
      state: "pending",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: "00000000-0000-4000-8000-000000000009", at: 1 },
    });
    if (entry) await store.update("acct-1", { ...entry, state: "review", settledAt: NOW.getTime() });
  }

  it("lists a closed event's let-ins under Needs review and opens its review list directly", async () => {
    const t = testStore();
    const closed = "55555555-5555-4555-8555-555555555555";
    await refusedLetIn(t.store, closed);
    // Online, with no open doors: the closed event isn't in the list, but its let-ins are still reachable.
    await renderDoor(t.store, <DoorPickerScreen />);
    expect(screen.getByRole("header", { name: "No doors open right now" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Needs review" })).toBeTruthy();
    const row = screen.getByRole("link", { name: /^Event\. Let in offline Sat 17 Oct, .*\. Offline let-ins: 1 needs review$/ });
    await fireEvent.press(row);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/door/[eventId]/review", params: { eventId: closed } });
  });

  it("keeps the name of a closed event under review when the list is saved again", async () => {
    const t = testStore();
    await refusedLetIn(t.store, EVENT_ID);
    const closedEvent = {
      eventId: EVENT_ID,
      title: "Night Market",
      startsAt: "2026-10-16T08:00:00.000Z",
      endsAt: "2026-10-16T12:00:00.000Z",
      timeZone: "Australia/Melbourne",
      venueName: "Queen Vic",
      suburb: "Melbourne",
      runBy: "organiser",
    };
    await t.store.setCached("acct-1", "door-events", JSON.stringify([closedEvent]));
    await renderDoor(t.store, <DoorPickerScreen />);
    expect(screen.getByRole("link", { name: /^Night Market\. .*Offline let-ins: 1 needs review$/ })).toBeTruthy();
    const saved = await t.store.getCached("acct-1", "door-events");
    expect(saved && JSON.parse(saved.value)).toMatchObject([{ eventId: EVENT_ID, title: "Night Market" }]);
  });

  it("an event under review that leaves the live list keeps its name in the next save (cached-door-events.ts:92)", async () => {
    const t = testStore();
    await refusedLetIn(t.store, EVENT_ID);
    const event: DoorEvent = {
      eventId: EVENT_ID,
      title: "Night Market",
      startsAt: "2026-10-17T08:00:00.000Z",
      endsAt: "2026-10-17T12:00:00.000Z",
      timeZone: "Australia/Melbourne",
      venueName: "Queen Vic",
      suburb: "Melbourne",
      runBy: "organiser",
    };
    let names: string[] = [];
    function Probe({ state }: { state: DoorEventsState }) {
      const { saved } = useCachedDoorEvents(state);
      names = saved?.events.map((e) => e.title) ?? [];
      return null;
    }
    const ready = (events: DoorEvent[]): DoorEventsState => ({ status: "ready", events, refreshing: false, more: null, loadingMore: false, moreError: null });
    const writes = jest.fn(t.store.setCached);
    const store: DoorStore = { ...t.store, setCached: writes };
    const tree = (state: DoorEventsState) => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={authValue()}>
          <OfflineDoorProvider store={store}>
            <Probe state={state} />
          </OfflineDoorProvider>
        </AuthContext.Provider>
      </SafeAreaProvider>
    );
    // Nothing saved on the phone yet: the event is in the first load, then closes and leaves the next one.
    const view = await render(tree(ready([event])));
    await advance();
    expect(names).toEqual(["Night Market"]);
    await view.rerender(tree(ready([])));
    await advance();
    const saved = await t.store.getCached("acct-1", "door-events");
    expect(saved && JSON.parse(saved.value)).toMatchObject([{ eventId: EVENT_ID, title: "Night Market" }]);
    expect(names).toEqual(["Night Market"]);
    // It settles: catching up in memory doesn't save again and again.
    const count = writes.mock.calls.length;
    await advance(1000);
    expect(writes.mock.calls.length).toBe(count);
  });

  it("a save still out when the stored list is read again still lands in memory (cached-door-events.ts:99)", async () => {
    const t = testStore();
    const event = (eventId: string, title: string): DoorEvent => ({
      eventId,
      title,
      startsAt: "2026-10-17T08:00:00.000Z",
      endsAt: "2026-10-17T12:00:00.000Z",
      timeZone: "Australia/Melbourne",
      venueName: "Queen Vic",
      suburb: "Melbourne",
      runBy: "organiser",
    });
    const both = [event(EVENT_ID, "Night Market"), event("33333333-3333-4333-8333-333333333333", "Day Market")];
    await t.store.claim("acct-1");
    await t.store.setCached("acct-1", "door-events", JSON.stringify([both[0]]));
    let names: string[] = [];
    function Probe({ state }: { state: DoorEventsState }) {
      const { saved } = useCachedDoorEvents(state);
      names = saved?.events.map((e) => e.title) ?? [];
      return null;
    }
    const ready = (events: DoorEvent[]): DoorEventsState => ({ status: "ready", events, refreshing: false, more: null, loadingMore: false, moreError: null });
    const failed: DoorEventsState = { status: "error", message: "Couldn’t reach Sheltüh." };
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    const setCached = jest.fn(async (...args: Parameters<DoorStore["setCached"]>) => {
      if (hold) await hold;
      return t.store.setCached(...args);
    });
    const store: DoorStore = { ...t.store, setCached };
    const tree = (state: DoorEventsState) => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={authValue()}>
          <OfflineDoorProvider store={store}>
            <Probe state={state} />
          </OfflineDoorProvider>
        </AuthContext.Provider>
      </SafeAreaProvider>
    );
    const view = await render(tree(failed));
    await advance();
    expect(names).toEqual(["Night Market"]);
    // Back from an error: the stored list is read again while the new one's save is held.
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await view.rerender(tree(ready(both)));
    await advance();
    hold = null;
    release();
    await advance();
    expect(names).toEqual(["Night Market", "Day Market"]);
  });

  it("a list sent again while an older save is still out is saved again, not skipped (cached-door-events.ts:95)", async () => {
    const t = testStore();
    const event = (eventId: string, title: string): DoorEvent => ({
      eventId,
      title,
      startsAt: "2026-10-17T08:00:00.000Z",
      endsAt: "2026-10-17T12:00:00.000Z",
      timeZone: "Australia/Melbourne",
      venueName: "Queen Vic",
      suburb: "Melbourne",
      runBy: "organiser",
    });
    const both = [event(EVENT_ID, "Night Market"), event("33333333-3333-4333-8333-333333333333", "Day Market")];
    const one = [both[0]];
    function Probe({ state }: { state: DoorEventsState }) {
      useCachedDoorEvents(state);
      return null;
    }
    const ready = (events: DoorEvent[]): DoorEventsState => ({ status: "ready", events, refreshing: false, more: null, loadingMore: false, moreError: null });
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    const setCached = jest.fn(async (...args: Parameters<DoorStore["setCached"]>) => {
      if (hold) await hold;
      return t.store.setCached(...args);
    });
    const store: DoorStore = { ...t.store, setCached };
    const tree = (state: DoorEventsState) => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={authValue()}>
          <OfflineDoorProvider store={store}>
            <Probe state={state} />
          </OfflineDoorProvider>
        </AuthContext.Provider>
      </SafeAreaProvider>
    );
    const view = await render(tree(ready(both)));
    await advance();
    // The next save is held; meanwhile the first load comes back (the same list as the save already done).
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await view.rerender(tree(ready(one)));
    await view.rerender(tree(ready(both)));
    hold = null;
    release();
    await advance();
    const saved = await t.store.getCached("acct-1", "door-events");
    expect(saved && JSON.parse(saved.value).map((e: DoorEvent) => e.title)).toEqual(["Night Market", "Day Market"]);
  });

  it("the review screen works for a closed event, straight from the picker", async () => {
    const t = testStore();
    await refusedLetIn(t.store, EVENT_ID);
    summaries.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(t.store, <ReviewScreen />);
    expect(screen.getByRole("button", { name: "Mark reviewed, code ends 2HXD" })).toBeTruthy();
  });
});

describe("the event's own time zone when Sheltüh can't be reached", () => {
  // Melbourne is AEDT (UTC+11) on NOW's date, Brisbane AEST (UTC+10) and Perth AWST (UTC+8).
  const LET_IN_AT = "2026-10-17T09:42:00.000Z";
  const CHECKED_IN_AT = "2026-10-17T09:30:00.000Z";

  /** The picker's list saved on this phone, with the event in `timeZone`. */
  async function saveList(store: DoorStore, timeZone: string) {
    await store.claim("acct-1");
    const event: DoorEvent = {
      eventId: EVENT_ID,
      title: "Night Market",
      startsAt: "2026-10-17T08:00:00.000Z",
      endsAt: "2026-10-17T12:00:00.000Z",
      timeZone,
      venueName: "Kings Park",
      suburb: "Perth",
      runBy: "organiser",
    };
    await store.setCached("acct-1", "door-events", JSON.stringify([event]));
  }

  /** A let-in at LET_IN_AT that Sheltüh refused at sync: already checked in at CHECKED_IN_AT. */
  async function refusedLetIn(store: DoorStore) {
    await store.claim("acct-1");
    const entry = await store.add("acct-1", EVENT_ID, {
      kind: "queued",
      state: "pending",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: "00000000-0000-4000-8000-000000000009", at: Date.parse(LET_IN_AT) },
    });
    if (entry) {
      await store.update("acct-1", {
        ...entry,
        state: "review",
        settledAt: NOW.getTime(),
        payload: { ...entry.payload, answer: { outcome: "already_checked_in", ticketTypeName: "General admission", checkedInAt: CHECKED_IN_AT } },
      });
    }
  }

  const brisbane = summary({ event: { ...summary().event, timeZone: "Australia/Brisbane", state: "QLD" } });
  // `times`: the refused let-in's Already checked in and Let in offline times, then the panel's (a let-in at NOW).
  const cases: { name: string; loaded: boolean; saved: string | null; times: [string, string, string] }[] = [
    { name: "no summary, a saved Perth event: Perth times", loaded: false, saved: "Australia/Perth", times: ["5:30 pm", "5:42 pm", "5:56 pm"] },
    { name: "no summary, nothing saved: Melbourne times, as before", loaded: false, saved: null, times: ["8:30 pm", "8:42 pm", "8:56 pm"] },
    { name: "the summary's zone wins over the saved one", loaded: true, saved: "Australia/Perth", times: ["7:30 pm", "7:42 pm", "7:56 pm"] },
  ];

  it.each(cases)("Needs review: $name", async ({ loaded, saved, times: [checkedIn, letIn] }) => {
    const t = testStore();
    if (saved) await saveList(t.store, saved);
    await refusedLetIn(t.store);
    if (loaded) summaries.mockResolvedValue(brisbane);
    else summaries.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(t.store, <ReviewScreen />);
    expect(screen.getByText(`Already checked in at ${checkedIn}`)).toBeTruthy();
    expect(screen.getByText(new RegExp(`· Let in offline .*${letIn}$`))).toBeTruthy();
  });

  it.each(cases)("the Scanned on this phone panel: $name", async ({ loaded, saved, times: [, , panel] }) => {
    const t = testStore();
    if (saved) await saveList(t.store, saved);
    if (loaded) summaries.mockResolvedValue(brisbane);
    else summaries.mockRejectedValue(new ApiError(0, "x"));
    scans.mockRejectedValue(new ApiError(0, "x"));
    await renderDoor(t.store);
    await fireEvent.press(screen.getByRole("switch", { name: "Offline door" }));
    await advance();
    await typeAndCheck("7KQM-2HXD");
    await fireEvent.press(screen.getByRole("button", { name: "Let in, check later" }));
    await advance(3000);
    await camera("SH1:7KQM-2HXD");
    await advance();
    expect(screen.getByText("Scanned on this phone")).toBeTruthy();
    expect(screen.getByText(`Let in offline on this phone at ${panel}. Sheltüh hasn’t checked it yet.`)).toBeTruthy();
  });
});

describe("CodeRabbit minors on the door", () => {
  const ADMISSION = "77777777-7777-4777-8777-777777777777";

  it("an undo Sheltüh says was already done still makes this phone forget the admission ([eventId]/index.tsx:157)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.setSetting("offline-door", "on");
    await t.store.add("acct-1", EVENT_ID, {
      kind: "admitted",
      state: "done",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: null, at: 1, checkInId: ADMISSION },
    });
    summaries.mockResolvedValue(summary({ recent: [logEntry({ checkInId: ADMISSION })] }));
    undos.mockResolvedValue({ outcome: "not_checked_in", ticket: { ticketTypeName: "General admission", codeLast4: "2HXD" } });
    await renderDoor(t.store);
    await fireEvent.press(screen.getByRole("button", { name: /^Undo check-in, General admission/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Scanned by mistake" }));
    const undo = screen.getAllByRole("button", { name: "Undo check-in" });
    await fireEvent.press(undo[undo.length - 1]);
    await advance();
    expect(undos).toHaveBeenCalledTimes(1);
    expect(await t.store.entries("acct-1", EVENT_ID)).toEqual([]);
  });

  it("an undo whose offline record can't be cleared is still undone, and says this phone may still refuse it offline ([eventId]/index.tsx:161)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.setSetting("offline-door", "on");
    await t.store.add("acct-1", EVENT_ID, {
      kind: "admitted",
      state: "done",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: null, at: 1, checkInId: ADMISSION },
    });
    summaries.mockResolvedValue(summary({ recent: [logEntry({ checkInId: ADMISSION })] }));
    const stuck: DoorStore = { ...t.store, remove: () => Promise.reject(new Error("locked")) };
    await renderDoor(stuck);
    await fireEvent.press(screen.getByRole("button", { name: /^Undo check-in, General admission/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Scanned by mistake" }));
    const undo = screen.getAllByRole("button", { name: "Undo check-in" });
    await fireEvent.press(undo[undo.length - 1]);
    await advance();
    // The undo stands: the sheet closed and it was said.
    expect(undos).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("header", { name: "Undo this check-in?" })).toBeNull();
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith("Check-in undone. General admission, code ends 2HXD.", { queue: true });
    // And what the phone couldn't do, shown and said.
    const words = notForgotten("2HXD");
    expect(words).toBe("Undone on Sheltüh, but this phone couldn’t clear its record of code ends 2HXD. Offline, it may still refuse it.");
    expect(screen.getByText(words)).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith(words, { queue: true });
    expect(await t.store.entries("acct-1", EVENT_ID)).toHaveLength(1);
  });

  it("Sign out waits for the signed-in account's door, so its warning and wipe see the stored let-ins (sign-out.ts:41)", async () => {
    const t = testStore();
    const offlineDoor = new OfflineDoor({ store: t.store, account: "acct-1", send: jest.fn(), signedInAccount: () => "acct-1" });
    const tree = () => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={authValue()}>
          <DoorPickerScreen />
        </AuthContext.Provider>
      </SafeAreaProvider>
    );
    // Signed in, inside the door's screens, but the account's door not made yet: no Sign out to tap.
    mockOfflineDoor = { door: null, snapshot: offlineDoor.getSnapshot() };
    const view = await render(tree());
    await advance();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    // The door is there: Sign out is.
    await offlineDoor.init();
    mockOfflineDoor = { door: offlineDoor, snapshot: offlineDoor.getSnapshot() };
    await view.rerender(tree());
    await advance();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    offlineDoor.dispose();
  });

  it("a new account's door never gets the last account's log (useEventLog.ts:39)", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.setSetting("offline-door", "on");
    await t.store.add("acct-1", EVENT_ID, {
      kind: "admitted",
      state: "done",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: null, at: 1 },
    });
    const seen: { account: string; sighting: unknown }[] = [];
    let account = "acct-1";
    function Probe() {
      const { log } = useEventLog(EVENT_ID);
      if (log) seen.push({ account, sighting: log.sighting("7KQM-2HXD") });
      return null;
    }
    const tree = (userId: string) => (
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={authValue({ state: { status: "signed-in", userId, email: "door@example.com", isAdmin: false, emailConfirmed: true } })}>
          <OfflineDoorProvider store={t.store}>
            <Probe />
          </OfflineDoorProvider>
        </AuthContext.Provider>
      </SafeAreaProvider>
    );
    const view = await render(tree("acct-1"));
    await advance();
    expect(seen.some((s) => s.account === "acct-1" && s.sighting !== null)).toBe(true);
    account = "acct-2";
    await view.rerender(tree("acct-2"));
    await advance();
    // The new account's log did open, and every one seen for it is its own (another account signing in wiped the store).
    const forNew = seen.filter((s) => s.account === "acct-2");
    expect(forNew.length).toBeGreaterThan(0);
    expect(forNew.every((s) => s.sighting === null)).toBe(true);
  });
});

describe("signing out from the picker", () => {
  it("warns that unsynced let-ins will be deleted, then wipes them and the key, and signs out", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.add("acct-1", EVENT_ID, {
      kind: "queued",
      state: "pending",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: "00000000-0000-4000-8000-000000000009", at: 1 },
    });
    let buttons: AlertButton[] = [];
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_title, _message, given) => {
      buttons = given ?? [];
    });
    scans.mockRejectedValue(new ApiError(0, "x"));
    // As AuthProvider's: the session goes, then its cleanup runs the door's wipe.
    const signOut = jest.fn(async (options?: SignOutOptions) => {
      await options?.alsoWipe?.();
    });
    await renderDoor(t.store, <DoorPickerScreen />, authValue({ signOut }));
    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    await advance();
    expect(alert).toHaveBeenCalledWith(
      "1 offline let-in hasn’t synced",
      "Signing out deletes it from this phone, and Sheltüh never checks it. Stay signed in with a connection until it syncs.",
      expect.any(Array),
    );
    expect(buttons.map((b) => b.text)).toEqual(["Cancel", "Sign out and delete"]);
    await act(async () => buttons[1].onPress?.());
    await advance();
    expect(await t.store.pendingCount("acct-1")).toBe(0);
    expect(t.keys.value).toBeNull();
    expect(signOut).toHaveBeenCalled();
  });

  it("a sign-out that fails deletes nothing: the person is still signed in", async () => {
    const t = testStore();
    await t.store.claim("acct-1");
    await t.store.add("acct-1", EVENT_ID, {
      kind: "queued",
      state: "pending",
      payload: { code: "7KQM-2HXD", last4: "2HXD", requestId: "00000000-0000-4000-8000-000000000009", at: 1 },
    });
    let buttons: AlertButton[] = [];
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_title, _message, given) => {
      if (given) buttons = given;
    });
    scans.mockRejectedValue(new ApiError(0, "x"));
    const signOut = jest.fn(async () => {
      throw new SignOutFailedError();
    });
    await renderDoor(t.store, <DoorPickerScreen />, authValue({ signOut }));
    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    await advance();
    await act(async () => buttons[1].onPress?.());
    await advance();
    expect(alert).toHaveBeenLastCalledWith("Still signed in", "Couldn’t sign out. Check your connection, then try again.");
    expect(await t.store.pendingCount("acct-1")).toBe(1);
  });
});
