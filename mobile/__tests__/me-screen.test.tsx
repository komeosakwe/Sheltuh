import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Alert, StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import MeScreen from "~/app/(fan)/(tabs)/me";
import { ApiError, OFFLINE_MESSAGE, type ApiClient } from "~/api/client";
import { AuthContext, type AuthContextValue, type AuthState } from "~/auth/AuthProvider";
import { MemberProvider } from "~/fan/member/MemberProvider";
import type { BeenToItem, MemberSocialCounts, MyTicketsPage } from "~/shared";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { clearTicketsStore } from "~/fan/tickets/tickets-store";
import { publicEvent } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useScrollToTop: jest.fn(),
  useFocusEffect: jest.fn(),
  useIsFocused: () => true,
}));

// The phone's Offline door store and recent searches (SQLite, the keychain and files aren't in Jest).
const mockDoor = { pendingCount: jest.fn(async (_account: string) => 0), wipe: jest.fn(async () => undefined) };
jest.mock("~/door/offline/device", () => ({ deviceDoorStore: () => mockDoor }));
const mockRecent = { clear: jest.fn(async () => undefined) };
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

// The phone's Tickets cache (the keychain and files aren't in Jest): 2 upcoming saved for "u".
const mockTicketsCache = { epoch: () => 0,
  readList: jest.fn(async (account: string | null) => (account === "u" ? { items: [], counts: { upcoming: 2, past: 0 }, savedAt: 0 } : null)),
  writeList: jest.fn(async () => undefined),
};
jest.mock("~/fan/tickets/device", () => ({ deviceTicketsCache: () => mockTicketsCache }));

// The phone's text size: large (at or past LARGE_TEXT_SCALE) when set.
// Me reads the account's host application (GET /organisers/me) for Host on Sheltüh's status.
let mockOrganiser: () => unknown = () => {
  throw new ApiError(404, "Not found.");
};
/** The account's member profile (GET /profiles/me): none, unless a test makes one. */
const noProfile = (): unknown => {
  throw new ApiError(404, "Not found.");
};
let mockProfile = noProfile;
const COUNTS: MemberSocialCounts = { beenToCount: 18, followerCount: 1248, followingCount: 180, followRequestCount: 0 };
let mockSocial = (): unknown => COUNTS;
let mockTickets: MyTicketsPage = { items: [], counts: { upcoming: 0, past: 0 } };
let mockBeenTo: BeenToItem[] = [];
const mockPaths: string[] = [];
const mockApi: ApiClient = {
  origin: "https://sheltuh.example",
  request: async <T,>(path: string) => {
    mockPaths.push(path);
    if (path === "/me/social") return mockSocial() as T;
    if (path === "/me/tickets") return mockTickets as T;
    if (path === "/me/been-to") return { items: mockBeenTo } as T;
    if (path === "/favourites/ids") return { eventIds: [] } as T;
    if (path === "/me/following/ids") return { organiserIds: [] } as T;
    if (path === "/organisers/me") return mockOrganiser() as T;
    if (path === "/profiles/me") return mockProfile() as T;
    throw new Error(`unexpected ${path}`);
  },
  assetUrl: (path) => (path ? `https://sheltuh.example${path}` : undefined),
};
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

const SIGNED_IN: AuthState = { status: "signed-in", userId: "u", email: "fan@example.com", isAdmin: false, emailConfirmed: true };

async function renderMe(auth: AuthContextValue = fakeAuth({ status: "signed-out" })) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <AuthContext.Provider value={auth}>
        <PaletteScope palette={dark}>
          <MemberProvider>
            <MeScreen />
          </MemberProvider>
        </PaletteScope>
      </AuthContext.Provider>
    </SafeAreaProvider>,
  );
  return auth;
}

