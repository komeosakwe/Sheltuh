import NetInfo from "@react-native-community/netinfo";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE, type ApiClient } from "~/api/client";
import { EXPIRED_MESSAGE, RELEASED_MESSAGE, seatCheckout, type SeatCheckoutRequest } from "~/fan/seats/handoff";
import { seatPickerLook } from "~/fan/seats/options";
import { NONE_CHOSEN, OFFLINE_BLOCK, SeatScreen } from "~/fan/seats/SeatScreen";
import { LIMIT_MESSAGE } from "~/fan/seats/selection";
import { AVAILABILITY_POLL_MS, seatMapCache } from "~/fan/seats/useSeatMap";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeApi, type Call } from "./fan-fixtures";
import { availability, MAP_VERSION, SEAT_COUNT, seatedEvent, SEATED_ID, seatMapRecord } from "./seat-fixtures";

// Focus as expo-router gives it, replayable: `refocus()` is the picker coming back into view (back from checkout).
const mockFocusBumps = new Set<() => void>();
jest.mock("expo-router", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return {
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
const refocus = () => act(async () => mockFocusBumps.forEach((bump) => bump()));

/** Wed 11 Nov 2026: before the fixture's Sat 14 Nov. */
const NOW = new Date("2026-11-11T01:00:00.000Z");
const MAP_PATH = `/events/${SEATED_ID}/seat-map?v=${MAP_VERSION}`;
const AVAILABILITY_PATH = `/events/${SEATED_ID}/seat-availability`;

let mockUnavailable: number[] = [];
let mockMapAnswer: () => unknown = () => seatMapRecord();
let mockAvailabilityAnswer: () => unknown = () => availability(mockUnavailable);
let api: ApiClient & { calls: Call[] };
let onContinue: jest.Mock;
let onOpenWeb: jest.Mock;
let announce: jest.SpyInstance;

beforeEach(() => {
  mockUnavailable = [];
  mockMapAnswer = () => seatMapRecord();
  mockAvailabilityAnswer = () => availability(mockUnavailable);
  api = fakeApi((path) => {
    if (path.startsWith(`/events/${SEATED_ID}/seat-map?v=`)) return mockMapAnswer();
    if (path === AVAILABILITY_PATH) return mockAvailabilityAnswer();
    throw new Error(`unexpected ${path}`);
  });
  onContinue = jest.fn();
  onOpenWeb = jest.fn(async () => undefined);
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  // The same spy comes back in every test: only this test's announcements count.
  announce.mockClear();
  jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(false);
  seatPickerLook.continueOpensWeb = true;
});

afterEach(() => {
  seatCheckout.clearAll();
  seatMapCache.clear();
  jest.useRealTimers();
  jest.restoreAllMocks();
  (NetInfo.addEventListener as jest.Mock).mockReset().mockReturnValue(jest.fn());
});

async function show(options: { free?: boolean; ga?: boolean; now?: Date } = {}) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>
        <SeatScreen
          api={api}
          event={seatedEvent({}, options)}
          now={options.now ?? NOW}
          onBack={jest.fn()}
          onContinue={onContinue}
          onOpenWeb={onOpenWeb}
        />
      </PaletteScope>
    </SafeAreaProvider>,
  );
  await act(async () => undefined);
}

const openList = () => fireEvent.press(screen.getByRole("tab", { name: "List" }));
const seatBox = (name: RegExp) => screen.getByRole("checkbox", { name });
const continueButton = () => screen.getByRole("button", { name: /^Continue/ });
const said = () => announce.mock.calls.map(([text]) => text as string);

