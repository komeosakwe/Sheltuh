import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, AppState, type AppStateStatus } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import EventScreen from "~/app/(fan)/events/[slug]";
import { AuthContext, type AuthState } from "~/auth/AuthProvider";
import { DETAILS_TOGGLE_LABEL } from "~/fan/BuyBar";
import { checkoutSelections } from "~/fan/checkout/checkout-store";
import { WAITLIST_JOIN_FAILED, WAITLIST_LEAVE_FAILED, WAITLIST_LEFT, WAITLIST_NOTE } from "~/fan/checkout/WaitlistAction";
import { eventCache } from "~/fan/event-cache";
import { CONFIRM_EMAIL_MESSAGE, CONFIRM_EMAIL_TO_WAITLIST } from "~/fan/member/member-words";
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
  // The event page reads itself again on a return to it (from the checkout).
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(() => effect(), [effect]);
  },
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

/** Sold-out event n (event-1, event-2). */
const soldOut = (n: number) => publicEvent(n, { soldOut: true, ticketTypes: [ticket({ id: `a${n}`, name: "Early", soldOut: true })] });

function route(answers: WaitlistAnswers) {
  return (path: string, options: RequestOptions = {}) => {
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path.startsWith("/events/slug/event-")) return soldOut(Number(path.slice("/events/slug/event-".length)));
    if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: true };
    if (path.endsWith("/view")) return undefined;
    if (path.endsWith("/waitlist/status")) return answer(answers.status ?? { joined: false });
    if (path.endsWith("/waitlist") && options.method === "POST") return answer(answers.join ?? { status: "joined", maskedEmail: MASKED, alreadyJoined: false });
    if (path.endsWith("/waitlist") && options.method === "DELETE") return answer(answers.leave);
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let setAuth: (state: AuthState) => void = () => undefined;
/** Shows event n on the same mounted page (new params, then a render). */
async function moveTo(n: number, auth: AuthState) {
  mockParams = { slug: `event-${n}` };
  await act(async () => setAuth({ ...auth }));
}
const resendSignUpCode = jest.fn(async () => undefined);
const recheckSession = jest.fn(async () => "signed-in" as const);
/** Signed in, but the session says the email isn't confirmed yet. */
const UNCONFIRMED: AuthState = { status: "signed-in", userId: "fan-1", email: "fan@example.com", isAdmin: false, emailConfirmed: false };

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
      <AuthContext.Provider value={fakeAuth(state, { resendSignUpCode, recheckSession })}>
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
  // App v8: the action bar's button (Join waitlist, for a sold-out event) opens the Tickets sheet with the panel.
  await fireEvent.press(await screen.findByRole("button", { name: "Join waitlist" }));
  return within(await screen.findByTestId("buy-panel"));
}