/** ⋯, then Log out (App v8 F1b). */
async function logOut() {
  await fireEvent.press(screen.getByRole("button", { name: "Account menu" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Log out" }));
}

describe("Me", () => {
  it("signed in is the profile page (App v8 F1): numbers, Tickets by when they are, and no rows; signed out has no Tickets row", async () => {
    mockTickets = {
      items: [
        { kind: "order", section: "upcoming", orderId: "o1", status: "paid", totalCents: 2300, ticketCount: 1, heldCount: 1, pendingCount: 0, checkedInCount: 0, eventTitle: "Far off", eventListed: true, eventSlug: "far-off", eventStartsAt: "2030-11-14T09:00:00Z" },
      ],
      counts: { upcoming: 1, past: 0 },
    };
    await renderMe(fakeAuth(SIGNED_IN));
    expect(await screen.findByLabelText("18 been to")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Tickets" }).props.accessibilityState).toMatchObject({ selected: true });
    expect(await screen.findByRole("header", { name: "Later" })).toBeTruthy();
    expect(screen.queryByRole("header", { name: "This week" })).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: /^Far off/ }));
    expect(mockPush).toHaveBeenCalledWith("/tickets/view");
    expect(screen.queryByRole("link", { name: /^Door check-in/ })).toBeNull();
    await screen.unmount();
    clearTicketsStore();
    await renderMe();
    expect(screen.queryByRole("link", { name: /^Tickets/ })).toBeNull();
  });

  it("followers and following open their lists; people waiting for a yes are said", async () => {
    mockSocial = () => ({ ...COUNTS, followRequestCount: 2 });
    await renderMe(fakeAuth(SIGNED_IN));
    await fireEvent.press(await screen.findByRole("link", { name: "1248 followers" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/people/followers", params: { tab: "followers" } });
    expect(screen.getByText("1,248")).toBeTruthy();
    await fireEvent.press(screen.getByRole("link", { name: "180 following" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/people/followers", params: { tab: "following" } });
    await fireEvent.press(screen.getByRole("link", { name: "2 people want to follow you" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/people/followers", params: { tab: "followers" } });
  });

  it("Been to is read when it's opened, and lists the events scanned into; past tickets keep their own list", async () => {
    mockTickets = { items: [], counts: { upcoming: 0, past: 3 } };
    mockBeenTo = [{ event: publicEvent(3, { title: "Late Night Listening", startsAt: "2025-10-17T07:00:00.000Z", endsAt: "2025-10-17T10:00:00.000Z" }), checkedInAt: "2025-10-17T07:10:00Z" }];
    await renderMe(fakeAuth(SIGNED_IN));
    await screen.findByRole("tab", { name: "Been to" });
    expect(mockPaths).not.toContain("/me/been-to");
    await fireEvent.press(screen.getByRole("tab", { name: "Been to" }));
    await fireEvent.press(await screen.findByRole("link", { name: /^Late Night Listening, / }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/events/[slug]", params: { slug: "event-3" } });
    await fireEvent.press(await screen.findByRole("link", { name: "Past tickets" }));
    expect(mockPush).toHaveBeenLastCalledWith("/tickets");
  });

  it("on a server without follows and Been to yet (503), leaves the numbers out and says so under Been to", async () => {
    const unavailable = () => {
      throw new ApiError(503, "This isn't available yet. Try again later.", undefined, { code: "member_social_unavailable" });
    };
    mockSocial = unavailable;
    mockBeenTo = new Proxy([], { get: unavailable });
    await renderMe(fakeAuth(SIGNED_IN));
    await fireEvent.press(await screen.findByRole("tab", { name: "Been to" }));
    expect(await screen.findByRole("header", { name: "Couldn’t load Been to" })).toBeTruthy();
    expect(screen.queryByLabelText(/ followers$/)).toBeNull();
    // Tickets still work.
    await fireEvent.press(screen.getByRole("tab", { name: "Tickets" }));
    expect(await screen.findByRole("button", { name: "Explore events" })).toBeTruthy();
  });

  it("on a server without the Been to route (sheltuh.com.au today), lists the past events its own tickets were scanned into", async () => {
    const missing = () => {
      throw new ApiError(404, "This isn’t available in the app yet.", undefined, undefined, null, true);
    };
    mockSocial = missing;
    mockBeenTo = new Proxy([], { get: missing });
    const past = { kind: "order", section: "past", status: "paid", totalCents: 0, ticketCount: 1, heldCount: 1, pendingCount: 0, checkedInCount: 1, eventListed: true, eventStartsAt: "2025-10-17T07:00:00Z", eventEndsAt: "2025-10-17T10:00:00Z", suburb: "Brunswick" } as const;
    mockTickets = {
      items: [
        { ...past, orderId: "o1", eventTitle: "Late Night Listening", eventSlug: "late-night" },
        // The same night again (a second order), one never scanned, one refunded, one still to come: none of them listed.
        { ...past, orderId: "o2", eventTitle: "Late Night Listening", eventSlug: "late-night" },
        { ...past, orderId: "o3", eventTitle: "Stayed home", eventSlug: "stayed-home", checkedInCount: 0 },
        { ...past, orderId: "o4", eventTitle: "Money back", eventSlug: "money-back", status: "refunded" },
        { ...past, orderId: "o5", eventTitle: "Still to come", eventSlug: "to-come", eventStartsAt: "2099-10-17T07:00:00Z", eventEndsAt: "2099-10-17T10:00:00Z" },
        { ...past, orderId: "o6", eventTitle: "Taken down", eventSlug: "taken-down", eventListed: false },
      ],
      counts: { upcoming: 0, past: 6 },
    };
    await renderMe(fakeAuth(SIGNED_IN));
    await fireEvent.press(await screen.findByRole("tab", { name: "Been to" }));
    await fireEvent.press(await screen.findByRole("link", { name: "Late Night Listening, Fri 17 Oct · Brunswick" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/events/[slug]", params: { slug: "late-night" } });
    expect(screen.getAllByTestId("event-tile")).toHaveLength(1);
    expect(screen.queryByText("Couldn’t load Been to")).toBeNull();
    expect(screen.getByRole("link", { name: "Past tickets" })).toBeTruthy();
  });

  it("without the route and with nothing scanned, Been to is the calm empty page", async () => {
    mockBeenTo = new Proxy([], {
      get: () => {
        throw new ApiError(404, "This isn’t available in the app yet.", undefined, undefined, null, true);
      },
    });
    await renderMe(fakeAuth(SIGNED_IN));
    await fireEvent.press(await screen.findByRole("tab", { name: "Been to" }));
    expect(await screen.findByRole("header", { name: "Nothing here yet" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  beforeEach(() => {
    mockPush.mockClear();
    mockDoor.pendingCount.mockReset().mockResolvedValue(0);
    mockDoor.wipe.mockClear();
    mockRecent.clear.mockClear();
    mockLargeText = false;
    mockProfile = noProfile;
    mockSocial = () => COUNTS;
    mockTickets = { items: [], counts: { upcoming: 0, past: 0 } };
    mockBeenTo = [];
    mockPaths.length = 0;
  });
  afterEach(() => jest.restoreAllMocks());

  it("is titled Me; signed out, it offers the fan sign-in and sign-up, neither orange (Me has no primary action)", async () => {
    await renderMe();
    expect(screen.getByRole("header", { name: "Me" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Your account" })).toBeTruthy();
    expect(screen.getByText("Sign in to save events and follow hosts.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    const signIn = screen.getByRole("button", { name: "Sign in" });
    const signUp = screen.getByRole("button", { name: "Create an account" });
    // Solid (white in the dark) and outline: no orange on Me.
    expect(StyleSheet.flatten(signIn.props.style)).toMatchObject({ backgroundColor: dark.accent });
    expect(StyleSheet.flatten(signUp.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: dark.foreground });
    await fireEvent.press(signIn);
    // The fan side's own sign-in, never the door's /sign-in.
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
    await fireEvent.press(signUp);
    expect(mockPush).toHaveBeenCalledWith("/account/sign-up");
  });

  it("signed in with no profile, shows the account's email, offers to make one, and Log out asks first", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const auth = await renderMe(fakeAuth(SIGNED_IN));
    expect(screen.getByText("fan@example.com").props.selectable).toBe(true);
    // The email's first letter in place of a photo, for the eye only.
    expect(screen.getByText("F", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText("F")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("header", { name: "Your account" })).toBeNull();
    await fireEvent.press(await screen.findByRole("link", { name: "Make your profile" }));
    expect(mockPush).toHaveBeenLastCalledWith("/settings/profile");

    await logOut();
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Sign out of Sheltüh?", expect.any(String), expect.any(Array)));
    // Nothing unsynced for this account at the door.
    expect(mockDoor.pendingCount).toHaveBeenCalledWith("u");
    expect(auth.signOut).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((button) => button.text === "Sign out")?.onPress?.());
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("warns with the number when door let-ins haven't synced, and signs out wiping the door's store and recent searches", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockDoor.pendingCount.mockResolvedValue(2);
    const auth = await renderMe(fakeAuth(SIGNED_IN));
    await logOut();
    await waitFor(() => expect(alert).toHaveBeenCalledWith("2 offline let-ins haven’t synced", expect.any(String), expect.any(Array)));
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((button) => button.text === "Sign out and delete")?.onPress?.());
    expect(auth.signOut).toHaveBeenCalledWith({ alsoWipe: expect.any(Function) });
    // The wipe runs inside sign-out's own cleanup, once the session is really gone.
    expect(mockDoor.wipe).not.toHaveBeenCalled();
    const options = jest.mocked(auth.signOut).mock.calls[0]?.[0];
    await options?.alsoWipe?.();
    expect(mockDoor.wipe).toHaveBeenCalledTimes(1);
    expect(mockRecent.clear).toHaveBeenCalledTimes(1);
  });

  it("warns as if let-ins might be lost when the door's store can't be read", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockDoor.pendingCount.mockRejectedValue(new Error("locked"));
    await renderMe(fakeAuth(SIGNED_IN));
    await logOut();
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Offline let-ins may not have synced", expect.any(String), expect.any(Array)));
  });

  it("offline (a stored session it can't refresh): says so, Try again retries it, and Sign out is still there", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined).mockClear();
    const auth = await renderMe(fakeAuth({ status: "offline" }, { signOut: jest.fn(() => new Promise<void>(() => undefined)) }));
    expect(screen.getByRole("header", { name: "Couldn’t check your sign-in" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    // Said as soon as it shows.
    expect(announce).toHaveBeenCalledWith(`Couldn’t check your sign-in. ${OFFLINE_MESSAGE}`);
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    // A pair: solid Try again, outline Sign out.
    expect(StyleSheet.flatten(screen.getByRole("button", { name: "Try again" }).props.style)).toMatchObject({ backgroundColor: dark.accent, flexGrow: 1 });
    expect(StyleSheet.flatten(screen.getByRole("button", { name: "Sign out" }).props.style)).toMatchObject({
      backgroundColor: "transparent",
      borderColor: dark.foreground,
      flexGrow: 1,
    });
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(auth.retrySession).toHaveBeenCalledTimes(1);
    // The account isn't known offline, so its door let-ins can't be counted: it warns as if some might be lost.
    await fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Offline let-ins may not have synced", expect.any(String), expect.any(Array)));
    expect(mockDoor.pendingCount).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((button) => button.text === "Sign out and delete")?.onPress?.());
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Signing out…" }).props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  });

  it("at large text, stacks the account's pair full width", async () => {
    mockLargeText = true;
    await renderMe();
    for (const name of ["Sign in", "Create an account"]) {
      expect(StyleSheet.flatten(screen.getByRole("button", { name }).props.style)).toMatchObject({ flexGrow: 1, flexBasis: "100%" });
    }
  });

  it("keeps a row's divider on the column, not under its pressed fill's overhang", async () => {
    await renderMe();
    const row = screen.getByRole("link", { name: "Door check-in" });
    expect(row).not.toHaveStyle({ borderBottomWidth: 1 });
    expect(row.parent).toHaveStyle({ borderBottomWidth: 1 });
  });

  it("while the session loads, shows a busy placeholder and no account buttons", async () => {
    await renderMe(fakeAuth({ status: "loading" }));
    expect(screen.getByLabelText("Loading your account").props.accessibilityState).toMatchObject({ busy: true });
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("asks once however often Log out is tapped, also while signing out, then focuses Your account and says Signed out", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined).mockClear();
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
    let count: (value: number) => void = () => undefined;
    mockDoor.pendingCount.mockImplementation(() => new Promise<number>((resolve) => (count = resolve)));
    let finish: () => void = () => undefined;
    let setState: (state: AuthState) => void = () => undefined;
    const signOut = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            setState({ status: "signed-out" });
            resolve();
          };
        }),
    );
    function Harness() {
      const [state, set] = useState<AuthState>(SIGNED_IN);
      useEffect(() => {
        setState = set;
      }, []);
      return (
        <AuthContext.Provider value={fakeAuth(state, { signOut })}>
          <PaletteScope palette={dark}>
            <MemberProvider>
              <MeScreen />
            </MemberProvider>
          </PaletteScope>
        </AuthContext.Provider>
      );
    }
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
        <Harness />
      </SafeAreaProvider>,
    );

    // Tapped twice while the door's let-ins are counted: one question.
    await logOut();
    await logOut();
    await act(async () => count(0));
    expect(alert).toHaveBeenCalledTimes(1);
    // While it's up, another tap asks nothing more.
    await logOut();
    expect(alert).toHaveBeenCalledTimes(1);

    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((button) => button.text === "Sign out")?.onPress?.());
    // Still signing out: another tap asks and does nothing.
    await logOut();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);

    // The menus and the question moved focus before this.
    focus.mockClear();
    await act(async () => finish());
    expect(await screen.findByRole("header", { name: "Your account" })).toBeTruthy();
    await waitFor(() => expect(announce).toHaveBeenCalledWith("Signed out", { queue: true }));
    expect(announce.mock.calls.filter(([message]) => message === "Signed out")).toHaveLength(1);
    // Focus went to the heading first (its words, not the element: only its identity matters to the mock).
    const focused = focus.mock.calls.map(([target, kind]: [unknown, string]) =>
      kind === "focus" && target && typeof target === "object" && "props" in target ? (target.props as { children?: unknown }).children : undefined,
    );
    expect(focused).toEqual(["Your account"]);
    expect(focus.mock.invocationCallOrder[0]).toBeLessThan(announce.mock.invocationCallOrder[0] ?? 0);
  });

  it("a cancelled question lets Log out ask again", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderMe(fakeAuth(SIGNED_IN));
    await logOut();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    const buttons = alert.mock.calls[0]?.[2] ?? [];
    await act(async () => buttons.find((button) => button.text === "Cancel")?.onPress?.());
    await logOut();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
  });

  it("opens the door from Door check-in (its own sign-in decides the rest)", async () => {
    await renderMe();
    await fireEvent.press(screen.getByRole("link", { name: "Door check-in" }));
    expect(mockPush).toHaveBeenCalledWith("/door");
  });

  it("signed in, has a ⋯ menu to Edit profile, hosting, Account, Privacy, Help and Log out, and no deletion on the page itself", async () => {
    await renderMe(fakeAuth(SIGNED_IN));
    expect(screen.queryByRole("link", { name: /Delete account/ })).toBeNull();
    for (const [name, path] of [
      ["Edit profile", "/settings/profile"],
      ["Account", "/settings/account"],
      ["Privacy", "/settings/privacy"],
      ["Help", "/settings/help"],
    ] as const) {
      await fireEvent.press(screen.getByRole("button", { name: "Account menu" }));
      await fireEvent.press(await screen.findByRole("link", { name }));
      expect(mockPush).toHaveBeenLastCalledWith(path);
      // The menu is gone as its page opens.
      await waitFor(() => expect(screen.queryByRole("link", { name })).toBeNull());
    }
  });

  it("signed out, has no menu", async () => {
    await renderMe();
    expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
  });

  it("shows the profile's name, initials and bio, and no email, once there is one", async () => {
    mockProfile = () => ({ displayName: "Alex Chen", bio: "Always up for a zine fair.", hasAvatar: false });
    await renderMe(fakeAuth(SIGNED_IN));
    expect(await screen.findByText("AC", { includeHiddenElements: true })).toBeTruthy();
    expect(await screen.findByRole("header", { name: "Alex Chen" })).toBeTruthy();
    expect(screen.getByText("Always up for a zine fair.")).toBeTruthy();
    expect(screen.queryByText("fan@example.com")).toBeNull();
  });

  it("shows their cover, Spotify and other links, and interests, once they've added them", async () => {
    mockProfile = () => ({
      displayName: "Alex Chen",
      hasAvatar: false,
      hasCover: true,
      coverUrl: "/api/profiles/p/cover?v=1",
      coverSmallUrl: "/api/profiles/p/cover?v=1&size=small",
      interests: ["live-music", "pop-ups"],
      spotifyUrl: "https://open.spotify.com/user/alexchen",
      links: [{ url: "https://alex.example.com/", label: "alex.example.com" }],
    });
    await renderMe(fakeAuth(SIGNED_IN));
    expect(await screen.findByLabelText("Interests: Live music, Pop-ups")).toBeTruthy();
    for (const name of ["Spotify", "alex.example.com"]) expect(screen.getByRole("link", { name })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Instagram/ })).toBeNull();
    expect(await screen.findByTestId("member-cover", { includeHiddenElements: true })).toBeTruthy();
  });

  it("opens About and legal", async () => {
    await renderMe();
    await fireEvent.press(screen.getByRole("link", { name: "About and legal" }));
    expect(mockPush).toHaveBeenCalledWith("/acknowledgements");
  });
});

describe("Me's Host on Sheltüh row (App v8 HO5, PE0)", () => {
  afterEach(() => {
    mockOrganiser = () => {
      throw new ApiError(404, "Not found.");
    };
  });

  it("says where the account's application stands, once read", async () => {
    mockOrganiser = () => ({ organiserId: "o1", displayName: "Here & Now", status: "pending" });
    await renderMe(fakeAuth(SIGNED_IN));
    await fireEvent.press(screen.getByRole("button", { name: "Account menu" }));
    expect(await screen.findByRole("link", { name: "Host on Sheltüh, Under review" })).toBeTruthy();
    expect(screen.getByText("Under review")).toBeTruthy();
  });

  it("with no application, or signed out, the row has no status", async () => {
    await renderMe(fakeAuth(SIGNED_IN));
    await fireEvent.press(screen.getByRole("button", { name: "Account menu" }));
    expect(await screen.findByRole("link", { name: "Host on Sheltüh" })).toBeTruthy();
    await screen.unmount();
    await renderMe();
    expect(screen.getByRole("link", { name: "Host on Sheltüh" })).toBeTruthy();
  });
});
