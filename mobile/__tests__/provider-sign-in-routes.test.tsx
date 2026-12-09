import { Stack } from "expo-router";
import { act, fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { AccessibilityInfo } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import type { AuthState } from "~/auth/AuthProvider";
import { forgetAppleAvailability } from "~/auth/useOfferedProviders";
import { socialSignInEnv } from "~/config/env";
import * as RootLayout from "~/app/_layout";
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
import * as EventPage from "~/app/(fan)/events/[slug]";
import * as HostPage from "~/app/(fan)/organisers/[organiserId]";
import * as HostLayout from "~/app/(host)/_layout";
import * as DoorPicker from "~/app/(host)/door/index";
import * as ResetPassword from "~/app/(host)/reset-password";
import * as SignIn from "~/app/(host)/sign-in";
import { eventCache } from "~/fan/event-cache";
import { fakeApi, HOST_ID, publicEvent } from "./fan-fixtures";

// Signing in with Apple or Google from the fan side's own screens, end to end through the router (§5.10a, §6.10,
// §6.11): the account screens close, "You're signed in." is said, then the save the prompt was opened for is done once.

jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));
jest.mock("expo-crypto", () => ({ getRandomValues: <T,>(array: T) => array, randomUUID: () => "00000000-0000-4000-8000-000000000000" }));
// Apple's system button as VoiceOver meets it; this phone has Sign in with Apple.
jest.mock("expo-apple-authentication", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    isAvailableAsync: jest.fn(async () => true),
    signInAsync: jest.fn(),
    AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
    AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
    AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
    AppleAuthenticationButton: ({ onPress, ...rest }: { onPress: () => void } & Record<string, unknown>) =>
      React.createElement(Pressable, { ...rest, accessibilityRole: "button", accessibilityLabel: "Continue with Apple", onPress }),
  };
});

let mockApi: ApiClient;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The auth state in React state; Continue with Apple or Google signs in (Supabase's session lands, then the call
// resolves), as AuthProvider.signInWithProvider does.
let mockInitialAuth: AuthState = { status: "signed-out" };
const mockSignInWithProvider = jest.fn();
jest.mock("~/auth/AuthProvider", () => {
  const actual = jest.requireActual<typeof import("~/auth/AuthProvider")>("~/auth/AuthProvider");
  const React = jest.requireActual<typeof import("react")>("react");
  const { fakeAuth } = jest.requireActual<typeof import("./fake-auth")>("./fake-auth");
  function AuthProvider({ children }: { children: React.ReactNode }) {
    const [state, setState] = React.useState<AuthState>(mockInitialAuth);
    const value = React.useMemo(
      () =>
        fakeAuth(state, {
          signInWithProvider: async (provider) => {
            mockSignInWithProvider(provider);
            setState({ status: "signed-in", userId: "social", email: "fan@example.com", isAdmin: false, providers: [provider] });
            return "signed-in" as const;
          },
        }),
      [state],
    );
    return React.createElement(actual.AuthContext.Provider, { value }, children);
  }
  return { ...actual, AuthProvider };
});

function DoorLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}

const APP = {
  _layout: RootLayout,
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
  "(host)/_layout": HostLayout,
  "(host)/sign-in": SignIn,
  "(host)/reset-password": ResetPassword,
  "(host)/door/_layout": DoorLayout,
  "(host)/door/index": DoorPicker,
};

function api() {
  return fakeApi((path) => {
    if (path.startsWith("/events?")) return { items: [publicEvent(1, { title: "Here & Now" })] };
    if (path === "/events/slug/event-1") return publicEvent(1, { title: "Here & Now" });
    if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: true };
    if (path.endsWith("/view")) return undefined;
    if (/^\/events\/[^/]+\/favourite$/.test(path)) return { favourited: true };
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path.startsWith("/favourites")) return { items: [] };
    if (path === `/organisers/${HOST_ID}/profile`) {
      return { organiserId: HOST_ID, displayName: "Here & Now Collective", description: "", categories: [], socialLinks: {}, memberSince: "2026-03", upcomingEvents: [], recentEvents: [] };
    }
    throw new Error(`unexpected ${path}`);
  });
}

async function openApp(initialUrl = "/") {
  mockInitialAuth = { status: "signed-out" };
  mockApi = api();
  return renderRouter(APP, { initialUrl });
}

