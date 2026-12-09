import { router, Stack } from "expo-router";
import { act, fireEvent, renderRouter, screen, within } from "expo-router/testing-library";
import { AccessibilityInfo, Alert, StyleSheet, type AlertButton } from "react-native";
import { dark } from "~/theme/tokens";
import { ApiError, type ApiClient } from "~/api/client";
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
import * as DeleteAccount from "~/app/(fan)/delete-account";
import * as EventPage from "~/app/(fan)/events/[slug]";
import * as HostPage from "~/app/(fan)/organisers/[organiserId]";
import * as HostLayout from "~/app/(host)/_layout";
import * as DoorPicker from "~/app/(host)/door/index";
import * as ResetPassword from "~/app/(host)/reset-password";
import * as SignIn from "~/app/(host)/sign-in";
import { eventCache } from "~/fan/event-cache";
import { fakeApi, HOST_ID, publicEvent } from "./fan-fixtures";

// The fonts are there at once; the crypto polyfill needs no native module.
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
          signIn: async () => setState({ status: "signed-in", userId: "u", email: "door@example.com", isAdmin: false }),
          signOut: async () => setState({ status: "signed-out" }),
          // A confirmed sign-up code signs the new account in.
          confirmSignUp: async () => setState({ status: "signed-in", userId: "new", email: "new@example.com", isAdmin: false }),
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
  "(fan)/organisers/[organiserId]": HostPage,
  "(fan)/account/sign-in": FanSignIn,
  "(fan)/account/sign-up": FanSignUp,
  "(fan)/account/verify-email": FanVerifyEmail,
  "(fan)/account/reset-password": FanResetPassword,
  "(fan)/delete-account": DeleteAccount,
  "(host)/_layout": HostLayout,
  "(host)/sign-in": SignIn,
  "(host)/reset-password": ResetPassword,
  "(host)/door/_layout": DoorLayout,
  "(host)/door/index": DoorPicker,
};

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
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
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

async function openDoorFromMe() {
  await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
  await fireEvent.press(await screen.findByRole("link", { name: "Door check-in, For hosts and their door staff" }));
}

const SIGNED_IN: AuthState = { status: "signed-in", userId: "u", email: "door@example.com", isAdmin: false };

