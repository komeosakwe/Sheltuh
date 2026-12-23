import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, BackHandler, Linking } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import AccountRoute from "~/app/(fan)/settings/account";
import BlockedRoute from "~/app/(fan)/settings/blocked";
import HelpRoute from "~/app/(fan)/settings/help";
import PrivacyRoute from "~/app/(fan)/settings/privacy";
import EditProfileRoute from "~/app/(fan)/settings/profile";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { NO_NAME } from "~/fan/account/BlockedScreen";
import { SHOW_PROFILE, SUSPENDED_PROFILE } from "~/fan/account/EditProfileScreen";
import { NO_MAIL_APP } from "~/fan/account/HelpScreen";
import { PRIVACY_ROWS, SHOW_BEEN_TO_HELP } from "~/fan/account/PrivacyScreen";
import { ADULT_ERROR, bioLabel, instagramLink, instagramName, profileChanges } from "~/fan/account/profile-form";
import type { MemberPrivacy, ProfileRecord } from "~/shared";
import { siteUrl } from "~/ui/legal";
import { eventId, fakeApi } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockSetOptions = jest.fn();
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  // Called through (the mocks above aren't there yet when this runs).
  const router = { push: (href: unknown) => mockPush(href), navigate: jest.fn(), back: () => mockBack(), replace: jest.fn(), canGoBack: () => true };
  const navigation = { setOptions: (options: unknown) => mockSetOptions(options), getState: () => undefined };
  return { useRouter: () => router, useNavigation: () => navigation, useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]) };
});
const mockOpenBrowser = jest.fn(async (_url: string) => ({ type: "dismiss" }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => mockOpenBrowser(url), WebBrowserResultType: { DISMISS: "dismiss" } }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const PROFILE_ID = "22222222-2222-4222-8222-222222222222";
const BLOCK_ID = "33333333-3333-4333-8333-333333333333";
const PROFILE: ProfileRecord = {
  displayName: "Alex Chen",
  profileId: PROFILE_ID,
  profileVisible: true,
  bio: "Here for the bass.",
  instagramHandle: "alex",
  hasAvatar: false,
  suspended: false,
} as ProfileRecord;

type Route = (path: string, options: RequestOptions) => unknown;
/** The API: `route` first (undefined: not its path), then the provider's own reads. */
function api(route: Route) {
  return fakeApi((path, options) => {
    const answer = route(path, options);
    if (answer !== undefined) return answer;
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/me" && !options.method) return { username: "alex.chen", upcomingCount: 0 };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (options.method === "DELETE") return undefined;
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
}
const withProfile = (profile: ProfileRecord | null, rest: Route = () => undefined) =>
  api((path, options) => {
    const answer = rest(path, options);
    if (answer !== undefined) return answer;
    if (path === "/profiles/me" && (options.method ?? "GET") === "GET") {
      if (!profile) throw new ApiError(404, "Not found.");
      return profile;
    }
    return undefined;
  });

const show = (element: React.ReactElement, auth: AuthContextValue = fakeAuth(SIGNED_IN)) => render(<FanProviders auth={auth}>{element}</FanProviders>);
const sent = (method: string) => mockApi.calls.filter((call) => call.options.method === method).map((call) => ({ path: call.path, body: call.options.body }));
const press = (role: "button" | "link" | "switch" | "checkbox", name: string | RegExp) => fireEvent.press(screen.getByRole(role, { name }));

let announce: jest.SpyInstance;
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockSetOptions.mockClear();
  mockOpenBrowser.mockClear();
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("every page off Me's menu", () => {
  const pages = [
    ["Account", <AccountRoute key="a" />],
    ["Privacy", <PrivacyRoute key="p" />],
    ["Help", <HelpRoute key="h" />],
    ["Edit profile", <EditProfileRoute key="e" />],
    ["Blocked people", <BlockedRoute key="b" />],
  ] as const;

  it.each(pages)("%s, signed out: says so, offers sign in and reads nothing", async (title, page) => {
    mockApi = api(() => undefined);
    await show(page, fakeAuth(SIGNED_OUT));
    expect(screen.getByRole("header", { name: title })).toBeTruthy();
    expect(screen.getByRole("header", { name: "You’re signed out" })).toBeTruthy();
    await press("button", "Sign in");
    expect(mockPush).toHaveBeenCalledWith("/account/sign-in");
    expect(mockApi.calls).toEqual([]);
  });

  it.each(pages)("%s, with a sign-in that can't be refreshed: Try again retries it", async (_title, page) => {
    mockApi = api(() => undefined);
    const auth = fakeAuth({ status: "offline" });
    await show(page, auth);
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    await press("button", "Try again");
    expect(auth.retrySession).toHaveBeenCalledTimes(1);
  });
});

describe("Account", () => {
  it("shows the email, and leads to the account's deletion", async () => {
    mockApi = api(() => undefined);
    await show(<AccountRoute />);
    expect(screen.getByText("fan@example.com")).toBeTruthy();
    await press("link", /^Delete account/);
    expect(mockPush.mock.calls.map(([path]) => path)).toEqual(["/delete-account"]);
  });
});

describe("Help", () => {
  it("opens the website's help in the app and an email to support", async () => {
    mockApi = api(() => undefined);
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue();
    await show(<HelpRoute />);
    await press("link", /^Questions people ask/);
    expect(mockOpenBrowser).toHaveBeenCalledWith(siteUrl("/help"));
    await press("link", /^Contact Sheltüh/);
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:/));
  });

  it("with no email app, says the address", async () => {
    mockApi = api(() => undefined);
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no mail app"));
    await show(<HelpRoute />);
    await press("link", /^Contact Sheltüh/);
    expect(await screen.findByText(NO_MAIL_APP)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(NO_MAIL_APP);
  });
});

describe("Edit profile", () => {
  it("sends only what changed, then goes back", async () => {
    mockApi = withProfile(PROFILE, (path, options) => (options.method === "PATCH" ? { ...PROFILE, bio: "New bio" } : undefined));
    await show(<EditProfileRoute />);
    const bio = await screen.findByLabelText(/^Bio/);
    expect(screen.getByLabelText("Username").props.value).toBe("alex.chen");
    expect(screen.getByLabelText(/^Instagram/).props.value).toBe("instagram.com/alex");
    await fireEvent.changeText(bio, "New bio");
    await press("button", "Save");
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(sent("PATCH")).toEqual([{ path: "/profiles/me", body: { bio: "New bio" } }]);
  });

  it("Save with nothing changed just leaves, sending nothing", async () => {
    mockApi = withProfile(PROFILE);
    await show(<EditProfileRoute />);
    await fireEvent.press(await screen.findByRole("button", { name: "Save" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(sent("PATCH")).toEqual([]);
  });

  it("a new username is its own save; one that's taken is said on its field", async () => {
    let taken = true;
    mockApi = withProfile(PROFILE, (path, options) => {
      if (path !== "/me/username" || !options.method) return undefined;
      if (taken) throw new ApiError(409, "That username is taken.", undefined, { code: "username_taken" });
      return { username: "alexc", upcomingCount: 0 };
    });
    await show(<EditProfileRoute />);
    await fireEvent.changeText(await screen.findByLabelText("Username"), "@alexc");
    await press("button", "Save");
    expect(await screen.findByLabelText(/^Username.*That username is taken\./)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    taken = false;
    await press("button", "Save");
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(mockApi.calls.filter((call) => call.path === "/me/username").map((call) => call.options.body)).toEqual([{ username: "alexc" }, { username: "alexc" }]);
    expect(sent("PATCH")).toEqual([]);
  });

  it("hides the profile from other members (Show my profile), saved with the rest", async () => {
    mockApi = withProfile(PROFILE, (path, options) => (options.method === "PATCH" ? { ...PROFILE, profileVisible: false } : undefined));
    await show(<EditProfileRoute />);
    const toggle = await screen.findByRole("switch", { name: new RegExp(`^${SHOW_PROFILE}`) });
    expect(toggle.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(toggle);
    expect(sent("PATCH")).toEqual([]);
    await press("button", "Save");
    await waitFor(() => expect(sent("PATCH")).toEqual([{ path: "/profiles/me", body: { profileVisible: false } }]));
  });

  it("makes a profile only with the person's own 18 or over tick", async () => {
    mockApi = withProfile(null, (path, options) => (options.method === "PUT" ? { ...PROFILE, bio: undefined, instagramHandle: undefined, profileVisible: false } : undefined));
    await show(<EditProfileRoute />);
    await fireEvent.changeText(await screen.findByLabelText(/^Name/), "Alex Chen");
    await press("button", "Save");
    expect(screen.getByText(ADULT_ERROR)).toBeTruthy();
    expect(sent("PUT")).toEqual([]);
    await press("checkbox", "I’m 18 or over");
    await press("button", "Save");
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(sent("PUT")).toEqual([{ path: "/profiles/me", body: { displayName: "Alex Chen", adultConfirmed: true } }]);
    expect(sent("PATCH")).toEqual([]);
  });

  it("made but its bio refused: stays, puts the error on the bio, and the next Save sends only the bio", async () => {
    let refuse = true;
    mockApi = withProfile(null, (path, options) => {
      if (options.method === "PUT") return { ...PROFILE, bio: undefined, instagramHandle: undefined };
      if (options.method === "PATCH") {
        if (refuse) throw new ApiError(400, "Check the form.", { bio: "Leave links out of your bio." });
        return PROFILE;
      }
      return undefined;
    });
    await show(<EditProfileRoute />);
    await fireEvent.changeText(await screen.findByLabelText(/^Name/), "Alex Chen");
    await fireEvent.changeText(screen.getByLabelText(/^Bio/), "Here for the bass.");
    await press("checkbox", "I’m 18 or over");
    await press("button", "Save");
    // The error is on the bio, in its name for a screen reader.
    expect(await screen.findByLabelText(/^Bio.*Leave links out of your bio\./)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    refuse = false;
    await press("button", "Save");
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(sent("PUT")).toHaveLength(1);
    expect(sent("PATCH")).toHaveLength(2);
  });

  it("offline: keeps what was typed and says so", async () => {
    mockApi = withProfile(PROFILE, (path, options) => {
      if (options.method === "PATCH") throw new ApiError(0, OFFLINE_MESSAGE);
      return undefined;
    });
    await show(<EditProfileRoute />);
    await fireEvent.changeText(await screen.findByLabelText(/^Name/), "Alexandra");
    await press("button", "Save");
    expect(await screen.findByText(OFFLINE_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/^Name/).props.value).toBe("Alexandra");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("asks before leaving with something typed, by Back or Android's back; untouched, it just goes", async () => {
    type Listener = Parameters<typeof BackHandler.addEventListener>[1];
    const listeners: Listener[] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
      listeners.push(listener);
      return { remove: () => void listeners.splice(listeners.indexOf(listener), 1) };
    });
    mockApi = withProfile(PROFILE);
    await show(<EditProfileRoute />);
    const name = await screen.findByLabelText(/^Name/);
    await press("button", "Back");
    expect(mockBack).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(name, "Someone else");
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
    await press("button", "Back");
    expect(await screen.findByRole("header", { name: "Discard changes?" })).toBeTruthy();
    expect(mockBack).toHaveBeenCalledTimes(1);
    await press("button", "Keep editing");
    await act(async () => expect(listeners.map((listener) => listener({ timeStamp: 0 } as Parameters<Listener>[0]))).toContain(true));
    await fireEvent.press(await screen.findByRole("button", { name: "Discard" }));
    expect(mockBack).toHaveBeenCalledTimes(2);
  });

  it("can't be edited while suspended, or with an unconfirmed email", async () => {
    mockApi = withProfile({ ...PROFILE, suspended: true });
    await show(<EditProfileRoute />);
    expect(await screen.findByText(SUSPENDED_PROFILE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await screen.unmount();
    await show(<EditProfileRoute />, fakeAuth({ ...SIGNED_IN, emailConfirmed: false } as typeof SIGNED_IN));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
  });

  it("couldn't be read: Try again reads it again", async () => {
    let fail = true;
    mockApi = withProfile(PROFILE, (path) => {
      if (path === "/profiles/me" && fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return undefined;
    });
    await show(<EditProfileRoute />);
    expect(await screen.findByRole("header", { name: "Couldn’t load your profile" })).toBeTruthy();
    fail = false;
    await press("button", "Try again");
    expect(await screen.findByLabelText(/^Name/)).toBeTruthy();
  });

  it("takes a username out of what's pasted, counts the bio, and clears a field with null", () => {
    expect(["@alex", "instagram.com/alex/", "https://www.instagram.com/alex?igsh=1", " alex "].map(instagramName)).toEqual(["alex", "alex", "alex", "alex"]);
    expect([bioLabel(""), bioLabel("a".repeat(212))]).toEqual(["Bio · 0 / 200", "Bio · 212 / 200"]);
    expect([instagramLink("@alex"), instagramLink(" ")]).toEqual(["instagram.com/alex", ""]);
    expect(profileChanges(PROFILE, { displayName: "Alex Chen", bio: "", instagramHandle: "@alex", username: "", visible: true })).toEqual({ bio: null });
  });
});

describe("Privacy", () => {
  const DEFAULTS: MemberPrivacy = { showAsGoing: true, showBeenTo: false, openFollows: true };
  const toggle = (title: string) => screen.getByRole("switch", { name: new RegExp(`^${title}`) });

  it("has F6's three switches as the account has them, then Blocked people with how many", async () => {
    mockApi = api((path) => {
      if (path === "/me/privacy") return DEFAULTS;
      if (path === "/blocks") return { items: [{ blockId: BLOCK_ID, displayName: "Sam", createdAt: "2026-11-01T00:00:00.000Z" }] };
      return undefined;
    });
    await show(<PrivacyRoute />);
    await screen.findByRole("switch", { name: /^Show me as going/ });
    expect(PRIVACY_ROWS.map(({ title }) => [title, toggle(title).props.accessibilityState.checked])).toEqual([
      ["Show me as going", true],
      ["Show Been to on my profile", false],
      ["Anyone can follow me", true],
    ]);
    // Off to start with, and it says it's every event before it's turned on.
    expect(screen.getByText(SHOW_BEEN_TO_HELP)).toBeTruthy();
    expect(SHOW_BEEN_TO_HELP).toMatch(/every past event/);
    await fireEvent.press(await screen.findByRole("link", { name: "Blocked people, 1" }));
    expect(mockPush).toHaveBeenLastCalledWith("/settings/blocked");
  });

  it("each saves alone as it's flipped, and goes back with the reason when it doesn't save", async () => {
    let fail = false;
    mockApi = api((path, options) => {
      if (path === "/blocks") return { items: [] };
      if (path !== "/me/privacy") return undefined;
      if (fail) throw new ApiError(500, "Boom");
      return { ...DEFAULTS, ...(options.body as Partial<MemberPrivacy> | undefined) };
    });
    await show(<PrivacyRoute />);
    await fireEvent.press(await screen.findByRole("switch", { name: /^Show me as going/ }));
    expect(sent("PUT")).toEqual([{ path: "/me/privacy", body: { showAsGoing: false } }]);
    await waitFor(() => expect(toggle("Show me as going").props.accessibilityState).toMatchObject({ checked: false, disabled: false }));
    fail = true;
    await fireEvent.press(toggle("Show Been to on my profile"));
    expect(await screen.findByText("Couldn’t change that. Try again.")).toBeTruthy();
    expect(toggle("Show Been to on my profile").props.accessibilityState).toMatchObject({ checked: false });
    expect(announce).toHaveBeenCalledWith("Couldn’t change that. Try again.");
  });

  it("on a server without the switches yet (503) says so, with Blocked people still there", async () => {
    mockApi = api((path) => {
      if (path === "/blocks") return { items: [] };
      if (path === "/me/privacy") throw new ApiError(503, "This isn't available yet. Try again later.", undefined, { code: "member_social_unavailable" });
      return undefined;
    });
    await show(<PrivacyRoute />);
    expect(await screen.findByText("This isn't available yet. Try again later.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Blocked people, 0" })).toBeTruthy();
  });
});

describe("Blocked people", () => {
  const block = { blockId: BLOCK_ID, displayName: "Sam", createdAt: "2026-11-01T00:00:00.000Z" };

  it("lists them, and Unblock takes the row away", async () => {
    mockApi = api((path, options) => (path === "/blocks" && !options.method ? { items: [block, { ...block, blockId: eventId(9), displayName: null }] } : undefined));
    await show(<BlockedRoute />);
    expect(await screen.findByText("Sam")).toBeTruthy();
    expect(screen.getByText(NO_NAME)).toBeTruthy();
    await press("button", "Unblock Sam");
    await waitFor(() => expect(screen.queryByText("Sam")).toBeNull());
    expect(sent("DELETE")).toEqual([{ path: `/blocks/${BLOCK_ID}`, body: undefined }]);
    expect(screen.getByText(NO_NAME)).toBeTruthy();
  });

  it("an unblock that fails keeps the row and says so; nobody blocked, and a failed read, say so", async () => {
    mockApi = api((path, options) => {
      if (options.method === "DELETE") throw new ApiError(500, "Boom");
      return path === "/blocks" ? { items: [block] } : undefined;
    });
    await show(<BlockedRoute />);
    await fireEvent.press(await screen.findByRole("button", { name: "Unblock Sam" }));
    expect(await screen.findByText("Couldn’t unblock them. Try again.")).toBeTruthy();
    expect(screen.getByText("Sam")).toBeTruthy();
    await screen.unmount();

    mockApi = api((path) => (path === "/blocks" ? { items: [] } : undefined));
    await show(<BlockedRoute />);
    expect(await screen.findByRole("header", { name: "Nobody blocked" })).toBeTruthy();
    await screen.unmount();

    mockApi = api((path) => {
      if (path === "/blocks") throw new ApiError(0, OFFLINE_MESSAGE);
      return undefined;
    });
    await show(<BlockedRoute />);
    expect(await screen.findByRole("header", { name: "Couldn’t load the people you’ve blocked" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
  });
});