function flag(authProviders: string | undefined) {
  jest.replaceProperty(socialSignInEnv, "authProviders", authProviders);
  jest.replaceProperty(socialSignInEnv, "googleWebClientId", "123456789012-webclient0abc.apps.googleusercontent.com");
  jest.replaceProperty(socialSignInEnv, "googleIosClientId", "123456789012-iosclient0def.apps.googleusercontent.com");
}

let announce: jest.SpyInstance;
beforeEach(() => {
  eventCache.clear();
  forgetAppleAvailability();
  mockSignInWithProvider.mockClear();
  jest.replaceProperty(Constants, "executionEnvironment", ExecutionEnvironment.Standalone);
  flag("google,apple");
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined).mockClear();
});
afterEach(() => jest.restoreAllMocks());

/** An event's Save, signed out: the prompt opens. */
async function saveFromEvent() {
  await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
  await screen.findByRole("header", { name: "Here & Now" });
  await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
  await screen.findByRole("header", { name: "Sign in to save events" });
}

/** Back on the event, saved once, and "You're signed in." said once before "Saved". */
async function expectSavedOnceBackOnEvent(app: Awaited<ReturnType<typeof openApp>>) {
  expect(await screen.findByRole("header", { name: "Here & Now" })).toBeTruthy();
  expect(app.getPathname()).toBe("/events/event-1");
  expect(await screen.findByRole("button", { name: "Save Here & Now", selected: true })).toBeTruthy();
  const saves = (mockApi as ReturnType<typeof fakeApi>).calls.filter((call) => /\/favourite$/.test(call.path));
  expect(saves.map((call) => call.options.method)).toEqual(["PUT"]);
  await waitFor(() => expect(announce.mock.calls.map(([message]) => message)).toContain("Saved"));
  const said = announce.mock.calls.map(([message]) => message);
  expect(said.filter((message) => message === "You’re signed in.")).toHaveLength(1);
  expect(said.filter((message) => message === "Saved")).toHaveLength(1);
  expect(said.indexOf("You’re signed in.")).toBeLessThan(said.indexOf("Saved"));
}

describe("Continue with Apple or Google on the fan side's screens", () => {
  it("Sign in: the buttons above the form, then Google signs in, the screens close, and the save is done once", async () => {
    const app = await openApp();
    await saveFromEvent();
    await fireEvent.press(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Continue with Apple" })).toBeTruthy();
    expect(screen.getByText("or")).toBeTruthy();
    expect(screen.getByText("Signed up with Apple or Google? Use the button above.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Continue with Google" }));
    expect(mockSignInWithProvider).toHaveBeenCalledWith("google");
    await expectSavedOnceBackOnEvent(app);
    // No account screen is left behind.
    await act(async () => undefined);
    expect(screen.queryByRole("header", { name: "Sign in" })).toBeNull();
  });

  it("Create an account: Apple signs the new account in with no emailed code, and the save is done once", async () => {
    const app = await openApp();
    await saveFromEvent();
    await fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
    expect(await screen.findByRole("header", { name: "Create an account" })).toBeTruthy();
    await fireEvent.press(await screen.findByRole("button", { name: "Continue with Apple" }));
    expect(mockSignInWithProvider).toHaveBeenCalledWith("apple");
    await expectSavedOnceBackOnEvent(app);
    expect(screen.queryByRole("header", { name: "Confirm your email" })).toBeNull();
  });

  it("the prompt itself: Continue with Apple closes it, then the save is done once", async () => {
    const app = await openApp();
    await saveFromEvent();
    await fireEvent.press(await screen.findByRole("button", { name: "Continue with Apple" }));
    await waitFor(() => expect(screen.queryByRole("header", { name: "Sign in to save events" })).toBeNull());
    await expectSavedOnceBackOnEvent(app);
  });

  it("with the flag off, the screens are as before: no buttons, no or, no password help", async () => {
    flag(undefined);
    await openApp();
    await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
    expect(screen.queryByText(/Signed up with/)).toBeNull();
  });

  it("the door's sign-in has no buttons, only the pointer line (and none with the flag off)", async () => {
    await openApp("/sign-in");
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(await screen.findByText("Signed up with Apple or Google? Sign in from Me, then open Door check-in.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue with Apple" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    expect(screen.queryByText(/Use the button above/)).toBeNull();
    await screen.unmount();

    flag(undefined);
    await openApp("/sign-in");
    expect(await screen.findByRole("header", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByText(/Signed up with/)).toBeNull();
  });
});
