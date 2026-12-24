import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { launchImageLibraryAsync } from "expo-image-picker";
import { AccessibilityInfo, Alert, BackHandler, Linking, type AlertButton } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import AccountRoute from "~/app/(fan)/settings/account";
import BlockedRoute from "~/app/(fan)/settings/blocked";
import HelpRoute from "~/app/(fan)/settings/help";
import PrivacyRoute from "~/app/(fan)/settings/privacy";
import EditProfileRoute from "~/app/(fan)/settings/profile";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { NO_NAME } from "~/fan/account/BlockedScreen";
import { EXTRAS_UNAVAILABLE, SHOW_PROFILE, SUSPENDED_PROFILE } from "~/fan/account/EditProfileScreen";
import { NO_MAIL_APP } from "~/fan/account/HelpScreen";
import { CHOICES_NOT_READY, PRIVACY_ROWS } from "~/fan/account/PrivacyScreen";
import { ADD_LINK, TOO_MANY_INTERESTS } from "~/fan/account/ProfileExtrasFields";
import { CHOOSE, imageFailed, PICKER_FAILED, UNREADABLE } from "~/fan/account/ProfileImageButtons";
import { centreCrop } from "~/fan/account/pick-image";
import { ADULT_ERROR, bioLabel, errorsFrom, fieldsOf, instagramLink, instagramName, profileChanges, shownLink } from "~/fan/account/profile-form";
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

