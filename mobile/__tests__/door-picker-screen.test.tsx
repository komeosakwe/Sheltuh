import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import DoorPickerScreen from "~/app/(host)/door/index";
import { Alert, type AlertButton } from "react-native";
import { AuthContext, CleanupFailedError, SignOutFailedError, type AuthContextValue } from "~/auth/AuthProvider";
import SignInScreen from "~/app/(host)/sign-in";
import { OfflineSession } from "~/auth/OfflineSession";
import EventDoorScreen from "~/app/(host)/door/[eventId]/index";
import { fakeAuth } from "./fake-auth";
import { eventUuid, OWN_ID, summaryItem } from "./fixtures";

// Names starting "mock" may be used in jest.mock's (hoisted) factories.
const mockPush = jest.fn();
let mockEventId = "";
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({ eventId: mockEventId }),
  // On a real screen this runs when it comes into view; here, once on mount.
  useFocusEffect: (effect: () => void) => jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect]),
}));

let mockApi: ApiClient;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));
// Recent searches' file (expo-file-system isn't in Jest): a sign-out on purpose clears them.
const mockRecent = { clear: jest.fn(async () => undefined) };
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

const NOW = Date.parse("2026-11-28T09:00:00.000Z");

function fakeApi(route: (path: string) => unknown): ApiClient {
  return {
    origin: "https://sheltuh.example",
    assetUrl: () => undefined,
    request: async <T,>(path: string) => route(path) as T,
  };
}

async function renderScreen(screenElement: React.ReactElement, overrides: Partial<AuthContextValue> = {}, isAdmin = false) {
  const auth = fakeAuth({ status: "signed-in", userId: "u", email: "door@example.com", isAdmin, emailConfirmed: true }, overrides);
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={auth}>{screenElement}</AuthContext.Provider>
    </SafeAreaProvider>,
  );
  return auth;
}

const renderPicker = (overrides: Partial<AuthContextValue> = {}) => renderScreen(<DoorPickerScreen />, overrides);

