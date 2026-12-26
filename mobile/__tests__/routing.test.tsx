import { router, Stack } from "expo-router";
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { AccessibilityInfo, Alert, Linking, Platform, StyleSheet, type AlertButton } from "react-native";
import { figma } from "~/theme/tokens";
import { TAB_SPRING, tintAt } from "~/ui/TabBar";
import { ApiError, type ApiClient } from "~/api/client";
import { UPDATE_BODY, UPDATE_TITLE } from "~/app-update/UpdateScreen";
import { updateRequired } from "~/app-update/update-required";
import type { AuthState } from "~/auth/AuthProvider";
import * as RootLayout from "~/app/_layout";
import * as Acknowledgements from "~/app/acknowledgements";
import * as FanLayout from "~/app/(fan)/_layout";
import * as TabsLayout from "~/app/(fan)/(tabs)/_layout";
import * as Scene from "~/app/(fan)/(tabs)/index";
import * as Me from "~/app/(fan)/(tabs)/me";
import * as Post from "~/app/(fan)/(tabs)/post";
import * as Saved from "~/app/(fan)/(tabs)/saved";
import * as Search from "~/app/(fan)/(tabs)/search";
import * as FanResetPassword from "~/app/(fan)/account/reset-password";
import * as FanSignIn from "~/app/(fan)/account/sign-in";
import * as FanSignUp from "~/app/(fan)/account/sign-up";
import * as FanVerifyEmail from "~/app/(fan)/account/verify-email";
import * as Welcome from "~/app/(fan)/welcome";
import * as DeleteAccount from "~/app/(fan)/delete-account";
import * as SettingsAccount from "~/app/(fan)/settings/account";
import * as SettingsBlocked from "~/app/(fan)/settings/blocked";
import * as SettingsHelp from "~/app/(fan)/settings/help";
import * as SettingsPrivacy from "~/app/(fan)/settings/privacy";
import * as SettingsProfile from "~/app/(fan)/settings/profile";
import * as Followers from "~/app/(fan)/people/followers";
import * as SettingsPassword from "~/app/(fan)/settings/password";
import * as Person from "~/app/(fan)/people/[profileId]";
import * as Report from "~/app/(fan)/people/report";
import * as EventPage from "~/app/(fan)/events/[slug]";
import * as Checkout from "~/app/(fan)/checkout";
import * as Seats from "~/app/(fan)/seats/[slug]";
import * as HostPage from "~/app/(fan)/organisers/[organiserId]";
import * as HostLayout from "~/app/(host)/_layout";
import * as DoorPicker from "~/app/(host)/door/index";
import * as ResetPassword from "~/app/(host)/reset-password";
import * as SignIn from "~/app/(host)/sign-in";
import { checkoutDraft } from "~/fan/checkout/checkout-draft";
import { eventCache } from "~/fan/event-cache";
import { adaptPublicEvent } from "~/shared";
import { redirectSystemPath } from "~/app/+native-intent";
import { fakeApi, HOST_ID, publicEvent } from "./fan-fixtures";
import { Profiler, type ComponentType } from "react";
import { Image } from "expo-image";
import { forgetPrefetched } from "~/ui/image-cache";

// The modules the tab bar calls (Reanimated's Jest mock, expo-haptics' stand-in), to spy on.
const Reanimated = jest.requireMock<typeof import("react-native-reanimated")>("react-native-reanimated");
const Haptics = jest.requireActual<typeof import("expo-haptics")>("expo-haptics");

// The fonts are there at once; the crypto polyfill needs no native module.
jest.mock("~/fan/map/locate", () => ({
  ...jest.requireActual<typeof import("~/fan/map/locate")>("~/fan/map/locate"),
  locateMe: async () => ({ status: "found", region: { latitude: -37.767, longitude: 144.961, latitudeDelta: 0.05, longitudeDelta: 0.05 } }),
}));
jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("expo-crypto", () => ({ getRandomValues: <T,>(array: T) => array, randomUUID: () => "00000000-0000-4000-8000-000000000000" }));

let mockApi: ApiClient;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The real provider talks to Supabase: this one keeps the auth state in React state, which a test changes (as a
// sign-in, a sign-out or a session ending would).
let mockInitialAuth: AuthState = { status: "signed-out" };
let mockSetAuth: (state: AuthState) => void = () => undefined;
jest.mock("~/auth/AuthProvider", () => {
  const actual = jest.requireActual<typeof import("~/auth/AuthProvider")>("~/auth/AuthProvider");
  const React = jest.requireActual<typeof import("react")>("react");
  const { fakeAuth } = jest.requireActual<typeof import("./fake-auth")>("./fake-auth");
  function AuthProvider({ children }: { children: React.ReactNode }) {
    const [state, setState] = React.useState<AuthState>(mockInitialAuth);
    React.useEffect(() => {
      mockSetAuth = setState;
    }, []);
    const value = React.useMemo(
      () =>
        fakeAuth(state, {
          signIn: async () => setState({ status: "signed-in", userId: "u", email: "door@example.com", isAdmin: false, emailConfirmed: true }),
          signOut: async () => setState({ status: "signed-out" }),
          // A confirmed sign-up code signs the new account in.
          confirmSignUp: async () => setState({ status: "signed-in", userId: "new", email: "new@example.com", isAdmin: false, emailConfirmed: true }),
        }),
      [state],
    );
    return React.createElement(actual.AuthContext.Provider, { value }, children);
  }
  return { ...actual, AuthProvider };
});

/** The door's layout without its Offline door store (SQLite and the keychain aren't in Jest). */
function DoorLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}

