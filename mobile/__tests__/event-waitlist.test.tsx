import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, AppState, type AppStateStatus } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import EventScreen from "~/app/(fan)/events/[slug]";
import { AuthContext, type AuthState } from "~/auth/AuthProvider";
import { checkoutSelections } from "~/fan/checkout/checkout-store";
import { WAITLIST_JOIN_FAILED, WAITLIST_LEAVE_FAILED, WAITLIST_LEFT, WAITLIST_NOTE } from "~/fan/checkout/WaitlistAction";
import { eventCache } from "~/fan/event-cache";
import { CONFIRM_EMAIL_MESSAGE, CONFIRM_EMAIL_TO_JOIN_WAITLIST } from "~/fan/member/member-words";
import { MemberProvider } from "~/fan/member/MemberProvider";
import { viewBeacons } from "~/fan/beacons";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { eventId, fakeApi, publicEvent, ticket, type Call } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { metrics, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ getState: () => undefined }),
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ApiClient & { calls: Call[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

/** Wed 11 Nov 2026, noon in Melbourne: before the fixture's Sat 14 Nov. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");
const EVENT = eventId(1);
const STATUS = `/events/${EVENT}/waitlist/status`;
const WAITLIST = `/events/${EVENT}/waitlist`;
const MASKED = "f***@example.com";

/** What the waitlist routes answer: a value, or a function (throw to fail). */
interface WaitlistAnswers {
  status?: unknown;
  join?: unknown;
  leave?: unknown;
}

const answer = (value: unknown) => (typeof value === "function" ? (value as () => unknown)() : value);

function route(answers: WaitlistAnswers) {
  const soldOut = publicEvent(1, { soldOut: true, ticketTypes: [ticket({ id: "a", name: "Early", soldOut: true })] });
  return (path: string, options: RequestOptions = {}) => {
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path.startsWith("/events/slug/")) return soldOut;
    if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: true };
    if (path.endsWith("/view")) return undefined;
    if (path === STATUS) return answer(answers.status ?? { joined: false });
    if (path === WAITLIST && options.method === "POST") return answer(answers.join ?? { status: "joined", maskedEmail: MASKED, alreadyJoined: false });
    if (path === WAITLIST && options.method === "DELETE") return answer(answers.leave);
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  };
}

let setAuth: (state: AuthState) => void = () => undefined;
const resendSignUpCode = jest.fn(async () => undefined);

/** The sold-out event's page, as the app shows it, for an account that can change mid-test. */
async function openSoldOut(initial: AuthState, answers: WaitlistAnswers = {}) {
  mockParams = { slug: "event-1" };
  mockApi = fakeApi(route(answers));
  function Harness() {
    const [state, set] = useState<AuthState>(initial);
    useEffect(() => {
      setAuth = set;
    }, []);
    return (
      <AuthContext.Provider value={fakeAuth(state, { resendSignUpCode })}>
        <PaletteScope palette={dark}>
          <MemberProvider>
            <EventScreen />
          </MemberProvider>
        </PaletteScope>
      </AuthContext.Provider>
    );
  }
  await render(
    <SafeAreaProvider initialMetrics={metrics()}>
      <Harness />
    </SafeAreaProvider>,
  );
  return within(await screen.findByTestId("buy-panel"));
}

const calls = (path: string, method?: string) => mockApi.calls.filter((call) => call.path === path && call.options.method === method);
/** A frame on: focusOn moves focus, then says its words. */
const nextFrame = () => act(async () => jest.advanceTimersByTime(20));