describe("the seat picker", () => {
  it("loads the map at the event's version with its availability, and starts with nothing chosen", async () => {
    mockUnavailable = [6];
    await show();
    expect(api.calls.map((call) => call.path)).toEqual(expect.arrayContaining([MAP_PATH, AVAILABILITY_PATH]));
    expect(screen.getByRole("header", { name: "Choose seats" })).toBeTruthy();
    expect(screen.getByRole("image", { name: `Seat map of Interconnect Studio. ${SEAT_COUNT - 2} seats available. To choose seats with a screen reader, use the List tab.` })).toBeTruthy();
    // Empty selection: Continue is off and says why.
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByLabelText("No seats chosen. From A$32.30. Details")).toBeTruthy();
    expect(continueButton().props.accessibilityHint).toBe(NONE_CHOSEN);
    expect(screen.getByText(NONE_CHOSEN, { includeHiddenElements: true })).toBeTruthy();
  });

  it("starts a screen-reader user on the List (the map is one image to them)", async () => {
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
    await show();
    expect(screen.getByRole("tab", { name: "List" }).props.accessibilityState).toMatchObject({ selected: true });
    expect(seatBox(/^Stalls, Row B, Seat 2,/)).toBeTruthy();
  });

  it("lists every seat with its place, kind and price, and marks unavailable ones", async () => {
    mockUnavailable = [6];
    await show();
    await openList();
    expect(seatBox(/^Stalls, Row B, Seat 2, Standard, A\$32\.30 incl\. booking fee$/)).toBeTruthy();
    expect(seatBox(/^Stalls, Row A, Wheelchair space 1, Premium, A\$64\.10 incl\. booking fee$/)).toBeTruthy();
    expect(seatBox(/^Stalls, Row A, Seat 2, companion seat, Premium/)).toBeTruthy();
    expect(seatBox(/^Box A, Seat 1, Standard/)).toBeTruthy();
    // Available only (the default) hides B1 (taken) and C6 (blocked); showing all lists them, disabled.
    expect(screen.queryByRole("checkbox", { name: /Row B, Seat 1,/ })).toBeNull();
    await fireEvent.press(screen.getByRole("checkbox", { name: "Available seats only" }));
    const taken = seatBox(/^Stalls, Row B, Seat 1, unavailable$/);
    expect(taken.props.accessibilityState).toMatchObject({ disabled: true, checked: false });
    expect(seatBox(/^Stalls, Row C, Seat 6, unavailable$/)).toBeTruthy();
  });

  it("filters the list by price", async () => {
    await show();
    await openList();
    await fireEvent.press(screen.getByRole("radio", { name: "Premium · A$64.10" }));
    expect(screen.queryByRole("checkbox", { name: /Row B, Seat 2/ })).toBeNull();
    expect(seatBox(/^Stalls, Row A, Seat 3/)).toBeTruthy();
  });

  it("chooses and removes seats, saying the total, and puts the total on Continue once it goes native", async () => {
    seatPickerLook.continueOpensWeb = false;
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    expect(said()).toContain("Added Stalls, Row B, Seat 2, A$32.30. 1 seat, total A$32.30 incl. booking fees.");
    expect(seatBox(/Row B, Seat 2,/).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(seatBox(/Row A, Seat 3,/));
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: false });
    expect(screen.getByRole("button", { name: "Continue · A$96.40" })).toBeTruthy();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    expect(said()).toContain("Removed Stalls, Row B, Seat 2. 1 seat, total A$64.10 incl. booking fees.");
  });

  it("asks before a wheelchair space, and Cancel leaves it unchosen", async () => {
    await show();
    await openList();
    await fireEvent.press(seatBox(/Wheelchair space 1,/));
    expect(screen.getByText("This space is kept for a wheelchair user. Book it only if you or someone in your group needs it.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(seatBox(/Wheelchair space 1,/).props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(seatBox(/Wheelchair space 1,/));
    await fireEvent.press(screen.getByRole("button", { name: "Choose this seat" }));
    expect(seatBox(/Wheelchair space 1,/).props.accessibilityState).toMatchObject({ checked: true });
  });

  it("refuses the 11th seat with the limit's words, leaving the 10 chosen", async () => {
    await show();
    await openList();
    for (const name of [/Row B, Seat 1,/, /Row B, Seat 2,/, /Row B, Seat 3,/, /Row B, Seat 4,/, /Row B, Seat 5,/, /Row B, Seat 6,/, /Row C, Seat 1,/, /Row C, Seat 2,/, /Row C, Seat 3,/, /Row C, Seat 4,/]) {
      await fireEvent.press(seatBox(name));
    }
    expect(screen.getByLabelText(/^10 seats, total A\$323 incl\. booking fees\. Details$/)).toBeTruthy();
    await fireEvent.press(seatBox(/Row C, Seat 5,/));
    expect(seatBox(/Row C, Seat 5,/).props.accessibilityState).toMatchObject({ checked: false });
    // Still enabled at the limit: a press says why nothing changed.
    expect(seatBox(/Row C, Seat 5,/).props.accessibilityState.disabled).toBeFalsy();
    expect(said()).toContain(LIMIT_MESSAGE);
    expect(screen.getByLabelText(LIMIT_MESSAGE)).toBeTruthy();
  });

  it("drops a chosen seat the next poll shows taken, and says so", async () => {
    jest.useFakeTimers();
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    await fireEvent.press(seatBox(/Row B, Seat 3,/));
    mockUnavailable = [7];
    await act(async () => {
      jest.advanceTimersByTime(AVAILABILITY_POLL_MS);
    });
    const text = "Stalls, Row B, Seat 2 was just taken and has been removed from your seats.";
    expect(screen.getByLabelText(text)).toBeTruthy();
    expect(said()).toContain(text);
    expect(screen.getByLabelText(/^1 seat, total A\$32\.30/)).toBeTruthy();
  });

  it("says availability may be stale after three failed polls", async () => {
    jest.useFakeTimers();
    await show();
    mockAvailabilityAnswer = () => {
      throw new ApiError(0, OFFLINE_MESSAGE);
    };
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(AVAILABILITY_POLL_MS);
      });
    }
    expect(screen.getByText(/^Availability last updated .+ Seats may already be taken\.$/)).toBeTruthy();
  });

  it("blocks Continue offline, saying why", async () => {
    (NetInfo.addEventListener as jest.Mock).mockImplementation((listener: (state: object) => void) => {
      listener({ isConnected: false, isInternetReachable: false });
      return jest.fn();
    });
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    expect(continueButton().props.accessibilityState).toMatchObject({ disabled: true });
    expect(continueButton().props.accessibilityHint).toBe(OFFLINE_BLOCK);
    expect(screen.getByText("You’re offline. The seats shown may have changed.")).toBeTruthy();
  });

  it("hands the chosen seats to checkout (native), keeping them for the way back", async () => {
    seatPickerLook.continueOpensWeb = false;
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row C, Seat 1,/));
    await fireEvent.press(seatBox(/Row B, Seat 4,/));
    await fireEvent.press(continueButton());
    const request = onContinue.mock.calls[0]?.[0] as SeatCheckoutRequest;
    expect(request.seats).toEqual({ mapVersion: MAP_VERSION, seatIds: ["B4", "C1"] });
    expect(seatCheckout.get(SEATED_ID)).toEqual(request);
    expect(seatCheckout.kept(SEATED_ID)?.selectedIds).toEqual(["C1", "B4"]);
    expect(onOpenWeb).not.toHaveBeenCalled();
  });

  it("opens the web's seat page while the native checkout isn't plugged in, saying they'll choose again", async () => {
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    expect(screen.getByText("You’ll choose seats again on sheltuh.com.au.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    await fireEvent.press(continueButton());
    expect(onOpenWeb).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("back from checkout: seats taken there leave the selection and show as taken", async () => {
    seatPickerLook.continueOpensWeb = false;
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    await fireEvent.press(seatBox(/Row B, Seat 3,/));
    await fireEvent.press(continueButton());
    seatCheckout.finish(SEATED_ID, { kind: "seats_taken", seatIds: ["B2"] });
    mockUnavailable = [7];
    await refocus();
    expect(screen.getByLabelText(/^Some seats were taken while you were choosing: Stalls · Row B · Seat 2\./)).toBeTruthy();
    // Said once, by the checkout's answer: the poll that follows doesn't say it again.
    expect(said().filter((text) => text.includes("was just taken"))).toEqual([]);
    expect(screen.getByLabelText(/^1 seat, total/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("checkbox", { name: "Available seats only" }));
    expect(seatBox(/^Stalls, Row B, Seat 2, unavailable$/)).toBeTruthy();
  });

  it("back from checkout after the pay window ran out: keeps the seats and says they were released, not charged", async () => {
    jest.useFakeTimers();
    seatPickerLook.continueOpensWeb = false;
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    await fireEvent.press(continueButton());
    seatCheckout.finish(SEATED_ID, { kind: "expired" });
    // The buyer's own hold can still read as taken for a moment: not "just taken".
    mockUnavailable = [7];
    await refocus();
    expect(screen.getByLabelText(EXPIRED_MESSAGE)).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(AVAILABILITY_POLL_MS);
    });
    expect(seatBox(/Row B, Seat 2,/).props.accessibilityState).toMatchObject({ checked: true });
    expect(said().filter((text) => text.includes("was just taken"))).toEqual([]);
  });

  it("back from checkout by going back: says the seats were released", async () => {
    seatPickerLook.continueOpensWeb = false;
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    await fireEvent.press(continueButton());
    seatCheckout.finish(SEATED_ID, { kind: "released" });
    await refocus();
    expect(screen.getByLabelText(RELEASED_MESSAGE)).toBeTruthy();
  });

  it("forgets the seats once tickets are issued", async () => {
    seatPickerLook.continueOpensWeb = false;
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    await fireEvent.press(continueButton());
    seatCheckout.finish(SEATED_ID, { kind: "done" });
    await refocus();
    expect(screen.getByLabelText(/^No seats chosen\./)).toBeTruthy();
  });

  it("reloads a replaced map and drops seats no longer on it", async () => {
    jest.useFakeTimers();
    await show();
    await openList();
    await fireEvent.press(seatBox(/Box A, Seat 1,/));
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    const next = seatMapRecord(MAP_VERSION + 1);
    next.template.sections = next.template.sections.filter((s) => s.id === "stalls");
    next.seatCount = 18;
    mockAvailabilityAnswer = () => availability([], MAP_VERSION + 1, 18);
    mockMapAnswer = () => next;
    // The poll names version 4; the picker asks for it.
    await act(async () => {
      jest.advanceTimersByTime(AVAILABILITY_POLL_MS);
    });
    await act(async () => undefined);
    expect(screen.getByLabelText("The seat map has been updated. Box A, Seat 1 is no longer on it and has been removed from your seats.")).toBeTruthy();
    expect(screen.getByLabelText(/^1 seat, total A\$32\.30/)).toBeTruthy();
  });

  it("shows a failed load with Try again, and a map that's gone as no seats", async () => {
    mockMapAnswer = () => {
      throw new ApiError(0, OFFLINE_MESSAGE);
    };
    await show();
    expect(screen.getByText("We couldn’t load the seat map")).toBeTruthy();
    mockMapAnswer = () => seatMapRecord();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("tab", { name: "Map" })).toBeTruthy();
  });

  it("says when the map is gone", async () => {
    mockMapAnswer = () => {
      throw new ApiError(404, "Seat map not found.");
    };
    await show();
    expect(screen.getByText("Seats aren’t on sale here")).toBeTruthy();
  });

  it("says in full why nothing can be chosen when every seat is held, instead of 'Choose a seat first'", async () => {
    mockUnavailable = Array.from({ length: SEAT_COUNT }, (_, i) => i);
    await show();
    const line = "Every seat is held by people checking out. Unbought seats return within 20 minutes.";
    const shown = screen.getByText(line, { includeHiddenElements: true });
    expect(shown.props.numberOfLines).toBeUndefined();
    expect(screen.queryByText(NONE_CHOSEN, { includeHiddenElements: true })).toBeNull();
    expect(screen.getByRole("button", { name: `No seats chosen. ${line} Details` })).toBeTruthy();
    expect(continueButton()).toBeDisabled();
  });

  it("is read-only once the event has ended", async () => {
    await show({ now: new Date("2026-12-01T00:00:00.000Z") });
    expect(screen.getByText("Ticket sales for this event have ended.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Continue/ })).toBeNull();
  });

  it("opens the details with each seat, a remove button and the totals", async () => {
    await show();
    await openList();
    await fireEvent.press(seatBox(/Row B, Seat 2,/));
    await fireEvent.press(screen.getByRole("button", { name: /^1 seat, total A\$32\.30 incl\. booking fees\. Details$/ }));
    const sheet = screen.getByText("Ticket face value").parent?.parent?.parent;
    expect(sheet).toBeTruthy();
    expect(screen.getByText("Stalls · Row B · Seat 2")).toBeTruthy();
    expect(screen.getByText("A$30.00")).toBeTruthy();
    expect(screen.getByText("A$2.30")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Remove Stalls, Row B, Seat 2" }));
    expect(within(screen.getByLabelText("Total Free")).getByText("Free")).toBeTruthy();
  });
});
