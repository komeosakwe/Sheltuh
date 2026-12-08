import { router, Stack } from "expo-router";
import { act, fireEvent, renderRouter, screen } from "expo-router/testing-library";
import type { ApiClient } from "~/api/client";
import type { AuthState } from "~/auth/AuthProvider";
import * as RootLayout from "~/app/_layout";
import * as Acknowledgements from "~/app/acknowledgements";
import * as FanLayout from "~/app/(fan)/_layout";
import * as TabsLayout from "~/app/(fan)/(tabs)/_layout";
import * as Scene from "~/app/(fan)/(tabs)/index";
import * as Me from "~/app/(fan)/(tabs)/me";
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
    if (path.startsWith("/organisers/me/events/summary")) return { items: [], counts: {} };
    if (path === "/events/slug/event-1") return publicEvent(1, { title: "Here & Now" });
    if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: true };
    if (path.endsWith("/view")) return undefined;
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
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

    it("from Me: signs in and lands back on Me (never the door), showing the account", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Sign in, Save events and follow hosts" }));
      expect(app.getPathname()).toBe("/account/sign-in");
      await signIn();
      expect(await screen.findByText("door@example.com")).toBeTruthy();
      expect(app.getPathname()).toBe("/me");
    });

    it("creates an account in the app: sign-up, the emailed code, then back to where the fan was", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Sign in, Save events and follow hosts" }));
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
      await fireEvent.press(screen.getByRole("button", { name: "Confirm email" }));
      expect(await screen.findByText("new@example.com")).toBeTruthy();
      expect(app.getPathname()).toBe("/me");
    });

    it("resets a password back to the fan sign-in, with its notice, then signs in back to Me", async () => {
      const app = await openApp({ status: "signed-out" });
      await fireEvent.press(await screen.findByRole("tab", { name: "Me" }));
      await fireEvent.press(await screen.findByRole("link", { name: "Sign in, Save events and follow hosts" }));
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