describe("the event page's waitlist", () => {
  let listeners: ((state: AppStateStatus) => void)[];
  let said: jest.SpyInstance;
  let saidNow: jest.SpyInstance;
  let focused: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    viewBeacons.clear();
    checkoutSelections.clearAll();
    mockPush.mockClear();
    resendSignUpCode.mockClear();
    listeners = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
      if (type === "change") listeners.push(listener);
      return { remove: () => undefined };
    });
    said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
    saidNow = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    focused = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const saidQueued = (words: string) => said.mock.calls.some(([message]) => message === words);

  it("signed in, reads the status once the panel shows, and again on coming back to the app", async () => {
    const panel = await openSoldOut(SIGNED_IN, { status: { joined: true, maskedEmail: MASKED } });
    expect(await panel.findByText("You’re on the waitlist")).toBeTruthy();
    expect(panel.getByText(`We’ll email ${MASKED} if tickets come up.`)).toBeTruthy();
    expect(panel.queryByRole("button", { name: "Join waitlist" })).toBeNull();
    expect(calls(STATUS)).toHaveLength(1);
    expect(calls(STATUS)[0]?.options.auth).toBeUndefined();

    await act(async () => listeners.forEach((listener) => listener("active")));
    expect(calls(STATUS)).toHaveLength(2);
  });

  it("signed out, reads no status", async () => {
    const panel = await openSoldOut(SIGNED_OUT);
    expect(panel.getByText(WAITLIST_NOTE)).toBeTruthy();
    expect(calls(STATUS)).toHaveLength(0);
  });

  it("joins with the account's email, says it, and moves focus to the new title; Leave takes it back to Join", async () => {
    const panel = await openSoldOut(SIGNED_IN);
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(calls(WAITLIST, "POST")).toHaveLength(1);
    expect(calls(WAITLIST, "POST")[0]?.options.body).toEqual({});
    expect(await panel.findByText("You’re on the waitlist")).toBeTruthy();
    expect(panel.getByText(`We’ll email ${MASKED} if tickets come up.`)).toBeTruthy();
    // After a join the panel has no orange button: Leave is outlined.
    expect(panel.queryByRole("button", { name: "Join waitlist" })).toBeNull();
    await nextFrame();
    expect(focused).toHaveBeenCalledWith(expect.anything(), "focus");
    expect(saidQueued("You’re on the waitlist")).toBe(true);

    focused.mockClear();
    await fireEvent.press(panel.getByRole("button", { name: "Leave the waitlist" }));
    expect(calls(WAITLIST, "DELETE")).toHaveLength(1);
    expect(calls(WAITLIST, "DELETE")[0]?.options.noContent).toBe(true);
    expect(await panel.findByRole("button", { name: "Join waitlist" })).toBeTruthy();
    await nextFrame();
    expect(focused).toHaveBeenCalledWith(expect.anything(), "focus");
    expect(saidQueued(WAITLIST_LEFT)).toBe(true);
  });

  it("says when the account was already on the list", async () => {
    const panel = await openSoldOut(SIGNED_IN, { join: { status: "joined", maskedEmail: MASKED, alreadyJoined: true } });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByText("You’re already on the waitlist")).toBeTruthy();
  });

  it("shows and says a failed join: the fallback with no answer, the server's words with one", async () => {
    let failure = new ApiError(0, OFFLINE_MESSAGE);
    const panel = await openSoldOut(SIGNED_IN, {
      join: () => {
        throw failure;
      },
    });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByRole("alert")).toHaveTextContent(WAITLIST_JOIN_FAILED);
    expect(saidNow).toHaveBeenCalledWith(WAITLIST_JOIN_FAILED);
    // Still Join: it can be tried again.
    failure = new ApiError(503, "The waitlist is busy right now. Try again in a few minutes.");
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByText(failure.message)).toBeTruthy();
    expect(saidNow).toHaveBeenCalledWith(failure.message);
  });

  it("shows and says a failed leave", async () => {
    const panel = await openSoldOut(SIGNED_IN, {
      status: { joined: true, maskedEmail: MASKED },
      leave: () => {
        throw new ApiError(0, OFFLINE_MESSAGE);
      },
    });
    await fireEvent.press(await panel.findByRole("button", { name: "Leave the waitlist" }));
    expect(await panel.findByRole("alert")).toHaveTextContent(WAITLIST_LEAVE_FAILED);
    expect(saidNow).toHaveBeenCalledWith(WAITLIST_LEAVE_FAILED);
    expect(panel.getByText("You’re on the waitlist")).toBeTruthy();
  });

  it("a closed waitlist (409) says so in the server's words, with no button", async () => {
    const closed = "The waitlist for this event is closed.";
    const panel = await openSoldOut(SIGNED_IN, {
      join: () => {
        throw new ApiError(409, closed);
      },
    });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByText(closed)).toBeTruthy();
    expect(panel.queryByRole("button", { name: /waitlist/ })).toBeNull();
  });

  it("an account whose email isn't confirmed gets the confirm-email alert, which sends the code", async () => {
    const panel = await openSoldOut(SIGNED_IN, {
      join: () => {
        throw new ApiError(400, "Please fix the highlighted fields.", { email: "This field is required." });
      },
    });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    await act(async () => undefined);
    expect(Alert.alert).toHaveBeenCalledWith(CONFIRM_EMAIL_TO_JOIN_WAITLIST, CONFIRM_EMAIL_MESSAGE, expect.any(Array), expect.any(Object));
    expect(panel.queryByRole("alert")).toBeNull();
    const buttons = jest.mocked(Alert.alert).mock.lastCall?.[2] ?? [];
    expect(buttons.map((button) => button.text)).toEqual(["Cancel", "Send code"]);
    await act(async () => buttons[1]?.onPress?.());
    expect(resendSignUpCode).toHaveBeenCalledWith("fan@example.com");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/account/verify-email", params: { email: "fan@example.com", confirming: "1" } });
  });

  it("a confirmation link (202) says to check the inbox, at the account's address", async () => {
    const panel = await openSoldOut(SIGNED_IN, { join: { status: "confirmation_sent", expiresInHours: 24 } });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByText("Check your inbox")).toBeTruthy();
    expect(panel.getByText("We sent a link to fan@example.com. Press Confirm in the email within 24 hours.")).toBeTruthy();
  });

  it("signed out, opens the sign-in prompt, then joins once after the sign-in and says it", async () => {
    const panel = await openSoldOut(SIGNED_OUT);
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    expect(await screen.findByRole("header", { name: "Sign in to join the waitlist" })).toBeTruthy();
    expect(screen.getByText("We’ll email you if tickets come up for this event.")).toBeTruthy();
    expect(calls(WAITLIST, "POST")).toHaveLength(0);

    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
    await act(async () => setAuth(SIGNED_IN));
    expect(await panel.findByText("You’re on the waitlist")).toBeTruthy();
    expect(calls(WAITLIST, "POST")).toHaveLength(1);
    await nextFrame();
    expect(saidQueued("You’re on the waitlist")).toBe(true);

    // Once: coming back to the app, or the session refreshing, doesn't join again.
    await act(async () => listeners.forEach((listener) => listener("active")));
    await act(async () => setAuth({ ...SIGNED_IN }));
    expect(calls(WAITLIST, "POST")).toHaveLength(1);
  });

  it("closing the prompt drops the join: a later sign-in doesn't do it", async () => {
    const panel = await openSoldOut(SIGNED_OUT);
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    const close = (await screen.findAllByRole("button", { name: "Close" })).at(-1);
    if (!close) throw new Error("expected the prompt's Close");
    await fireEvent.press(close);
    await act(async () => setAuth(SIGNED_IN));
    await act(async () => undefined);
    expect(calls(STATUS)).toHaveLength(1);
    expect(calls(WAITLIST, "POST")).toHaveLength(0);
    expect(panel.getByRole("button", { name: "Join waitlist" })).toBeTruthy();
  });

  it("a status read that answers after a join never undoes it", async () => {
    let answerStatus: (value: unknown) => void = () => undefined;
    const panel = await openSoldOut(SIGNED_IN, { status: () => new Promise((resolve) => (answerStatus = resolve)) });
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByText("You’re on the waitlist")).toBeTruthy();
    await act(async () => answerStatus({ joined: false }));
    expect(panel.getByText("You’re on the waitlist")).toBeTruthy();
  });

  it("forgets the account's place on sign-out", async () => {
    const panel = await openSoldOut(SIGNED_IN, { status: { joined: true, maskedEmail: MASKED } });
    expect(await panel.findByText("You’re on the waitlist")).toBeTruthy();
    await act(async () => setAuth(SIGNED_OUT));
    expect(panel.getByRole("button", { name: "Join waitlist" })).toBeTruthy();
    expect(panel.queryByText(MASKED, { exact: false })).toBeNull();
  });
});