describe("the door picker screen", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    mockPush.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("lists the open doors in their groups and opens one", async () => {
    mockApi = fakeApi(() => ({
      items: [
        summaryItem(),
        summaryItem({ eventId: eventUuid(2), title: "Sunday brunch set", startsAt: "2026-11-28T14:00:00.000Z", endsAt: "2026-11-28T16:00:00.000Z" }),
        summaryItem({ eventId: eventUuid(3), title: "Next week", startsAt: "2026-12-05T08:00:00.000Z", endsAt: "2026-12-05T12:00:00.000Z" }),
        summaryItem({ eventId: eventUuid(4), title: "Elsewhere", ticketingMode: "external" }),
      ],
      counts: {},
    }));
    await renderPicker();
    expect(await screen.findByRole("header", { name: "On now" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Later" })).toBeTruthy();
    expect(screen.queryByText("Next week")).toBeNull();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: /^Basement jazz\./ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/door/[eventId]", params: { eventId: OWN_ID } });
  });

  it("links to About and legal, where the privacy policy is, signed in", async () => {
    mockApi = fakeApi(() => ({ items: [], counts: {} }));
    await renderPicker();
    await fireEvent.press(await screen.findByRole("link", { name: "About and legal" }));
    expect(mockPush).toHaveBeenCalledWith("/acknowledgements");
  });

  it("says it's for approved organisers on a 403", async () => {
    mockApi = fakeApi(() => {
      throw new ApiError(403, "You need an approved organiser.");
    });
    await renderPicker();
    expect(await screen.findByRole("header", { name: "For approved organisers" })).toBeTruthy();
  });

  it("says when no door is open yet", async () => {
    mockApi = fakeApi(() => ({ items: [], counts: {} }));
    await renderPicker();
    expect(await screen.findByRole("header", { name: "No doors open right now" })).toBeTruthy();
  });

  it("shows a failure with Try again, which asks again", async () => {
    let calls = 0;
    mockApi = fakeApi(() => {
      calls += 1;
      throw new ApiError(0, "Couldn’t reach Sheltüh. Check your connection, then try again.");
    });
    await renderPicker();
    expect(await screen.findByRole("header", { name: "Couldn’t load your events" })).toBeTruthy();
    expect(screen.getByText("Couldn’t reach Sheltüh. Check your connection, then try again.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("header", { name: "Couldn’t load your events" });
    expect(calls).toBe(2);
  });

  it("re-checks the session on a 401, and never signs out from here", async () => {
    let calls = 0;
    mockApi = fakeApi(() => {
      calls += 1;
      if (calls === 1) throw new ApiError(401, "Sign in.");
      return { items: [summaryItem()], counts: {} };
    });
    const auth = await renderPicker();
    expect(await screen.findByRole("header", { name: "Sheltüh didn’t accept this sign-in" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("header", { name: "On now" })).toBeTruthy();
    expect(auth.recheckSession).toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("says when the re-check couldn't reach Sheltüh", async () => {
    mockApi = fakeApi(() => {
      throw new ApiError(401, "Sign in.");
    });
    const auth = await renderPicker({ recheckSession: jest.fn(async () => "offline" as const) });
    await screen.findByRole("header", { name: "Sheltüh didn’t accept this sign-in" });
    await fireEvent.press(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Couldn’t reach Sheltüh to check it. Check your connection, then try again.")).toBeTruthy();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("offers Load more when one load didn't read every page", async () => {
    let n = 0;
    mockApi = fakeApi((path) => {
      n += 1;
      const item = summaryItem({ eventId: eventUuid(n), title: `Event ${n}`, startsAt: "2026-11-28T10:00:00.000Z", endsAt: "2026-11-28T12:00:00.000Z" });
      return path.includes("cursor=c4") ? { items: [item], counts: {} } : { items: [item], nextCursor: `c${n}`, counts: {} };
    });
    await renderPicker();
    await fireEvent.press(await screen.findByRole("button", { name: "Load more events" }));
    expect(await screen.findByText("Event 5")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more events" })).toBeNull();
  });
});

describe("signing out", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    mockApi = fakeApi(() => ({ items: [], counts: {} }));
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  /** Taps Sign out, confirms it, and returns what the app said afterwards. */
  async function signOutWith(signOut: AuthContextValue["signOut"]) {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderPicker({ signOut });
    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    const buttons: AlertButton[] = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((button) => button.text === "Sign out")?.onPress?.();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
    return alert.mock.calls[1];
  }

  it("clears recent searches with the rest of this phone's data, inside sign-out's own cleanup", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockRecent.clear.mockClear();
    const auth = await renderPicker();
    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    const buttons: AlertButton[] = alert.mock.calls[0]?.[2] ?? [];
    buttons.find((button) => button.text === "Sign out")?.onPress?.();
    expect(auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function) });
    expect(mockRecent.clear).not.toHaveBeenCalled();
    await jest.mocked(auth.signOut).mock.calls[0]?.[0]?.alsoWipe?.();
    expect(mockRecent.clear).toHaveBeenCalledTimes(1);
  });

  it("says when it signed out but this phone couldn't clear its saved data", async () => {
    const said = await signOutWith(jest.fn(async () => Promise.reject(new CleanupFailedError())));
    expect(said).toEqual(["Signed out", "This phone couldn’t clear its saved data. Restart the app."]);
  });

  it("says when it's still signed in", async () => {
    const said = await signOutWith(jest.fn(async () => Promise.reject(new SignOutFailedError())));
    expect(said).toEqual(["Still signed in", "Couldn’t sign out. Check your connection, then try again."]);
  });

  it("says on the sign-in screen when a reset's session couldn't be ended, apart from this phone's wipe", async () => {
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={fakeAuth({ status: "signed-out", resetSessionKept: true })}>
          <SignInScreen />
        </AuthContext.Provider>
      </SafeAreaProvider>,
    );
    expect(
      screen.getByRole("alert", {
        name: "Signed out on this phone, but Sheltüh couldn’t end the reset session. Sign in on sheltuh.com.au, then sign out there to end it.",
      }),
    ).toBeTruthy();
    expect(screen.queryByText(/couldn’t clear its saved data/)).toBeNull();
  });

  it("says it on the sign-in screen too, where the app lands", async () => {
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={fakeAuth({ status: "signed-out", cleanupFailed: true })}>
          <SignInScreen />
        </AuthContext.Provider>
      </SafeAreaProvider>,
    );
    expect(screen.getByRole("alert", { name: "Signed out, but this phone couldn’t clear its saved data. Restart the app." })).toBeTruthy();
    expect(screen.queryByText(/couldn’t end the reset session/)).toBeNull();
  });
});

describe("opening offline with a stored session", () => {
  it("offers a retry, never sign-in", async () => {
    const auth = fakeAuth({ status: "offline" });
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <AuthContext.Provider value={auth}>
          <OfflineSession />
        </AuthContext.Provider>
      </SafeAreaProvider>,
    );
    expect(screen.getByRole("header", { name: "Couldn’t reach Sheltüh" })).toBeTruthy();
    expect(screen.getByText("You’re still signed in on this phone. Check your connection, then try again.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(auth.retrySession).toHaveBeenCalledTimes(1);
  });
});

describe("an event's door", () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] }));
  afterEach(() => jest.useRealTimers());

  it("is Event not found, without asking the API, for an id that isn't a uuid", async () => {
    const request = jest.fn();
    mockApi = { origin: "https://sheltuh.example", assetUrl: () => undefined, request };
    mockEventId = "../../admin/events";
    await renderScreen(<EventDoorScreen />);
    expect(await screen.findByRole("header", { name: "Event not found" })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it("re-checks the session on a 401, never signing out", async () => {
    mockApi = fakeApi(() => {
      throw new ApiError(401, "Sign in.");
    });
    mockEventId = OWN_ID;
    const auth = await renderScreen(<EventDoorScreen />, { recheckSession: jest.fn(async () => "offline" as const) });
    await fireEvent.press(await screen.findByRole("button", { name: "Check again" }));
    expect(auth.recheckSession).toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("explains an event whose tickets are sold elsewhere", async () => {
    mockApi = fakeApi(() => {
      throw new ApiError(409, "Tickets for this event are sold on another site.");
    });
    mockEventId = OWN_ID;
    await renderScreen(<EventDoorScreen />);
    expect(await screen.findByRole("header", { name: "Tickets are sold elsewhere" })).toBeTruthy();
  });
});