describe("the app's routes", () => {
  beforeEach(() => eventCache.clear());

  it("opens on Scene, signed out, with no sign-in in the way", async () => {
    const app = await openApp({ status: "signed-out" });
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    expect(app.getPathname()).toBe("/");
    expect(screen.getByRole("tab", { name: "Scene" }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it("has five tabs in order, Post said as Post an event, each opening its screen", async () => {
    const app = await openApp({ status: "signed-out" });
    await screen.findByRole("header", { name: "For you" });
    const tabs = within(screen.getByTestId("tab-list")).getAllByRole("tab");
    expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual(["Scene", "Search", "Post an event", "Saved", "Me"]);
    // A long press at large text shows the tab's short name.
    expect(tabs[2]?.props.accessibilityLargeContentTitle).toBe("Post");
    await fireEvent.press(screen.getByRole("tab", { name: "Post an event" }));
    expect(await screen.findByRole("header", { name: "Host on Sheltüh" })).toBeTruthy();
    expect(app.getPathname()).toBe("/post");
    expect(screen.getByRole("tab", { name: "Post an event" }).props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByRole("tab", { name: "Saved" }));
    expect(await screen.findByRole("header", { name: "Sign in to see what you’ve saved" })).toBeTruthy();
    expect(app.getPathname()).toBe("/saved");
  });

  it("fits five tabs on a 320pt phone: each at least 48 wide, the selected highlight min(64, cell − 8)", async () => {
    await openApp({ status: "signed-out" });
    await screen.findByRole("header", { name: "For you" });
    const list = screen.getByTestId("tab-list");
    // 320 less the strip's 16 + 16: a 288 bar, 272 inside its padding (less its 1pt border), five 54 cells.
    await act(async () => fireEvent(list, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 288, height: 56 } } }));
    const tabs = within(list).getAllByRole("tab");
    expect(tabs).toHaveLength(5);
    for (const tab of tabs) expect(StyleSheet.flatten(tab.props.style)).toMatchObject({ flex: 1, minHeight: 48 });
    expect((288 - 2 - 16) / 5).toBeGreaterThanOrEqual(48);
    expect(StyleSheet.flatten(screen.getByTestId("tab-mark-index").props.style)).toMatchObject({ width: 46, backgroundColor: dark.hover });
    // Unselected tabs have no highlight.
    expect(StyleSheet.flatten(screen.getByTestId("tab-mark-saved").props.style).backgroundColor).toBeUndefined();
  });

  it("takes Me → Door check-in to sign-in when signed out", async () => {
    const app = await openApp({ status: "signed-out" });
    await openDoorFromMe();
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(app.getPathname()).toBe("/sign-in");
  });

  it("lands on the door after signing in, and Back returns to Me", async () => {
    const app = await openApp({ status: "signed-out" });
    await openDoorFromMe();
    await fireEvent.changeText(await screen.findByLabelText("Email"), "door@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "correct horse battery");
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("header", { name: "Door check-in" })).toBeTruthy();
    expect(app.getPathname()).toBe("/door");
    await fireEvent.press(screen.getByRole("button", { name: "Me" }));
    expect(await screen.findByRole("link", { name: "About and legal" })).toBeTruthy();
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
    expect(await screen.findByRole("link", { name: "About and legal" })).toBeTruthy();
    expect(app.getPathname()).toBe("/me");
  });

  it("takes sign-in's Back to Me even when the app was opened there", async () => {
    const app = await openApp({ status: "signed-out" }, "/sign-in");
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Me" }));
    expect(await screen.findByRole("link", { name: "About and legal" })).toBeTruthy();
    expect(app.getPathname()).toBe("/me");
  });

  it("never reaches the door signed out, even by its address", async () => {
    const app = await openApp({ status: "signed-out" }, "/door");
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(app.getPathname()).toBe("/sign-in");
  });

  it("keeps an offline session's retry inside the door's side: Scene still works, and Back leaves it", async () => {
    const app = await openApp({ status: "offline" });
    expect(await screen.findByRole("link", { name: /^Here & Now, / })).toBeTruthy();
    await openDoorFromMe();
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
    const app = await openApp({ status: "signed-out" });
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(app.getPathname()).toBe("/events/event-1");
  });

  it("opens the host from an event's Hosted by, and Back returns to the event", async () => {
    const app = await openApp({ status: "signed-out" });
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    await fireEvent.press(await screen.findByRole("link", { name: "Hosted by Here & Now Collective" }));
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    expect(app.getPathname()).toBe(`/organisers/${HOST_ID}`);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
    expect(app.getPathname()).toBe("/events/event-1");
  });

  it("goes back, not deeper, from the host's page to the event it was opened from", async () => {
    const app = await openApp({ status: "signed-out" });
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
    const app = await openApp({ status: "signed-out" }, `/organisers/${HOST_ID}`);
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
      await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    }

    it("goes back to the event the fan came from after signing in, with no account screen left behind", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
      expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
      // As the Save or Follow prompt's Sign in does.
      await act(async () => router.push("/account/sign-in"));
      expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
      expect(app.getPathname()).toBe("/events/event-1");
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
      expect(app.getPathname()).toBe("/");
    });

    it("Save, signed out: the prompt's Sign in, then back on the event it's saved once, and both are said", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
      await screen.findByRole("header", { name: "Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      expect(await screen.findByRole("header", { name: "Sign in to save events" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
      expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
      await signIn();
      expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
      expect(app.getPathname()).toBe("/events/event-1");
      const saves = () => (mockApi as ReturnType<typeof fakeApi>).calls.filter((call) => /\/favourite$/.test(call.path));
      expect(await screen.findByRole("button", { name: "Save Here & Now", selected: true })).toBeTruthy();
      expect(saves().map((call) => call.options.method)).toEqual(["PUT"]);
      const said = announce.mock.calls.map(([message]) => message);
      expect(said.filter((message) => message === "You’re signed in.")).toHaveLength(1);
      expect(said.filter((message) => message === "Saved")).toHaveLength(1);
      expect(said.indexOf("You’re signed in.")).toBeLessThan(said.indexOf("Saved"));
      announce.mockRestore();
    });

    it("Save, signed out, then Back out of sign-in: nothing is saved by a later sign-in", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
      await screen.findByRole("header", { name: "Here & Now" });
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await screen.findByRole("header", { name: "Sign in" });
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
      expect(app.getPathname()).toBe("/events/event-1");
      // The popped sign-in screen goes once its transition ends.
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await act(async () => mockSetAuth(SIGNED_IN));
      expect(await screen.findByRole("button", { name: "Save Here & Now", selected: false, busy: false })).toBeTruthy();
      expect((mockApi as ReturnType<typeof fakeApi>).calls.filter((call) => /\/favourite$/.test(call.path))).toEqual([]);
    });

    it("from Me: signs in and lands back on Me (never the door), showing the account", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByText("door@example.com")).toBeTruthy();
      expect(app.getPathname()).toBe("/me");
    });

    it("creates an account in the app: sign-up, the emailed code, then back to where the fan was", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      await fireEvent.press(await screen.findByRole("link", { name: "New to Sheltüh? Create an account" }));
      expect(await screen.findByRole("header", { name: "Create an account" })).toBeTruthy();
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
      expect(await screen.findByText("new@example.com")).toBeTruthy();
      expect(app.getPathname()).toBe("/me");
      expect(announce).toHaveBeenCalledWith("Email confirmed. You’re signed in.", { queue: true });
      announce.mockRestore();
    });

    it("resets a password back to the fan sign-in, with its notice, then signs in back to Me", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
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
      expect(await screen.findByText("door@example.com")).toBeTruthy();
      expect(app.getPathname()).toBe("/me");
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
      await fireEvent.press(await screen.findByRole("link", { name: "Delete account, What’s deleted and what’s kept" }));
      expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
      expect(app.getPathname()).toBe("/delete-account");
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("header", { name: "Me" })).toBeTruthy();
    });

    it("signed out, Delete your account from About signs in and comes back to it", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("link", { name: "About and legal" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Delete your account" }));
      expect(app.getPathname()).toBe("/delete-account");
      await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
      expect(app.getPathname()).toBe("/delete-account");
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
      await fireEvent.press(await screen.findByRole("link", { name: "Delete account, What’s deleted and what’s kept" }));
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