/** The Tickets sheet's panel, opened from the action bar if it isn't open (another event's page starts with it closed). */
async function tickets() {
  if (!screen.queryByTestId("buy-panel")) await fireEvent.press(screen.getAllByRole("button", { name: "Join waitlist" })[0]!);
  return within(screen.getByTestId("buy-panel"));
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
    recheckSession.mockClear();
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
  /** What screen-reader focus was last sent to: a button's label, or a text's words. */
  const focusedOn = () => {
    const props = (focused.mock.lastCall?.[0] as { props?: { accessibilityLabel?: unknown; children?: unknown } } | undefined)?.props;
    const words = props?.accessibilityLabel ?? props?.children;
    return typeof words === "string" ? words : undefined;
  };
  const line = `We’ll email ${MASKED} if tickets come up.`;

  it("signed in, reads the status once the panel shows (on the list from before: already), and again on coming back", async () => {
    const panel = await openSoldOut(SIGNED_IN, { status: { joined: true, maskedEmail: MASKED } });
    expect(await panel.findByText("You’re already on the waitlist")).toBeTruthy();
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
    // Focus says the title; then only what it doesn't (the line), once. The title isn't a live region as well.
    expect(focusedOn()).toBe("You’re on the waitlist");
    expect(said.mock.calls.filter(([message]) => message === line)).toHaveLength(1);
    expect(saidQueued("You’re on the waitlist")).toBe(false);
    expect(saidNow).not.toHaveBeenCalledWith("You’re on the waitlist");
    expect(panel.getByText("You’re on the waitlist")).not.toHaveProp("accessibilityLiveRegion");

    focused.mockClear();
    await fireEvent.press(panel.getByRole("button", { name: "Leave the waitlist" }));
    expect(calls(WAITLIST, "DELETE")).toHaveLength(1);
    expect(calls(WAITLIST, "DELETE")[0]?.options.noContent).toBe(true);
    expect(await panel.findByRole("button", { name: "Join waitlist" })).toBeTruthy();
    await nextFrame();
    expect(focusedOn()).toBe("Join waitlist");
    expect(saidQueued(WAITLIST_LEFT)).toBe(true);
  });

  it("in the Tickets sheet the panel is always expanded: no chevron to collapse it", async () => {
    const panel = await openSoldOut(SIGNED_IN);
    expect(panel.queryByRole("button", { name: DETAILS_TOGGLE_LABEL })).toBeNull();
    expect(screen.getByRole("header", { name: "Tickets" })).toBeTruthy();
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
    expect(panel.getByText("You’re already on the waitlist")).toBeTruthy();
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
    // The button went: focus goes to the message, which says it all.
    await nextFrame();
    expect(focusedOn()).toBe(closed);
    expect(saidQueued(closed)).toBe(false);
  });

  it("an account whose email the session says isn't confirmed gets the confirm-email alert, and no call", async () => {
    const panel = await openSoldOut(UNCONFIRMED);
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(Alert.alert).toHaveBeenCalledWith(CONFIRM_EMAIL_TO_WAITLIST, CONFIRM_EMAIL_MESSAGE, expect.any(Array), expect.any(Object));
    expect(calls(WAITLIST, "POST")).toHaveLength(0);
    expect(panel.queryByRole("alert")).toBeNull();
    expect(panel.getByRole("button", { name: "Join waitlist" })).toBeTruthy();
    const buttons = jest.mocked(Alert.alert).mock.lastCall?.[2] ?? [];
    expect(buttons.map((button) => button.text)).toEqual(["Cancel", "Send code"]);
    await act(async () => buttons[1]?.onPress?.());
    expect(resendSignUpCode).toHaveBeenCalledWith("fan@example.com");
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/account/verify-email", params: { email: "fan@example.com", confirming: "1" } });
  });

  it("signed out, a join resumed after signing in to an unconfirmed account is the alert, not a call", async () => {
    const panel = await openSoldOut(SIGNED_OUT);
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
    await act(async () => setAuth(UNCONFIRMED));
    await act(async () => undefined);
    expect(Alert.alert).toHaveBeenCalledWith(CONFIRM_EMAIL_TO_WAITLIST, CONFIRM_EMAIL_MESSAGE, expect.any(Array), expect.any(Object));
    expect(calls(WAITLIST, "POST")).toHaveLength(0);
  });

  it("a 400 for the email when the session says it's confirmed re-checks the session and says the join failed", async () => {
    const panel = await openSoldOut(SIGNED_IN, {
      join: () => {
        throw new ApiError(400, "Please fix the highlighted fields.", { email: "This field is required." });
      },
    });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByRole("alert")).toHaveTextContent(WAITLIST_JOIN_FAILED);
    expect(saidNow).toHaveBeenCalledWith(WAITLIST_JOIN_FAILED);
    expect(recheckSession).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("a confirmation link (202) says to check the inbox, at the account's address", async () => {
    const panel = await openSoldOut(SIGNED_IN, { join: { status: "confirmation_sent", expiresInHours: 24 } });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(await panel.findByText("Check your inbox")).toBeTruthy();
    const sent = "We sent a link to fan@example.com. Press Confirm in the email within 24 hours.";
    expect(panel.getByText(sent)).toBeTruthy();
    await nextFrame();
    expect(focusedOn()).toBe("Check your inbox");
    expect(saidQueued(sent)).toBe(true);
    expect(saidQueued("Check your inbox")).toBe(false);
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
    expect(focusedOn()).toBe("You’re on the waitlist");
    expect(saidQueued(line)).toBe(true);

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
    expect(await panel.findByText("You’re already on the waitlist")).toBeTruthy();
    await act(async () => setAuth(SIGNED_OUT));
    expect(panel.getByRole("button", { name: "Join waitlist" })).toBeTruthy();
    expect(panel.queryByText(MASKED, { exact: false })).toBeNull();
  });

  it("reads no status while a join is out, so the join's answer stands", async () => {
    const held = deferred<unknown>();
    const panel = await openSoldOut(SIGNED_IN, { join: () => held.promise });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    expect(panel.getByRole("button", { name: "Joining…" })).toBeTruthy();
    await act(async () => listeners.forEach((listener) => listener("active")));
    expect(calls(STATUS)).toHaveLength(1);
    await act(async () => held.resolve({ status: "joined", maskedEmail: MASKED, alreadyJoined: false }));
    expect(panel.getByText("You’re on the waitlist")).toBeTruthy();
  });

  it("another event's Join works while one event's join is still out", async () => {
    const held = deferred<unknown>();
    let first = true;
    const panel = await openSoldOut(SIGNED_IN, {
      join: () => {
        if (!first) return { status: "joined", maskedEmail: MASKED, alreadyJoined: false };
        first = false;
        return held.promise;
      },
    });
    await fireEvent.press(await panel.findByRole("button", { name: "Join waitlist" }));
    await moveTo(2, SIGNED_IN);
    expect(await screen.findByRole("header", { name: "Event 2" })).toBeTruthy();
    const second = await tickets();
    await fireEvent.press(second.getByRole("button", { name: "Join waitlist" }));
    expect(calls(`/events/${eventId(2)}/waitlist`, "POST")).toHaveLength(1);
    expect(await second.findByText("You’re on the waitlist")).toBeTruthy();
    // The first event's answer, landing late, isn't shown on this one.
    await act(async () => held.resolve({ status: "joined", maskedEmail: "x***@example.com", alreadyJoined: true }));
    expect(second.queryByText("You’re already on the waitlist")).toBeNull();
  });

  it("a join asked for signed out isn't done for it once the page has moved to another event", async () => {
    const panel = await openSoldOut(SIGNED_OUT);
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
    await moveTo(2, SIGNED_OUT);
    expect(await screen.findByRole("header", { name: "Event 2" })).toBeTruthy();
    await act(async () => setAuth(SIGNED_IN));
    await act(async () => undefined);
    expect(mockApi.calls.filter((call) => call.path.endsWith("/waitlist"))).toHaveLength(0);
    expect((await tickets()).getByRole("button", { name: "Join waitlist" })).toBeTruthy();
  });

  it("while the account is still loading, Join shows busy and goes on once it's known", async () => {
    const panel = await openSoldOut({ status: "loading" });
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    expect(panel.getByRole("button", { name: "Joining…" })).toHaveProp("accessibilityState", expect.objectContaining({ busy: true }));
    expect(calls(WAITLIST, "POST")).toHaveLength(0);
    await act(async () => setAuth(SIGNED_IN));
    expect(await panel.findByText("You’re on the waitlist")).toBeTruthy();
    expect(calls(WAITLIST, "POST")).toHaveLength(1);
  });

  it("while the account is still loading, a press that turns out signed out opens the prompt", async () => {
    const panel = await openSoldOut({ status: "loading" });
    await fireEvent.press(panel.getByRole("button", { name: "Join waitlist" }));
    await act(async () => setAuth(SIGNED_OUT));
    expect(await screen.findByRole("header", { name: "Sign in to join the waitlist" })).toBeTruthy();
    expect(calls(WAITLIST, "POST")).toHaveLength(0);
  });
});