jest.mock("expo-image-picker", () => ({ launchImageLibraryAsync: jest.fn() }));
const mockDeleted: string[] = [];
jest.mock("expo-file-system", () => ({
  File: jest.fn((uri: string) => ({ arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer, delete: () => void mockDeleted.push(uri) })),
}));
/** The picked photo's size, what was done to it, and whether it can be read. */
const mockImage = { width: 4000, height: 3000, steps: [] as unknown[], readable: true };
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: (source: unknown, options?: unknown) => {
      if (typeof source === "string") mockImage.steps.push(["read", options]);
      const context = {
        crop: (rect: unknown) => (mockImage.steps.push(["crop", rect]), context),
        resize: (size: unknown) => (mockImage.steps.push(["resize", size]), context),
        renderAsync: async () => {
          if (!mockImage.readable) throw new Error("not an image");
          return { width: mockImage.width, height: mockImage.height, saveAsync: async (options: unknown) => (mockImage.steps.push(["save", options]), { uri: "file:///cache/ImageManipulator/out.jpg" }) };
        },
      };
      return context;
    },
  },
}));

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

  describe("Spotify, links and interests (F2)", () => {
    const FULL: ProfileRecord = {
      ...PROFILE,
      interests: ["live-music", "art"],
      spotifyPath: "user/alexchen",
      spotifyUrl: "https://open.spotify.com/user/alexchen",
      links: [{ url: "https://alex.example.com/", label: "alex.example.com" }],
      hasCover: false,
    };
    const save = () => press("button", "Save");
    const patches = () => sent("PATCH").map((call) => call.body);
    const saves: Route = (path, options) => (path === "/profiles/me" && options.method === "PATCH" ? FULL : undefined);

    it("shows them as they are, and saves only what changed", async () => {
      mockApi = withProfile(FULL, saves);
      await show(<EditProfileRoute />);
      expect((await screen.findByLabelText("Spotify")).props.value).toBe("open.spotify.com/user/alexchen");
      expect(screen.getByLabelText("Link").props.value).toBe("alex.example.com");
      expect(screen.getAllByRole("checkbox").filter((chip) => chip.props.accessibilityState.checked).map((chip) => chip.props.accessibilityLabel)).toEqual(["Live music", "Art"]);
      await press("checkbox", "Art");
      await press("checkbox", "Clubs");
      await save();
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(patches()).toEqual([{ interests: ["live-music", "clubs"] }]);
    });

    it("a sixth interest isn't taken, and says why", async () => {
      mockApi = withProfile(FULL, saves);
      await show(<EditProfileRoute />);
      await screen.findByLabelText("Spotify");
      for (const name of ["Film", "Clubs", "Theatre", "Markets"]) await press("checkbox", name);
      expect(screen.getByText(TOO_MANY_INTERESTS)).toBeTruthy();
      expect(announce).toHaveBeenCalledWith(TOO_MANY_INTERESTS);
      expect(screen.getByRole("checkbox", { name: "Markets" }).props.accessibilityState.checked).toBe(false);
      await press("checkbox", "Film");
      expect(screen.queryByText(TOO_MANY_INTERESTS)).toBeNull();
    });

    it("adds up to three links; the server's error lands on its own field, blanks and all", async () => {
      let refuse = true;
      mockApi = withProfile(FULL, (path, options) => {
        if (path !== "/profiles/me" || options.method !== "PATCH") return undefined;
        if (refuse) throw new ApiError(400, "Check your profile.", { "links.2": "Use a link to the site itself." });
        return FULL;
      });
      await show(<EditProfileRoute />);
      await screen.findByLabelText("Spotify");
      await press("button", ADD_LINK);
      await press("button", ADD_LINK);
      expect(screen.queryByRole("button", { name: ADD_LINK })).toBeNull();
      await fireEvent.changeText(screen.getByLabelText("Link 3"), "bit.ly/x");
      await save();
      expect(patches()).toEqual([{ links: ["alex.example.com", "", "bit.ly/x"] }]);
      expect(await screen.findByLabelText("Link 3. Use a link to the site itself.")).toBeTruthy();
      expect(screen.getByLabelText("Link 2")).toBeTruthy();
      expect(announce).toHaveBeenCalledWith("Use a link to the site itself.");
      expect(mockBack).not.toHaveBeenCalled();
      // Emptied, all of them: cleared.
      refuse = false;
      for (const label of ["Link 1", /^Link 3/]) await fireEvent.changeText(screen.getByLabelText(label), "");
      await fireEvent.changeText(screen.getByLabelText("Spotify"), " ");
      await save();
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(patches()[1]).toEqual({ links: null, spotifyPath: null });
    });

    it("a server without them: not on the page, nor Change cover, and never sent", async () => {
      mockApi = withProfile(PROFILE, saves);
      await show(<EditProfileRoute />);
      await fireEvent.changeText(await screen.findByLabelText("Name"), "Alexandra");
      for (const name of [ADD_LINK, "Change cover"]) expect(screen.queryByRole("button", { name })).toBeNull();
      expect(screen.queryByLabelText("Spotify")).toBeNull();
      expect(screen.queryAllByRole("checkbox")).toEqual([]);
      await save();
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(patches()).toEqual([{ displayName: "Alexandra" }]);
    });

    it("a profile first made on such a server is saved, and says those parts weren't", async () => {
      mockApi = withProfile(null, (path, options) => (path === "/profiles/me" && options.method === "PUT" ? PROFILE : path === "/profiles/me" && options.method === "PATCH" ? PROFILE : undefined));
      await show(<EditProfileRoute />);
      await fireEvent.changeText(await screen.findByLabelText("Name"), "Alex Chen");
      await press("checkbox", "Clubs");
      await press("checkbox", "I’m 18 or over");
      await save();
      expect(await screen.findByText(EXTRAS_UNAVAILABLE)).toBeTruthy();
      expect(screen.queryByRole("checkbox", { name: "Clubs" })).toBeNull();
      for (const body of patches()) expect(body).not.toHaveProperty("interests");
    });

    it("reads links and errors as the form has them", () => {
      expect(["https://a.example/", "https://a.example/b/", "https://a.example/?x=1"].map(shownLink)).toEqual(["a.example", "a.example/b/", "a.example/?x=1"]);
      expect(errorsFrom({ links: "Add up to 3 links." })?.links).toEqual({ 0: "Add up to 3 links." });
      expect(errorsFrom({ elsewhere: "x" })).toBeNull();
      expect(profileChanges(FULL, fieldsOf(FULL))).toEqual({});
    });
  });

  describe("the photo and cover (F2)", () => {
    const WITH = { ...PROFILE, interests: [], links: [], hasCover: false } as ProfileRecord;
    const BOTH = { ...WITH, hasAvatar: true, avatarUrl: `/api/profiles/${PROFILE_ID}/avatar?v=1`, hasCover: true, coverUrl: `/api/profiles/${PROFILE_ID}/cover?v=1`, coverSmallUrl: `/api/profiles/${PROFILE_ID}/cover?v=1&size=small` };
    const pick = jest.mocked(launchImageLibraryAsync);
    const picks = (uri = "file:///cache/ImagePicker/in.heic") => pick.mockResolvedValue({ canceled: false, assets: [{ uri, width: 4000, height: 3000 }] });
    let alert: jest.SpyInstance;
    beforeEach(() => {
      pick.mockReset();
      mockDeleted.length = 0;
      Object.assign(mockImage, { width: 4000, height: 3000, steps: [], readable: true });
      alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    });
    const choose = async (text: string) => {
      const buttons = (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
      await act(async () => buttons.find((button) => button.text === text)?.onPress?.());
    };
    const uploads = () => mockApi.calls.filter((call) => call.options.upload).map((call) => [call.options.method, call.path, call.options.upload?.type, call.options.upload?.bytes.length]);

    it("a cover: cropped to 390 by 192, shrunk, made a JPEG, sent at once, and shown; the copies are deleted", async () => {
      picks();
      mockApi = withProfile(WITH, (path) => (path === "/profiles/me/cover" ? { ...WITH, hasCover: true, coverUrl: BOTH.coverUrl, coverSmallUrl: BOTH.coverSmallUrl } : undefined));
      await show(<EditProfileRoute />);
      await fireEvent.press(await screen.findByRole("button", { name: "Change cover" }));
      await waitFor(() => expect(uploads()).toEqual([["PUT", "/profiles/me/cover", "image/jpeg", 3]]));
      expect(await screen.findByTestId("member-cover", { includeHiddenElements: true })).toBeTruthy();
      // The library only, one image, and nothing about where it was taken. iPhones can only crop a square: not asked to.
      expect(pick).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: "images", allowsEditing: false, exif: false }));
      expect(mockImage.steps).toEqual([
        ["read", { maxWidth: 3200, maxHeight: 3200 }],
        ["crop", { originX: 0, originY: 515, width: 4000, height: 1969 }],
        ["resize", { width: 1560 }],
        ["save", { format: "jpeg", compress: 0.85 }],
      ]);
      expect(mockDeleted).toEqual(["file:///cache/ImagePicker/in.heic", "file:///cache/ImageManipulator/out.jpg"]);
      // Saved apart from the form: nothing is left to save or discard.
      await press("button", "Back");
      expect(mockBack).toHaveBeenCalledTimes(1);
    });

    it("a photo: a square, on the photo's own route; never deletes a file that isn't the picker's copy", async () => {
      picks("file:///var/mobile/Media/DCIM/original.jpg");
      mockApi = withProfile(PROFILE, (path) => (path === "/profiles/me/avatar" ? BOTH : undefined));
      await show(<EditProfileRoute />);
      await fireEvent.press(await screen.findByRole("button", { name: "Add photo" }));
      await waitFor(() => expect(uploads()).toEqual([["PUT", "/profiles/me/avatar", "image/jpeg", 3]]));
      expect(pick).toHaveBeenCalledWith(expect.objectContaining({ allowsEditing: true, aspect: [1, 1] }));
      expect(mockDeleted).toEqual(["file:///cache/ImageManipulator/out.jpg"]);
      expect(await screen.findByRole("button", { name: "Change photo" })).toBeTruthy();
    });

    it("with one already: another, or taking it off", async () => {
      mockApi = withProfile(BOTH);
      await show(<EditProfileRoute />);
      await fireEvent.press(await screen.findByRole("button", { name: "Change cover" }));
      expect(alert).toHaveBeenCalledWith("Cover photo", undefined, expect.any(Array));
      expect(pick).not.toHaveBeenCalled();
      await choose("Remove cover");
      await waitFor(() => expect(sent("DELETE")).toEqual([{ path: "/profiles/me/cover", body: undefined }]));
      expect(screen.queryByTestId("member-cover", { includeHiddenElements: true })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Change photo" }));
      pick.mockResolvedValue({ canceled: true, assets: null });
      await choose(CHOOSE);
      expect(pick).toHaveBeenCalledTimes(1);
      expect(uploads()).toEqual([]);
      await press("button", "Change photo");
      await choose("Remove photo");
      expect(await screen.findByRole("button", { name: "Add photo" })).toBeTruthy();
    });

    it.each([
      ["the server's own words for the file", () => new ApiError(400, "Check it.", { cover: "Use a JPEG, PNG or WebP image." }), "Use a JPEG, PNG or WebP image."],
      ["too many today", () => new ApiError(429, "You've changed your cover a lot today."), "You've changed your cover a lot today."],
      ["no connection", () => new ApiError(0, OFFLINE_MESSAGE), OFFLINE_MESSAGE],
      ["a server error", () => new ApiError(500, "x"), imageFailed("cover")],
    ])("says why it didn't save: %s", async (_, error, words) => {
      picks();
      mockApi = withProfile(WITH, (path) => {
        if (path === "/profiles/me/cover") throw error();
        return undefined;
      });
      await show(<EditProfileRoute />);
      await fireEvent.press(await screen.findByRole("button", { name: "Change cover" }));
      expect(await screen.findByText(words)).toBeTruthy();
      expect(announce).toHaveBeenCalledWith(words);
      expect(screen.getByRole("button", { name: "Change cover" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });

    it("a file that isn't an image, and a picker that won't open, say so and send nothing", async () => {
      picks();
      mockImage.readable = false;
      mockApi = withProfile(WITH);
      await show(<EditProfileRoute />);
      await fireEvent.press(await screen.findByRole("button", { name: "Change cover" }));
      expect(await screen.findByText(UNREADABLE)).toBeTruthy();
      pick.mockRejectedValue(new Error("no picker"));
      await press("button", "Change cover");
      expect(await screen.findByText(PICKER_FAILED)).toBeTruthy();
      expect(uploads()).toEqual([]);
    });

    it("crops the middle, whole pixels, inside the image", () => {
      expect(centreCrop(3000, 4000, [390, 192])).toEqual({ originX: 0, originY: 1261, width: 3000, height: 1477 });
      expect(centreCrop(4000, 1000, [390, 192])).toEqual({ originX: 984, originY: 0, width: 2031, height: 1000 });
      expect(centreCrop(1, 1, [390, 192])).toEqual({ originX: 0, originY: 0, width: 1, height: 1 });
    });
  });

  it("takes a username out of what's pasted, counts the bio, and clears a field with null", () => {
    expect(["@alex", "instagram.com/alex/", "https://www.instagram.com/alex?igsh=1", " alex "].map(instagramName)).toEqual(["alex", "alex", "alex", "alex"]);
    expect([bioLabel(""), bioLabel("a".repeat(212))]).toEqual(["Bio · 0 / 200", "Bio · 212 / 200"]);
    expect([instagramLink("@alex"), instagramLink(" ")]).toEqual(["instagram.com/alex", ""]);
    expect(profileChanges(PROFILE, { ...fieldsOf(PROFILE), displayName: "Alex Chen", bio: "", instagramHandle: "@alex", username: "", visible: true })).toEqual({ bio: null });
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
    // F6's words, as they are.
    expect(screen.getByText("Off: only you can see the events you went to.")).toBeTruthy();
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
    await fireEvent.press(toggle("Anyone can follow me"));
    expect(await screen.findByText("Couldn’t change that. Try again.")).toBeTruthy();
    expect(toggle("Anyone can follow me").props.accessibilityState).toMatchObject({ checked: true });
    expect(announce).toHaveBeenCalledWith("Couldn’t change that. Try again.");
  });

  describe("Show Been to", () => {
    const BEEN_TO = "Show Been to on my profile";
    let fail: boolean;
    const open = async (showBeenTo: boolean) => {
      let settings = { ...DEFAULTS, showBeenTo };
      mockApi = api((path, options) => {
        if (path === "/blocks") return { items: [] };
        if (path !== "/me/privacy") return undefined;
        if (options.method && fail) throw new ApiError(500, "Boom");
        settings = { ...settings, ...(options.body as Partial<MemberPrivacy> | undefined) };
        return settings;
      });
      await show(<PrivacyRoute />);
      await fireEvent.press(await screen.findByRole("switch", { name: new RegExp(`^${BEEN_TO}`) }));
    };
    const asked = () => screen.queryByRole("header", { name: "Show Been to?" });
    const checked = () => toggle(BEEN_TO).props.accessibilityState.checked;
    beforeEach(() => {
      fail = false;
    });

    it("turning it on asks first, then saves it", async () => {
      await open(false);
      expect(asked()).toBeTruthy();
      expect(screen.getByText("People who can see your profile will see past events where your ticket was scanned, even ones where you didn’t show yourself as going.")).toBeTruthy();
      expect(sent("PUT")).toEqual([]);
      await press("button", "Show");
      await waitFor(() => expect(checked()).toBe(true));
      expect(asked()).toBeNull();
      expect(sent("PUT")).toEqual([{ path: "/me/privacy", body: { showBeenTo: true } }]);
    });

    it("Cancel leaves it off and sends nothing", async () => {
      await open(false);
      // The button; the dimmed page behind says Cancel too.
      await fireEvent.press(within(screen.getByTestId("dialog-sheet")).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(asked()).toBeNull());
      expect(checked()).toBe(false);
      expect(sent("PUT")).toEqual([]);
    });

    it("turning it off never asks", async () => {
      await open(true);
      expect(asked()).toBeNull();
      await waitFor(() => expect(checked()).toBe(false));
      expect(sent("PUT")).toEqual([{ path: "/me/privacy", body: { showBeenTo: false } }]);
    });

    it("a save that fails puts it back off, with why", async () => {
      fail = true;
      await open(false);
      await press("button", "Show");
      expect(await screen.findByText("Couldn’t change that. Try again.")).toBeTruthy();
      expect(announce).toHaveBeenCalledWith("Couldn’t change that. Try again.");
      expect(asked()).toBeNull();
      expect(checked()).toBe(false);
    });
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

describe("Privacy on a server from before its choices", () => {
  it("says they aren't ready, with Blocked people still there; Try again reads them again (a page in the way looks the same)", async () => {
    let missing = true;
    mockApi = api((path) => {
      if (path === "/blocks") return { items: [] };
      if (path === "/me/privacy" && missing) throw new ApiError(404, "No such page.", undefined, undefined, null, true);
      return undefined;
    });
    await show(<PrivacyRoute />);
    expect(await screen.findByRole("header", { name: CHOICES_NOT_READY.title })).toBeTruthy();
    expect(screen.queryByText("No such page.")).toBeNull();
    expect(await screen.findByRole("link", { name: "Blocked people, 0" })).toBeTruthy();
    missing = false;
    const reads = mockApi.calls.filter((call) => call.path === "/me/privacy").length;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("header", { name: CHOICES_NOT_READY.title })).toBeNull());
    expect(mockApi.calls.filter((call) => call.path === "/me/privacy")).toHaveLength(reads + 1);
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
