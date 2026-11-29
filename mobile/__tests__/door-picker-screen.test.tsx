import { fireEvent, render, screen } from "@testing-library/react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import DoorPickerScreen from "~/app/door/index";
import { AuthContext, type AuthContextValue } from "~/auth/AuthProvider";
import { summaryItem } from "./fixtures";

// Names starting "mock" may be used in jest.mock's (hoisted) factories.
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));

let mockApi: ApiClient;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const NOW = Date.parse("2026-11-28T09:00:00.000Z");

function fakeApi(route: (path: string) => unknown): ApiClient {
  return {
    origin: "https://sheltuh.example",
    assetUrl: () => undefined,
    request: async <T,>(path: string) => route(path) as T,
  };
}

async function renderPicker(isAdmin = false) {
  const auth: AuthContextValue = {
    state: { status: "signed-in", userId: "u", email: "door@example.com", isAdmin },
    signIn: jest.fn(),
    requestPasswordReset: jest.fn(),
    confirmPasswordReset: jest.fn(),
    signOut: jest.fn(),
    getAccessToken: jest.fn(),
  };
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={auth}>
        <DoorPickerScreen />
      </AuthContext.Provider>
    </SafeAreaProvider>,
  );
}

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
        summaryItem({ eventId: "later", title: "Sunday brunch set", startsAt: "2026-11-28T14:00:00.000Z", endsAt: "2026-11-28T16:00:00.000Z" }),
        summaryItem({ eventId: "next-week", title: "Next week", startsAt: "2026-12-05T08:00:00.000Z", endsAt: "2026-12-05T12:00:00.000Z" }),
        summaryItem({ eventId: "ext", title: "Elsewhere", ticketingMode: "external" }),
      ],
      counts: {},
    }));
    await renderPicker();
    expect(await screen.findByRole("header", { name: "On now" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Later" })).toBeTruthy();
    expect(screen.queryByText("Next week")).toBeNull();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: /^Basement jazz\./ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/door/[eventId]", params: { eventId: "ev-own" } });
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
});