const APP = {
  _layout: RootLayout,
  acknowledgements: Acknowledgements,
  "(fan)/_layout": FanLayout,
  "(fan)/(tabs)/_layout": TabsLayout,
  "(fan)/(tabs)/index": Scene,
  "(fan)/(tabs)/search": Search,
  "(fan)/(tabs)/post": Post,
  "(fan)/(tabs)/saved": Saved,
  "(fan)/(tabs)/me": Me,
  "(fan)/events/[slug]": EventPage,
  "(fan)/checkout": Checkout,
  "(fan)/seats/[slug]": Seats,
  "(fan)/organisers/[organiserId]": HostPage,
  "(fan)/welcome": Welcome,
  "(fan)/account/sign-in": FanSignIn,
  "(fan)/account/sign-up": FanSignUp,
  "(fan)/account/verify-email": FanVerifyEmail,
  "(fan)/account/reset-password": FanResetPassword,
  "(fan)/delete-account": DeleteAccount,
  "(fan)/settings/account": SettingsAccount,
  "(fan)/settings/blocked": SettingsBlocked,
  "(fan)/settings/help": SettingsHelp,
  "(fan)/settings/privacy": SettingsPrivacy,
  "(fan)/settings/profile": SettingsProfile,
  "(fan)/people/followers": Followers,
  "(fan)/settings/password": SettingsPassword,
  "(fan)/people/[profileId]": Person,
  "(fan)/people/report": Report,
  "(host)/_layout": HostLayout,
  "(host)/sign-in": SignIn,
  "(host)/reset-password": ResetPassword,
  "(host)/door/_layout": DoorLayout,
  "(host)/door/index": DoorPicker,
};

/** From Me: ⋯, Account, Delete account. */
async function openDeletion() {
  await fireEvent.press(await screen.findByRole("button", { name: "Account menu" }));
  await fireEvent.press(await screen.findByRole("link", { name: "Account" }));
  await fireEvent.press(await screen.findByRole("link", { name: "Delete account" }));
}

function api() {
  return fakeApi((path) => {
    if (path.startsWith("/events?")) return { items: [publicEvent(1, { title: "Here & Now" })] };
    if (path.startsWith("/organisers/me/events/summary")) return { items: [], counts: {} };
    if (path === "/events/slug/event-1") return publicEvent(1, { title: "Here & Now" });
    if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: true };
    if (path.endsWith("/view")) return undefined;
    if (/^\/events\/[^/]+\/favourite$/.test(path)) return { favourited: true };
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me" || path === "/profiles/me") throw new ApiError(404, "Not found.");
    if (path === "/blocks") return { items: [] };
    if (path === "/me/account-deletion") return { mode: "delete", recentSignIn: true, withdrawsBuyerDetails: true, upcoming: { bought: 0, received: 0 } };
    if (path.startsWith("/favourites")) return { items: [] };
    if (path === `/organisers/${HOST_ID}/profile`) {
      return { organiserId: HOST_ID, displayName: "Here & Now Collective", description: "", categories: [], socialLinks: {}, memberSince: "2026-03", upcomingEvents: [publicEvent(1, { title: "Here & Now" })], recentEvents: [] };
    }
    throw new Error(`unexpected ${path}`);
  });
}

async function openApp(auth: AuthState, initialUrl = "/") {
  mockInitialAuth = auth;
  mockApi = api();
  return renderRouter(APP, { initialUrl });
}

/** Signed in, the door is at the foot of Host on Sheltüh; Me without a usable session has it as a row. */
async function openDoorFromMe(signedIn = true) {
  await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
  if (signedIn) {
    await fireEvent.press(await screen.findByRole("button", { name: "Account menu" }));
    await fireEvent.press(await screen.findByRole("link", { name: "Host on Sheltüh" }));
  }
  await fireEvent.press(await screen.findByRole("link", { name: "Door check-in" }));
}

const SIGNED_IN: AuthState = { status: "signed-in", userId: "u", email: "door@example.com", isAdmin: false, emailConfirmed: true };

describe("a version the server no longer answers", () => {
  afterEach(async () => {
    await act(async () => updateRequired.clear());
    jest.restoreAllMocks();
  });

  it.each([
    ["ios", "https://apps.apple.com/au/app/sheltuh/id1", "Open the App Store", "https://apps.apple.com/au/app/sheltuh/id1"],
    ["android", undefined, "Open Google Play", "https://play.google.com/store/apps/details?id=au.com.sheltuh.app"],
    ["ios", "https://evil.example/app", "Open the App Store", "itms-apps://itunes.apple.com/search?media=software&term=sheltuh"],
  ] as const)("%s, told %j: the whole app is the update screen, and its button opens the store", async (os, storeUrl, label, opened) => {
    jest.replaceProperty(Platform, "OS", os);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await openApp(SIGNED_IN);
    expect(await screen.findByRole("tab", { name: "Me" })).toBeTruthy();
    // Any other error leaves the app alone, a 426 without the code included.
    await act(async () => {
      updateRequired.note(503, { code: "app_update_required" });
      updateRequired.note(426, undefined);
    });
    expect(screen.queryByText(UPDATE_TITLE)).toBeNull();
    await act(async () => updateRequired.note(426, { error: "Update.", code: "app_update_required", storeUrl }));
    expect(screen.getByRole("header", { name: UPDATE_TITLE })).toBeTruthy();
    expect(screen.getByText(UPDATE_BODY)).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: label }));
    expect(open).toHaveBeenCalledWith(opened);
  });

  it("the store won't open: says to search for it", async () => {
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no store"));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await openApp(SIGNED_IN);
    await act(async () => updateRequired.note(426, { code: "app_update_required" }));
    await fireEvent.press(screen.getByRole("button", { name: "Open the App Store" }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn’t open the store", "Open the App Store and search for Sheltüh."));
  });
});

