import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { ApiClient } from "~/api/client";
import SeatsRoute from "~/app/(fan)/seats/[slug]";
import { checkoutDraft, draftSeats } from "~/fan/checkout/checkout-draft";
import { eventCache } from "~/fan/event-cache";
import { saleChanged } from "~/fan/sale-changed";
import { seatCheckout } from "~/fan/seats/handoff";
import { seatMapCache } from "~/fan/seats/useSeatMap";
import { trackingRefs } from "~/fan/tracking-refs";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeApi, type Call } from "./fan-fixtures";
import { availability, MAP_VERSION, SEATED_ID, seatedPublicEvent, seatMapRecord } from "./seat-fixtures";

/** The seat picker's route (`/seats/{slug}`): Continue opens the app's own checkout with the chosen seats. */
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockCanGoBack = true;
let mockParams: Record<string, string> = {};
// The picker coming back into view: every focus effect again.
const mockFocusBumps = new Set<() => void>();
const refocus = () => act(async () => mockFocusBumps.forEach((bump) => bump()));
jest.mock("expo-router", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: () => mockCanGoBack }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (callback: () => void | (() => void)) => {
      const [n, setN] = React.useState(0);
      React.useEffect(() => {
        const bump = () => setN((x: number) => x + 1);
        mockFocusBumps.add(bump);
        return () => {
          mockFocusBumps.delete(bump);
        };
      }, []);
      React.useEffect(callback, [callback, n]);
    },
  };
});
jest.mock("expo-crypto", () => ({ ...jest.requireActual("expo-crypto"), randomUUID: () => "a-new-id" }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));
let mockApi: ApiClient & { calls: Call[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const NOW = new Date("2026-11-11T01:00:00.000Z");

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
  mockPush.mockClear();
  mockReplace.mockClear();
  mockBack.mockClear();
  mockCanGoBack = true;
  mockParams = { slug: "event-7" };
  eventCache.clear();
  trackingRefs.clear();
  checkoutDraft.clear();
  saleChanged.clearAll();
  jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(false);
  mockApi = fakeApi((path) => {
    if (path === "/events/slug/event-7") return seatedPublicEvent({ slug: "event-7" });
    if (path.startsWith(`/events/${SEATED_ID}/seat-map?v=`)) return seatMapRecord();
    if (path === `/events/${SEATED_ID}/seat-availability`) return availability([]);
    if (path.endsWith("/view")) return undefined;
    throw new Error(`unexpected ${path}`);
  });
});

afterEach(() => {
  seatCheckout.clearAll();
  seatMapCache.clear();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function show() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>
        <SeatsRoute />
      </PaletteScope>
    </SafeAreaProvider>,
  );
  await act(async () => undefined);
  await act(async () => undefined);
}

async function chooseAndContinue() {
  await fireEvent.press(await screen.findByRole("tab", { name: "List" }));
  await fireEvent.press(screen.getByRole("checkbox", { name: /Row B, Seat 4,/ }));
  await fireEvent.press(screen.getByRole("checkbox", { name: /Row C, Seat 1,/ }));
  await fireEvent.press(screen.getByRole("button", { name: /^Continue · A\$/ }));
}

describe("the seat picker's route", () => {
  it("Continue opens the native checkout with the chosen seats as the API takes them", async () => {
    await show();
    await chooseAndContinue();
    expect(mockPush).toHaveBeenCalledWith("/checkout");
    const draft = checkoutDraft.get();
    if (!draft) throw new Error("no draft");
    expect(draft.event.id).toBe(SEATED_ID);
    expect(draftSeats(draft)).toEqual({ mapVersion: MAP_VERSION, seatIds: ["B4", "C1"] });
    expect(draft.seats?.seats.map((seat) => [seat.ticketTypeId, seat.label])).toEqual([
      ["std", "Stalls · Row B · Seat 4"],
      ["std", "Stalls · Row C · Seat 1"],
    ]);
    expect(draft.quantities).toEqual({});
    expect(draft).not.toHaveProperty("trackingCode");
  });

  it("credits a tracking link's code the picker was opened with (a link to the web's seat page)", async () => {
    mockParams = { slug: "event-7", ref: "ABC234" };
    await show();
    await chooseAndContinue();
    expect(checkoutDraft.get()?.trackingCode).toBe("abc234");
    expect(trackingRefs.get(SEATED_ID)).toBe("abc234");
  });

  it("uses the event's kept code from its page, and drops a malformed one", async () => {
    trackingRefs.remember(SEATED_ID, "xyz789");
    mockParams = { slug: "event-7", ref: "../door" };
    await show();
    await chooseAndContinue();
    expect(checkoutDraft.get()?.trackingCode).toBe("xyz789");
  });

  it("back from a refused checkout, reads the event past the shared copy: general admission is lowered, the seats stay", async () => {
    let remaining: number | undefined;
    mockApi = fakeApi((path) => {
      if (path.startsWith("/events/slug/event-7")) {
        const event = seatedPublicEvent({ slug: "event-7" }, { ga: true });
        return { ...event, ticketTypes: event.ticketTypes.map((type) => (type.id === "ga" && remaining !== undefined ? { ...type, remaining } : type)) };
      }
      if (path.startsWith(`/events/${SEATED_ID}/seat-map?v=`)) return seatMapRecord();
      if (path === `/events/${SEATED_ID}/seat-availability`) return availability([]);
      throw new Error(`unexpected ${path}`);
    });
    await show();
    await fireEvent.press(await screen.findByRole("tab", { name: "List" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: /Row B, Seat 4,/ }));
    await fireEvent.press(screen.getByLabelText(/Details$/));
    await fireEvent.press(screen.getByRole("button", { name: /^Add one Standing/ }));
    await fireEvent.press(screen.getByRole("button", { name: /^Add one Standing/ }));

    saleChanged.mark("event-7");
    remaining = 1;
    await refocus();
    await act(async () => undefined);
    const reads = mockApi.calls.map((call) => call.path).filter((path) => path.startsWith("/events/slug/"));
    expect(reads).toEqual(["/events/slug/event-7", expect.stringMatching(/^\/events\/slug\/event-7\?fresh=a-new-id$/)]);
    expect(screen.getAllByText("Standing: now 1. Only 1 left.", { includeHiddenElements: true }).length).toBeGreaterThan(0);
    expect(screen.getByRole("checkbox", { name: /Row B, Seat 4,/, includeHiddenElements: true }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it("Back from a link (nothing under it) goes to the event's page", async () => {
    mockCanGoBack = false;
    await show();
    await fireEvent.press(await screen.findByRole("button", { name: /^Back to / }));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "event-7" } });
  });
});