describe("the app's routes", () => {
  beforeEach(() => eventCache.clear());

  it("opens on A1 Welcome signed out: no map, feed or tabs, only Log in and Sign up", async () => {
    const app = await openApp({ status: "signed-out" });
    expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();
    expect(screen.getByTestId("welcome-actions")).toBeTruthy();
    expect(app.getPathname()).toBe("/welcome");
    expect(screen.queryByRole("header", { name: "For you" })).toBeNull();
    expect(screen.queryByTestId("tab-list")).toBeNull();
    expect((mockApi as ReturnType<typeof fakeApi>).calls.filter((call) => call.path.startsWith("/events?"))).toEqual([]);
  });

  it("has About and legal, and from there account deletion, while signed out (Welcome itself has no link to it, App v8 A1)", async () => {
    const app = await openApp({ status: "signed-out" }, "/acknowledgements");
    expect(await screen.findByRole("link", { name: "Privacy policy" })).toBeTruthy();
    expect(app.getPathname()).toBe("/acknowledgements");
    await fireEvent.press(screen.getByRole("link", { name: "Delete your account" }));
    expect(app.getPathname()).toBe("/delete-account");
    expect(await screen.findByRole("header", { name: "Delete account" })).toBeTruthy();
  });

  it("opens on Scene when signed in (or signed in but offline)", async () => {
    const app = await openApp(SIGNED_IN);
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    expect(app.getPathname()).toBe("/");
    expect(screen.getByRole("tab", { name: "Map" }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it.each(["/", "/me", "/saved", "/events/event-1", "/seats/event-1", `/organisers/${HOST_ID}`])("sends %s to Welcome while signed out, and nothing gets past it", async (url) => {
    const app = await openApp({ status: "signed-out" }, url);
    expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
    expect(app.getPathname()).toBe("/welcome");
    await act(async () => router.push("/me"));
    expect(app.getPathname()).toBe("/welcome");
  });

  it("keeps the checkout behind the sign-in too, even with tickets chosen", async () => {
    checkoutDraft.set({ event: adaptPublicEvent(publicEvent(1)), quantities: { [publicEvent(1).ticketTypes[0]!.id]: 1 }, webCheckoutUrl: "https://sheltuh.com.au/events/event-1#tickets" });
    try {
      const app = await openApp({ status: "signed-out" }, "/checkout");
      expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
      expect(app.getPathname()).toBe("/welcome");
      expect(screen.queryByRole("header", { name: "Checkout" })).toBeNull();
    } finally {
      checkoutDraft.clear();
    }
  });

  it("closes the checkout at once when there's nothing to pay for (a restored or typed address)", async () => {
    const app = await openApp(SIGNED_IN);
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    await act(async () => router.push("/checkout"));
    expect(app.getPathname()).toBe("/");
    expect(screen.queryByRole("header", { name: "Checkout" })).toBeNull();
  });

  it("while the sign-in is being read: the opening, and under it (tapped away) Loading, never Log in; then the map, offline", async () => {
    const app = await openApp({ status: "loading" });
    expect(screen.getByTestId("opening")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("opening-skip"));
    await waitFor(() => expect(screen.queryByTestId("opening")).toBeNull());
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
    await act(async () => mockSetAuth({ status: "offline", userId: "u" }));
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(app.getPathname()).toBe("/");
    // The refresh lands behind it: the same page, now signed in.
    await act(async () => mockSetAuth(SIGNED_IN));
    expect(screen.getByRole("header", { name: "For you" })).toBeTruthy();
    expect(app.getPathname()).toBe("/");
  });

  it("goes to Welcome when the session ends mid-use", async () => {
    const app = await openApp(SIGNED_IN);
    await screen.findByRole("header", { name: "For you" });
    await act(async () => mockSetAuth({ status: "signed-out" }));
    expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
    expect(app.getPathname()).toBe("/welcome");
  });

  it("has App v8's four tabs in order (Map, Search, Saved, Me), each opening its screen; Post opens from Me", async () => {
    const app = await openApp(SIGNED_IN);
    await screen.findByRole("header", { name: "For you" });
    const tabs = within(screen.getByTestId("tab-list")).getAllByRole("tab");
    expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual(["Map", "Search", "Saved", "Me"]);
    // A long press at large text shows the tab's name.
    expect(tabs[2]?.props.accessibilityLargeContentTitle).toBe("Saved");
    await fireEvent.press(screen.getByRole("tab", { name: "Me" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Account menu" }));
    await fireEvent.press(await screen.findByRole("link", { name: /^Host on Sheltüh/ }));
    expect(await screen.findByRole("header", { name: "Host on Sheltüh" })).toBeTruthy();
    expect(app.getPathname()).toBe("/post");
    await fireEvent.press(screen.getByRole("tab", { name: "Saved" }));
    expect(await screen.findByRole("header", { name: "Saved" })).toBeTruthy();
    expect(app.getPathname()).toBe("/saved");
  });

  it("fits four tabs on a 320pt phone: each at least 48 wide, the selected one on App v8's white-16 square", async () => {
    await openApp(SIGNED_IN);
    await screen.findByRole("header", { name: "For you" });
    const list = screen.getByTestId("tab-list");
    // 320 less the strip's 16 + 16: a 288 bar, 270 inside its padding and 1pt border, four 67 cells.
    await act(async () => fireEvent(list, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 58 } } }));
    const tabs = within(list).getAllByRole("tab");
    expect(tabs).toHaveLength(4);
    for (const tab of tabs) expect(StyleSheet.flatten(tab.props.style)).toMatchObject({ flex: 1 });
    expect((288 - 2 - 16) / 4).toBeGreaterThanOrEqual(48);
    // The selected square is one cell, radius 8 (rectangular, never a pill), under the first tab.
    const square = () => StyleSheet.flatten(screen.getByTestId("tab-indicator").props.style);
    expect(square()).toMatchObject({ width: 67.5, borderRadius: 8, backgroundColor: figma.selected, transform: [{ translateX: 0 }] });
    // The tabs draw no square of their own once it slides.
    expect(StyleSheet.flatten(screen.getByTestId("tab-mark-index").props.style).backgroundColor).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByTestId("tab-mark-saved").props.style).backgroundColor).toBeUndefined();
    // No "+" between the tabs.
    expect(within(list).queryByRole("tab", { name: "Post an event" })).toBeNull();
  });

  it("slides the selected square to the tab pressed on the UI thread, with a spring and a light tick", async () => {
    await openApp(SIGNED_IN);
    await screen.findByRole("header", { name: "For you" });
    const list = screen.getByTestId("tab-list");
    await act(async () => fireEvent(list, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 58 } } }));
    const spring = jest.spyOn(Reanimated, "withSpring");
    const tick = jest.spyOn(Haptics, "selectionAsync").mockResolvedValue(undefined);
    try {
      await fireEvent.press(screen.getByRole("tab", { name: "Saved" }));
      // Two cells along (2 × 67.5), as a Reanimated spring (Reanimated's Jest mock lands it at once).
      await waitFor(() => expect(spring).toHaveBeenCalledWith(135, TAB_SPRING));
      expect(tick).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(StyleSheet.flatten(screen.getByTestId("tab-indicator").props.style).transform).toEqual([{ translateX: 135 }]));
      // Pressing the tab already selected doesn't tick again.
      await fireEvent.press(screen.getByRole("tab", { name: "Saved" }));
      expect(tick).toHaveBeenCalledTimes(1);
    } finally {
      spring.mockRestore();
      tick.mockRestore();
    }
    expect(screen.getByRole("tab", { name: "Saved" }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it("chooses a tab as the finger lands: the square and the orange move at once, the screen a frame later", async () => {
    await openApp(SIGNED_IN);
    await screen.findByRole("header", { name: "For you" });
    const list = screen.getByTestId("tab-list");
    await act(async () => fireEvent(list, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 58 } } }));
    const spring = jest.spyOn(Reanimated, "withSpring");
    const tick = jest.spyOn(Haptics, "selectionAsync").mockResolvedValue(undefined);
    try {
      await act(async () => fireEvent(screen.getByRole("tab", { name: "Saved" }), "pressIn"));
      // On the touch-down: the square's spring and the tick, before the navigation.
      expect(spring).toHaveBeenCalledWith(135, TAB_SPRING);
      expect(tick).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByRole("tab", { name: "Saved" }).props.accessibilityState).toMatchObject({ selected: true }));
      // The release that follows isn't a second press.
      await fireEvent.press(screen.getByRole("tab", { name: "Saved" }));
      expect(tick).toHaveBeenCalledTimes(1);
      expect(spring).toHaveBeenCalledTimes(1);
    } finally {
      spring.mockRestore();
      tick.mockRestore();
    }
  });

  it("turns a tab orange as the square comes under it, and grey as it leaves", async () => {
    // Under the tab: all orange; half a cell away: half; a cell or more: none.
    expect(tintAt(135, 67.5, 2)).toBe(1);
    expect(tintAt(101.25, 67.5, 2)).toBe(0.5);
    expect(tintAt(67.5, 67.5, 2)).toBe(0);
    expect(tintAt(0, 67.5, 3)).toBe(0);
    await openApp(SIGNED_IN);
    await screen.findByRole("header", { name: "For you" });
    const list = screen.getByTestId("tab-list");
    await act(async () => fireEvent(list, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 58 } } }));
    expect(StyleSheet.flatten(screen.getByTestId("tab-tint-0").props.style).opacity).toBe(1);
    expect(StyleSheet.flatten(screen.getByTestId("tab-tint-1").props.style).opacity).toBe(0);
  });

  it("builds every tab at the start, and a switch renders only the tab coming in (the map, still up, not even that)", async () => {
    // Each tab's screen in a Profiler: how often it mounts and renders.
    const renders: Record<string, { mount: number; update: number }> = {};
    const profiled = (name: string, route: { default: ComponentType }) => ({
      ...route,
      default: function Profiled() {
        const Screen = route.default;
        return (
          <Profiler id={name} onRender={(_id, phase) => void ((renders[name] ??= { mount: 0, update: 0 })[phase === "mount" ? "mount" : "update"] += 1)}>
            <Screen />
          </Profiler>
        );
      },
    });
    mockInitialAuth = SIGNED_IN;
    mockApi = api();
    await renderRouter({
      ...APP,
      "(fan)/(tabs)/index": profiled("map", Scene),
      "(fan)/(tabs)/search": profiled("search", Search),
      "(fan)/(tabs)/saved": profiled("saved", Saved),
      "(fan)/(tabs)/me": profiled("me", Me),
    }, { initialUrl: "/" });
    await screen.findByRole("header", { name: "For you" });
    await act(async () => void jest.advanceTimersByTime(100));
    // All four built while the map shows, none of them on a tap.
    expect(Object.keys(renders).sort()).toEqual(["map", "me", "saved", "search"]);
    for (const tab of ["Search", "Saved", "Me", "Map", "Search"]) {
      await fireEvent.press(screen.getByRole("tab", { name: tab }));
      await act(async () => void jest.advanceTimersByTime(100));
    }
    for (const key of Object.keys(renders)) delete renders[key];
    // The second time round: each switch renders the tab coming in, once, and nothing else. The map stays mounted, so
    // it has nothing to render.
    for (const [tab, name] of [["Saved", "saved"], ["Me", "me"], ["Map", "map"]] as const) {
      await fireEvent.press(screen.getByRole("tab", { name: tab }));
      await act(async () => void jest.advanceTimersByTime(100));
      expect(renders).toEqual(name === "map" ? {} : { [name]: { mount: 0, update: 1 } });
      delete renders[name];
    }
  });

  it("keeps the feed's photos on a tab round trip: no new image, kept in memory, fetched ahead once, no fade from a cache", async () => {
    const prefetch = jest.spyOn(Image, "prefetch").mockResolvedValue(true);
    forgetPrefetched();
    try {
      await openApp(SIGNED_IN);
      await screen.findByRole("link", { name: /^Here & Now, / });
      await act(async () => void jest.advanceTimersByTime(100));
      // The photos are hidden from screen readers (decorative).
      const photos = () => screen.getAllByTestId("event-photo", { includeHiddenElements: true });
      const before = photos();
      expect(before.length).toBeGreaterThan(0);
      for (const photo of before) {
        expect(photo.props.cachePolicy).toBe("memory-disk");
        expect(photo.props.transition).toEqual({ duration: 150, skipOnCacheHit: "all" });
      }
      // The feed's photo (and its host's logo, when it has one) asked for ahead, once.
      const photoUrl = mockApi.assetUrl(publicEvent(1).imageUrl);
      expect(prefetch).toHaveBeenCalledTimes(1);
      expect(prefetch.mock.calls[0]?.[0]).toContain(photoUrl);
      for (const tab of ["Search", "Saved", "Map"]) {
        await fireEvent.press(screen.getByRole("tab", { name: tab }));
        await act(async () => void jest.advanceTimersByTime(100));
      }
      // Back on Map: the very same image elements (none built again), and nothing fetched again.
      const after = photos();
      expect(after).toHaveLength(before.length);
      after.forEach((photo, index) => expect(photo).toBe(before[index]));
      expect(prefetch).toHaveBeenCalledTimes(1);
    } finally {
      prefetch.mockRestore();
    }
  });

  // display: none takes a view's native side down on iOS (and react-native-maps drops its MKMapView with it), so a map
  // hidden that way was built again, pins and all, on every way back.
  it("keeps the map and its pins mounted on a tab round trip: never hidden, and not rendered again", async () => {
    const renders = jest.fn();
    const scene = APP["(fan)/(tabs)/index"];
    const Counted = () => (
      <Profiler id="map-tab" onRender={renders}>
        <Scene.default />
      </Profiler>
    );
    mockInitialAuth = SIGNED_IN;
    mockApi = api();
    await renderRouter({ ...APP, "(fan)/(tabs)/index": { ...scene, default: Counted } }, { initialUrl: "/" });
    await screen.findByRole("link", { name: /^Here & Now, / });
    await act(async () => void jest.advanceTimersByTime(3000));
    const map = () => screen.getByTestId("event-map", { includeHiddenElements: true });
    const hidden = () => {
      for (let at: ReturnType<typeof map> | null = map(); at; at = at.parent) if (StyleSheet.flatten(at.props.style)?.display === "none") return true;
      return false;
    };
    const before = map();
    // Once round first: Me's first visit reads the account's host, which every tab may use.
    for (const tab of ["Search", "Saved", "Me", "Map", "Search", "Saved", "Me"]) {
      if (tab === "Search") renders.mockClear();
      await fireEvent.press(screen.getByRole("tab", { name: tab }));
      await act(async () => void jest.advanceTimersByTime(100));
      expect(hidden()).toBe(false);
      await fireEvent.press(screen.getByRole("tab", { name: "Map" }));
      await act(async () => void jest.advanceTimersByTime(100));
      expect(map()).toBe(before);
    }
    expect(renders).not.toHaveBeenCalled();
  });

  it("shows the person's dot on the map only while the map's on screen: not behind another tab, nor an event", async () => {
    mockInitialAuth = SIGNED_IN;
    mockApi = api();
    await renderRouter(APP, { initialUrl: "/" });
    const card = await screen.findByRole("link", { name: /^Here & Now, / });
    const dot = () => screen.getByTestId("event-map", { includeHiddenElements: true }).props.showsUserLocation;
    await fireEvent.press(screen.getByRole("button", { name: "Show where I am" }));
    await waitFor(() => expect(dot()).toBe(true));
    await fireEvent.press(screen.getByRole("tab", { name: "Search" }));
    await waitFor(() => expect(dot()).toBe(false));
    await fireEvent.press(screen.getByRole("tab", { name: "Map" }));
    await waitFor(() => expect(dot()).toBe(true));
    await fireEvent.press(card);
    await waitFor(() => expect(dot()).toBe(false));
  });

  it("jumps the selected square with Reduce Motion on", async () => {
    const reduce = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    const spring = jest.spyOn(Reanimated, "withSpring");
    try {
      await openApp(SIGNED_IN);
      await screen.findByRole("header", { name: "For you" });
      const list = screen.getByTestId("tab-list");
      await act(async () => fireEvent(list, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 58 } } }));
      await fireEvent.press(screen.getByRole("tab", { name: "Me" }));
      await waitFor(() => expect(StyleSheet.flatten(screen.getByTestId("tab-indicator").props.style).transform).toEqual([{ translateX: 202.5 }]));
      expect(spring).not.toHaveBeenCalledWith(202.5, expect.anything());
    } finally {
      // Back to the setup's answer (motion allowed) for the tests after this one.
      reduce.mockResolvedValue(false);
      spring.mockRestore();
    }
  });

  it("lands on the door after signing in at the door's own sign-in, and Back returns to Me", async () => {
    // Signed out, the door's sign-in is reached only by its address (the fan side shows Welcome).
    const app = await openApp({ status: "signed-out" }, "/sign-in");
    await fireEvent.changeText(await screen.findByLabelText("Email"), "door@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "correct horse battery");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("header", { name: "Door check-in" })).toBeTruthy();
    expect(app.getPathname()).toBe("/door");
    await fireEvent.press(screen.getByRole("button", { name: "Me" }));
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeTruthy();
    expect(app.getPathname()).toBe("/me");
  });

  it("goes straight to the door when signed in", async () => {
    const app = await openApp(SIGNED_IN);
    await openDoorFromMe();
    expect(await screen.findByRole("header", { name: "Door check-in" })).toBeTruthy();
    expect(app.getPathname()).toBe("/door");
  });

  it("lands on sign-in, with the cleanup notice, when signing out at the door", async () => {
    const app = await openApp(SIGNED_IN);
    await openDoorFromMe();
    await screen.findByRole("header", { name: "Door check-in" });
    await act(async () => mockSetAuth({ status: "signed-out", cleanupFailed: true }));
    expect(await screen.findByText("Signed out, but this phone couldn’t clear its saved data. Restart the app.")).toBeTruthy();
    expect(app.getPathname()).toBe("/sign-in");
  });

  it("takes the door's Back to Me even when the app was opened at the door", async () => {
    const app = await openApp(SIGNED_IN, "/door");
    expect(await screen.findByRole("header", { name: "Door check-in" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Me" }));
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeTruthy();
    expect(app.getPathname()).toBe("/me");
  });

  it("takes the door sign-in's Back to Welcome when signed out (Me is behind the sign-in)", async () => {
    const app = await openApp({ status: "signed-out" }, "/sign-in");
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Me" }));
    expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
    expect(app.getPathname()).toBe("/welcome");
  });

  it("never reaches the door signed out, even by its address", async () => {
    const app = await openApp({ status: "signed-out" }, "/door");
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(app.getPathname()).toBe("/sign-in");
  });

  it("keeps an offline session's retry inside the door's side: Scene still works, and Back leaves it", async () => {
    const app = await openApp({ status: "offline" });
    expect(await screen.findByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    await openDoorFromMe(false);
    expect(await screen.findByText("Couldn’t reach Sheltüh")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Me" }));
    expect(await screen.findByRole("link", { name: "About and legal" })).toBeTruthy();
    expect(app.getPathname()).toBe("/me");
  });

  it("says when the build isn't set up", async () => {
    await openApp({ status: "unconfigured", problems: ["EXPO_PUBLIC_API_ORIGIN is missing."] });
    expect(await screen.findByText("This build isn’t set up")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Scene" })).toBeNull();
  });

  it("opens an event from Scene and shows it at once from the feed's copy", async () => {
    const app = await openApp(SIGNED_IN);
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(app.getPathname()).toBe("/events/event-1");
  });

  it("opens the host from an event's Hosted by, and Back returns to the event", async () => {
    const app = await openApp(SIGNED_IN);
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    expect(app.getPathname()).toBe(`/organisers/${HOST_ID}`);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(app.getPathname()).toBe("/events/event-1");
  });

  it("goes back, not deeper, from the host's page to the event it was opened from", async () => {
    const app = await openApp(SIGNED_IN);
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    const rows = await screen.findAllByRole("link", { name: /^Here & Now, / });
    await fireEvent.press(rows[rows.length - 1]!);
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(app.getPathname()).toBe("/events/event-1");
    // One Back reaches Scene: the host's page was left, not stacked under a second copy of the event.
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(app.getPathname()).toBe("/");
  });

  it("goes back, not deeper, from an event to the host's page it was opened from", async () => {
    const app = await openApp(SIGNED_IN, `/organisers/${HOST_ID}`);
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    expect(app.getPathname()).toBe(`/organisers/${HOST_ID}`);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(app.getPathname()).toBe("/");
  });

  describe("the fan's own sign-in (account/)", () => {
    async function signIn() {
      await fireEvent.changeText(await screen.findByLabelText("Email"), "fan@example.com");
      await fireEvent.changeText(screen.getByLabelText("Password"), "Correct-horse-1");
      await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
    }

    it("Welcome's Log in (App v8 A3), then the map: no account screen left, and it's said once", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("button", { name: "Log in" }));
      expect(await screen.findByRole("header", { name: "Welcome back" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/sign-in");
      // App v8 A3, one to one: "Log in" wording, and no privacy line under the button (A2's sign-up carries it).
      expect(screen.getByText("Log in to see your tickets and saves.")).toBeTruthy();
      expect(screen.queryByText(/By continuing you agree/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
      // Back from it is Welcome.
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
      expect(app.getPathname()).toBe("/welcome");
      await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
      await signIn();
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/");
      expect(screen.queryByRole("header", { name: "Welcome back" })).toBeNull();
      expect(announce.mock.calls.filter(([message]) => message === "You’re signed in.")).toHaveLength(1);
      // Me shows the account (never the door).
      await fireEvent.press(screen.getByRole("tab", { name: "Me" }));
      expect(await screen.findByText("door@example.com")).toBeTruthy();
      expect(app.getPathname()).toBe("/me");
      announce.mockRestore();
    });

    it("opens the event a link asked for once the fan has signed in, and Back goes to the map", async () => {
      // As a link to an event does when the app opens signed out (src/app/+native-intent.tsx).
      expect(redirectSystemPath({ path: "https://sheltuh.com.au/events/event-1", initial: true })).toBe("/events/event-1");
      const app = await openApp({ status: "signed-out" }, "/events/event-1");
      await fireEvent.press(await screen.findByRole("button", { name: "Log in" }));
      await signIn();
      // The map first, then the event pushed over it.
      await act(async () => void jest.advanceTimersByTime(500));
      expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
      expect(app.getPathname()).toBe("/events/event-1");
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/");
    });

    it("opens a link's event after the sign-in is read at launch, signed in already", async () => {
      expect(redirectSystemPath({ path: "https://sheltuh.com.au/events/event-1", initial: true })).toBe("/events/event-1");
      const app = await openApp({ status: "loading" }, "/events/event-1");
      await act(async () => mockSetAuth(SIGNED_IN));
      await act(async () => void jest.advanceTimersByTime(500));
      expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
      expect(app.getPathname()).toBe("/events/event-1");
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    });

    it("creates an account from Welcome: sign-up, the emailed code, then the map", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("button", { name: "Sign up" }));
      expect(await screen.findByRole("header", { name: "Create your account" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/sign-up");
      await fireEvent.changeText(screen.getByLabelText("Email"), "new@example.com");
      await fireEvent.changeText(screen.getByLabelText("Password"), "Correct-horse-1");
      await fireEvent.press(screen.getByRole("button", { name: "Create account" }));
      expect(await screen.findByRole("header", { name: "Confirm your email" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/verify-email");
      // The address came along.
      expect(screen.getByDisplayValue("new@example.com")).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Code"), "123456");
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
      await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/");
      expect(announce).toHaveBeenCalledWith("Email confirmed. You’re signed in.", { queue: true });
      announce.mockRestore();
    });

    it("resets a password back to the fan sign-in, with its notice, then signs in to the map", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("button", { name: "Log in" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Forgot password?" }));
      expect(await screen.findByRole("header", { name: "Reset your password" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/reset-password");
      await fireEvent.changeText(screen.getByLabelText("Email"), "fan@example.com");
      await fireEvent.press(screen.getByRole("button", { name: "Send reset code" }));
      await fireEvent.changeText(await screen.findByLabelText("Reset code"), "123456");
      await fireEvent.changeText(screen.getByLabelText(/^New password/), "Correct-horse-2");
      await fireEvent.press(screen.getByRole("button", { name: "Reset password" }));
      expect(await screen.findByText("Your password has been changed. Sign in with your new password.")).toBeTruthy();
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/");
    });

    it("lets a signed-in account confirm its email from Saved's or Post's Send code, then goes back", async () => {
      const app = await openApp(SIGNED_IN);
      await fireEvent.press(await screen.findByRole("tab", { name: "Saved" }));
      await act(async () => router.push({ pathname: "/account/verify-email", params: { email: "door@example.com", confirming: "1" } }));
      // Signed in, but it stays: the account opened it on purpose.
      expect(await screen.findByRole("header", { name: "Confirm your email" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/verify-email");
      await fireEvent.changeText(screen.getByLabelText("Code"), "123456");
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
      await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
      expect(await screen.findByRole("header", { name: "Saved" })).toBeTruthy();
      expect(app.getPathname()).toBe("/saved");
      expect(announce).toHaveBeenCalledWith("Email confirmed.", { queue: true });
      // It was signed in already: no "You're signed in."
      expect(announce).not.toHaveBeenCalledWith(expect.stringContaining("signed in"), { queue: true });
      announce.mockRestore();
    });

    it("opens Delete account from Me, signed in, and stays on it (it isn't an account screen)", async () => {
      const app = await openApp(SIGNED_IN);
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await openDeletion();
      expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
      expect(app.getPathname()).toBe("/delete-account");
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("header", { name: "Account" })).toBeTruthy();
      expect(app.getPathname()).toBe("/settings/account");
    });

    it("to a member's profile, its report page, and back the same way", async () => {
      const app = await openApp(SIGNED_IN);
      const base = mockApi;
      const profileId = "22222222-2222-4222-8222-222222222222";
      mockApi = fakeApi((path, options) => {
        if (path === "/profiles/me") return { displayName: "Alex", hasAvatar: false, suspended: false };
        if (path === `/profiles/${profileId}`) return { profileId, displayName: "Sam Lee", hasAvatar: false, isYou: false, upcomingEvents: [], canMessage: false };
        return base.request(path, options);
      });
      await act(async () => router.push({ pathname: "/people/[profileId]", params: { profileId } }));
      await fireEvent.press(await screen.findByRole("button", { name: "More about Sam Lee" }));
      await fireEvent.press(await screen.findByRole("link", { name: /^Report/ }));
      expect(await screen.findByRole("header", { name: "Report Sam" })).toBeTruthy();
      // "report" is its own page, never read as a profile's id.
      expect(app.getPathname()).toBe("/people/report");
      await act(async () => router.back());
      expect(app.getPathname()).toBe(`/people/${profileId}`);
      // "followers" is its own page too.
      await act(async () => router.push("/people/followers"));
      expect(app.getPathname()).toBe("/people/followers");
      expect(await screen.findByRole("header", { name: "People" })).toBeTruthy();
    });

    it("opens each page off Me's ⋯ menu, and comes back to Me", async () => {
      const app = await openApp(SIGNED_IN);
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      for (const [row, path] of [["Edit profile", "/settings/profile"], ["Privacy", "/settings/privacy"], ["Help", "/settings/help"]] as const) {
        await fireEvent.press(await screen.findByRole("button", { name: "Account menu" }));
        await fireEvent.press(await screen.findByRole("link", { name: row }));
        expect(await screen.findByRole("header", { name: row })).toBeTruthy();
        expect(app.getPathname()).toBe(path);
        await act(async () => router.back());
        expect(await screen.findByRole("tab", { name: "Been to" })).toBeTruthy();
      }
    });

    it("signed out, Delete your account from About signs in and comes back to it", async () => {
      // Me is behind the sign-in (sign-in first); About and Delete account aren't.
      const app = await openApp({ status: "signed-out" }, "/acknowledgements");
      await fireEvent.press(await screen.findByRole("link", { name: "Delete your account" }));
      expect(app.getPathname()).toBe("/delete-account");
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
      expect(app.getPathname()).toBe("/delete-account");
    });

    it("a deleted account sees Account deleted, not Welcome, as the sign-in gate shuts; Done then goes to Welcome", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
      const app = await openApp(SIGNED_IN);
      const base = mockApi;
      mockApi = fakeApi((path, options) => (path === "/me" && options?.method === "DELETE" ? undefined : base.request(path, options)));
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await openDeletion();
      await fireEvent.press(await screen.findByRole("button", { name: "Delete account" }));
      const buttons = (alert.mock.calls[alert.mock.calls.length - 1]?.[2] ?? []) as AlertButton[];
      await act(async () => buttons.find((button) => button.style === "destructive")?.onPress?.());
      expect(await screen.findByRole("header", { name: "Your account is deleted" })).toBeTruthy();
      expect(app.getPathname()).toBe("/delete-account");
      await fireEvent.press(screen.getByRole("button", { name: "Done" }));
      expect(await screen.findByRole("button", { name: "Sign up" })).toBeTruthy();
      expect(app.getPathname()).toBe("/welcome");
      alert.mockRestore();
    });

    it("doesn't render over and over while the deletion is out (Expo Router hands out a new navigation per setOptions)", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
      let renders = 0;
      const Screen = DeleteAccount.default;
      const Counted = () => (
        <Profiler id="delete" onRender={() => void (renders += 1)}>
          <Screen />
        </Profiler>
      );
      mockInitialAuth = SIGNED_IN;
      mockApi = api();
      const base = mockApi;
      let finish: () => void = () => undefined;
      mockApi = fakeApi((path, options) =>
        path === "/me" && options?.method === "DELETE" ? new Promise<void>((resolve) => (finish = () => resolve())) : base.request(path, options),
      );
      await renderRouter({ ...APP, "(fan)/delete-account": { default: Counted } }, { initialUrl: "/delete-account" });
      await fireEvent.press(await screen.findByRole("button", { name: "Delete account" }));
      const buttons = (alert.mock.calls[alert.mock.calls.length - 1]?.[2] ?? []) as AlertButton[];
      renders = 0;
      await act(async () => buttons.find((button) => button.style === "destructive")?.onPress?.());
      await act(async () => void jest.advanceTimersByTime(1_000));
      expect(renders).toBeGreaterThan(0);
      expect(renders).toBeLessThan(10);
      await act(async () => finish());
      expect(await screen.findByRole("header", { name: "Your account is deleted" })).toBeTruthy();
      expect(renders).toBeLessThan(20);
      alert.mockRestore();
    });

    it("Forgot password? on Delete account signs out to the reset, and signing in after comes back to Delete account", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
      const app = await openApp(SIGNED_IN);
      const base = mockApi;
      // Not signed in recently: Confirm it's you, with the password.
      mockApi = fakeApi((path, options) =>
        path === "/me/account-deletion"
          ? { mode: "delete", recentSignIn: false, withdrawsBuyerDetails: true, upcoming: { bought: 0, received: 0 } }
          : base.request(path, options),
      );
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await openDeletion();
      await fireEvent.press(await screen.findByRole("button", { name: "Forgot password?" }));
      const buttons = (alert.mock.calls[alert.mock.calls.length - 1]?.[2] ?? []) as AlertButton[];
      await act(async () => buttons.find((button) => button.text === "Sign out and reset")?.onPress?.());
      expect(await screen.findByRole("header", { name: "Reset your password" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/reset-password");
      await fireEvent.changeText(screen.getByLabelText("Email"), "fan@example.com");
      await fireEvent.press(screen.getByRole("button", { name: "Send reset code" }));
      await fireEvent.changeText(await screen.findByLabelText("Reset code"), "123456");
      await fireEvent.changeText(screen.getByLabelText(/^New password/), "Correct-horse-2");
      await fireEvent.press(screen.getByRole("button", { name: "Reset password" }));
      expect(await screen.findByText("Your password has been changed. Sign in with your new password.")).toBeTruthy();
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByRole("header", { name: "Confirm it’s you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/delete-account");
      alert.mockRestore();
    });

    it("leaves the fan sign-in at once when already signed in; /sign-in is still the door's", async () => {
      const app = await openApp(SIGNED_IN, "/account/sign-in");
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/");
      await act(async () => router.push("/sign-in"));
      expect(await screen.findByRole("header", { name: "Door check-in" })).toBeTruthy();
      expect(app.getPathname()).toBe("/door");
    });
  });
});
