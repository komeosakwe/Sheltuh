import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { AccessibilityInfo, Linking } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import FollowersRoute from "~/app/(fan)/people/followers";
import PersonRoute from "~/app/(fan)/people/[profileId]";
import ReportRoute from "~/app/(fan)/people/report";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { blockBody } from "~/fan/people/MemberMenu";
import { isMemberPhotoPath } from "~/fan/people/MemberPhoto";
import { peopleStore } from "~/fan/people/people-store";
import { LINK_FAILED_MESSAGE } from "~/fan/open-link";
import { EMAIL_INSTEAD, EMAIL_REPORT, NO_MAIL_APP, REASON_ERROR } from "~/fan/people/ReportScreen";
import { WhosGoingSheet } from "~/fan/people/WhosGoingSheet";
import type { FollowMember, GoingAttendee, MemberFollow, MemberProfile, MemberSocialCounts } from "~/shared";
import { eventId, fakeApi, publicEvent } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN } from "./member-harness";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockClose = jest.fn();
let mockParams: Record<string, string> = {};
const mockFocus: { current: (() => void) | null } = { current: null };
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  // Called through (the mocks above aren't there yet when this runs).
  const router = { push: (href: unknown) => mockPush(href), navigate: jest.fn(), back: () => mockBack(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
  return {
    useIsFocused: () => true,
    useRouter: () => router,
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (effect: () => void) =>
      useEffect(() => {
        mockFocus.current = effect;
        effect();
      }, [effect]),
  };
});

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const SAM_ID = "22222222-2222-4222-8222-222222222222";
const ME = { displayName: "Alex", hasAvatar: false, suspended: false };
const sam: GoingAttendee = { attendeeId: eventId(101), displayName: "Sam Lee", isYou: false, profileId: SAM_ID };
const kim: GoingAttendee = { attendeeId: eventId(102), displayName: "Kim", isYou: false };
const PROFILE: MemberProfile = {
  profileId: SAM_ID,
  displayName: "Sam Lee",
  username: "samlee",
  bio: "Gigs and zine fairs.",
  instagramHandle: "samlee",
  instagramUrl: "https://www.instagram.com/samlee/",
  hasAvatar: false,
  isYou: false,
  upcomingEvents: [publicEvent(1, { title: "Here & Now", startsAt: "2030-11-14T06:00:00.000Z", endsAt: "2030-11-14T10:00:00.000Z" })],
  canMessage: false,
};

type Route = (path: string, options: RequestOptions) => unknown;
function api(route: Route) {
  return fakeApi((path, options) => {
    const answer = route(path, options);
    if (answer !== undefined) return answer;
    if (path === "/profiles/me") return ME;
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
}
const LIST = `/events/${eventId(1)}/going/attendees`;
const show = (element: React.ReactElement, auth: AuthContextValue = fakeAuth(SIGNED_IN)) => render(<FanProviders auth={auth}>{element}</FanProviders>);
const list = (auth?: AuthContextValue) => {
  return show(<WhosGoingSheet visible eventId={eventId(1)} count={null} onClose={mockClose} />, auth);
};
const person = (auth?: AuthContextValue) => {
  mockParams = { profileId: SAM_ID };
  return show(<PersonRoute />, auth);
};
const sent = () => mockApi.calls.filter((call) => call.options.method).map((call) => [call.options.method, call.path, call.options.body]);

let announce: jest.SpyInstance;
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockClose.mockClear();
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("Who's going", () => {
  it("shows a face for each person: a tap opens a visible profile", async () => {
    mockApi = api((path) => (path === LIST ? { items: [sam, kim] } : undefined));
    await list();
    expect((await screen.findByRole("button", { name: "Kim" })).props.accessibilityHint).toBe("Their profile is hidden. Opens Report and Block");
    await fireEvent.press(screen.getByRole("link", { name: "Sam Lee" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/people/[profileId]", params: { profileId: SAM_ID } });
  });

  it("someone with a hidden profile can still be blocked, after a question, and leaves the list", async () => {
    mockApi = api((path, options) => {
      if (path === LIST) return { items: [sam, kim] };
      if (path === "/blocks" && options.method === "POST") return { blockId: eventId(9), createdAt: "2026-11-01T00:00:00Z" };
      return undefined;
    });
    await list();
    await fireEvent.press(await screen.findByRole("button", { name: "Kim" }));
    await fireEvent.press(await screen.findByRole("button", { name: /^Block (?!.*\?)/ }));
    expect(screen.getByRole("header", { name: "Block Kim?" })).toBeTruthy();
    expect(screen.getByText(blockBody("Kim"))).toBeTruthy();
    expect(sent()).toEqual([]);
    await fireEvent.press(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Kim" })).toBeNull());
    expect(sent()).toEqual([["POST", "/blocks", { attendeeId: kim.attendeeId }]]);
    expect(screen.getByRole("link", { name: "Sam Lee" })).toBeTruthy();
  });

  it("a block that fails says so and keeps them", async () => {
    mockApi = api((path) => {
      if (path === LIST) return { items: [kim] };
      if (path === "/blocks") throw new ApiError(500, "Boom");
      return undefined;
    });
    await list();
    await fireEvent.press(await screen.findByRole("button", { name: "Kim" }));
    await fireEvent.press(await screen.findByRole("button", { name: /^Block (?!.*\?)/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Block" }));
    expect(await screen.findByText("Couldn’t block them. Try again.")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Couldn’t block them. Try again.");
  });

  it("closes for what a face opens (which would be under it), and reads again on the way back", async () => {
    mockApi = api((path) => (path === LIST ? { items: [sam] } : undefined));
    await list();
    const reads = () => mockApi.calls.filter((call) => call.path === LIST).length;
    await fireEvent.press(await screen.findByRole("link", { name: "Sam Lee" }));
    expect(screen.queryByRole("link", { name: "Sam Lee" })).toBeNull();
    // Still open as far as the page knows: it's there again once this screen is back.
    expect(mockClose).not.toHaveBeenCalled();
    // The sheet slides away (11 B) while the face's page opens over it.
    await waitFor(() => expect(screen.queryByTestId("sheet-panel", { includeHiddenElements: true })).toBeNull());
    await act(async () => mockFocus.current?.());
    expect(await screen.findByRole("link", { name: "Sam Lee" })).toBeTruthy();
    expect(reads()).toBe(2);
  });

  it("needs a profile and a confirmed email, and reads no names without them (signed out, the page asks for a sign-in instead)", async () => {
    mockApi = api((path) => {
      if (path === "/profiles/me") throw new ApiError(404, "Not found.");
      return undefined;
    });
    await list();
    await fireEvent.press(await screen.findByRole("button", { name: "Make a profile" }));
    expect(mockPush).toHaveBeenCalledWith("/settings/profile");
    await screen.unmount();
    await list(fakeAuth({ ...SIGNED_IN, emailConfirmed: false } as typeof SIGNED_IN));
    expect(await screen.findByRole("button", { name: "Send code" })).toBeTruthy();
    expect(mockApi.calls.some((call) => call.path === LIST)).toBe(false);
  });

  it("empty and failed reads say so", async () => {
    let fail = true;
    mockApi = api((path) => {
      if (path !== LIST) return undefined;
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return { items: [] };
    });
    await list();
    expect(await screen.findByRole("header", { name: "Couldn’t load who’s going" })).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("header", { name: "Nobody to show yet" })).toBeTruthy();
  });
});

describe("a member's profile", () => {
  it("shows them and what they're going to, and their events open", async () => {
    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? PROFILE : undefined));
    await person();
    expect(await screen.findByRole("header", { name: "Sam Lee" })).toBeTruthy();
    expect(screen.getByText("Gigs and zine fairs.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "@samlee on Instagram" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("link", { name: /^Here & Now, / }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "event-1" } });
  });

  it("Block, once confirmed, goes back; Report opens its page about them", async () => {
    mockApi = api((path, options) => {
      if (path === `/profiles/${SAM_ID}`) return PROFILE;
      if (path === "/blocks" && options.method === "POST") return { blockId: eventId(9), createdAt: "2026-11-01T00:00:00Z" };
      return undefined;
    });
    await person();
    const more = await screen.findByRole("button", { name: "More about Sam Lee" });
    await fireEvent.press(more);
    await fireEvent.press(await screen.findByRole("link", { name: /^Report/ }));
    expect(mockPush).toHaveBeenCalledWith("/people/report");
    expect(peopleStore.subject()).toEqual({ target: { profileId: SAM_ID }, name: "Sam Lee" });
    await fireEvent.press(more);
    await fireEvent.press(await screen.findByRole("button", { name: /^Block (?!.*\?)/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([["POST", "/blocks", { profileId: SAM_ID }]]);
  });

  it("on a server from before Been to, has no Been to tab (it can't say whether they hide it)", async () => {
    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? PROFILE : undefined));
    await person();
    expect(await screen.findByRole("tab", { name: /^Going/ })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /^Been to/ })).toBeNull();
    expect(screen.queryByText("Sam keeps this private")).toBeNull();
  });

  const followed = (follow: MemberFollow, more: Partial<MemberProfile> = {}): MemberProfile => ({ ...PROFILE, followerCount: 46, follow, ...more });

  it("Follow (U1) follows, moves their number, and Following asks before unfollowing", async () => {
    mockApi = api((path, options) => {
      if (path === `/profiles/${SAM_ID}`) return followed({ status: "none", followsYou: false });
      if (path === `/profiles/${SAM_ID}/follow`) return options.method === "DELETE" ? null : { status: "following", followsYou: false };
      return undefined;
    });
    await person();
    expect(await screen.findByLabelText("46 followers")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Follow Sam Lee" }));
    expect(await screen.findByRole("button", { name: "Following Sam Lee" })).toBeTruthy();
    expect(screen.getByLabelText("47 followers")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Following Sam Lee" }));
    expect(await screen.findByRole("header", { name: "Unfollow Sam?" })).toBeTruthy();
    expect(sent()).toHaveLength(1);
    await fireEvent.press(screen.getByRole("button", { name: "Unfollow" }));
    expect(await screen.findByRole("button", { name: "Follow Sam Lee" })).toBeTruthy();
    expect(screen.getByLabelText("46 followers")).toBeTruthy();
    expect(sent().map(([method, path]) => [method, path])).toEqual([["POST", `/profiles/${SAM_ID}/follow`], ["DELETE", `/profiles/${SAM_ID}/follow`]]);
  });

  it("someone who approves their followers: Requested, which a tap takes back", async () => {
    mockApi = api((path, options) => {
      if (path === `/profiles/${SAM_ID}`) return followed({ status: "none", followsYou: true });
      if (path === `/profiles/${SAM_ID}/follow`) return options.method === "DELETE" ? null : { status: "requested", followsYou: true };
      return undefined;
    });
    await person();
    await fireEvent.press(await screen.findByRole("button", { name: "Follow back Sam Lee" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Requested Sam Lee" }));
    expect(await screen.findByRole("button", { name: "Follow back Sam Lee" })).toBeTruthy();
    // Asking isn't following.
    expect(screen.getByLabelText("46 followers")).toBeTruthy();
  });

  it.each([
    ["no_profile", "Make a profile before you follow people.", true],
    ["profile_hidden", "Show your profile to other members before you follow people.", true],
    ["follow_limit", "You're following 1000 people, the most there can be. Unfollow some first.", false],
  ])("a refused follow (409 %s) says why, with the way on when there is one", async (code, message, leads) => {
    mockApi = api((path) => {
      if (path === `/profiles/${SAM_ID}`) return followed({ status: "none", followsYou: false });
      if (path === `/profiles/${SAM_ID}/follow`) throw new ApiError(409, message, undefined, { code });
      return undefined;
    });
    await person();
    await fireEvent.press(await screen.findByRole("button", { name: "Follow Sam Lee" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(message);
    expect(Boolean(screen.queryByRole("link", { name: "Edit profile" }))).toBe(leads);
    expect(screen.getByRole("button", { name: "Follow Sam Lee" })).toBeTruthy();
  });

  it("a server without follows yet (503) says so; one that doesn't send them has no Follow", async () => {
    mockApi = api((path) => {
      if (path === `/profiles/${SAM_ID}`) return followed({ status: "none", followsYou: false });
      if (path === `/profiles/${SAM_ID}/follow`) throw new ApiError(503, "This isn't available yet. Try again later.", undefined, { code: "member_social_unavailable" });
      return undefined;
    });
    await person();
    await fireEvent.press(await screen.findByRole("button", { name: "Follow Sam Lee" }));
    expect(await screen.findByText("This isn't available yet. Try again later.")).toBeTruthy();
    await screen.unmount();
    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? PROFILE : undefined));
    await person();
    await screen.findByRole("header", { name: "Sam Lee" });
    expect(screen.queryByRole("button", { name: /^Follow/ })).toBeNull();
  });

  it("Been to lists where they've been, only when they show it (U1); private plans say so (U2)", async () => {
    mockApi = api((path) => {
      if (path === `/profiles/${SAM_ID}`) return followed({ status: "none", followsYou: false }, { beenToCount: 18 });
      if (path === `/profiles/${SAM_ID}/been-to`) return { items: [publicEvent(3, { title: "Open Studio", startsAt: "2025-10-10T06:00:00.000Z", endsAt: "2025-10-10T10:00:00.000Z" })] };
      return undefined;
    });
    await person();
    expect(await screen.findByLabelText("18 been to")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Going · 1" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "Been to · 18" }));
    expect(await screen.findByRole("link", { name: /^Open Studio, / })).toBeTruthy();
    await screen.unmount();

    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? followed({ status: "none", followsYou: false }, { goingHidden: true, upcomingEvents: [] }) : undefined));
    await person();
    expect(await screen.findByRole("header", { name: "Sam keeps this private" })).toBeTruthy();
    expect(screen.queryByLabelText(/been to$/)).toBeNull();
    await fireEvent.press(screen.getByRole("tab", { name: "Been to" }));
    expect(screen.getByRole("header", { name: "Sam keeps this private" })).toBeTruthy();
    expect(mockApi.calls.some((call) => call.path.endsWith("/been-to"))).toBe(false);
  });

  it("a follower can be taken off from their ⋯ menu; nobody else has the row", async () => {
    mockApi = api((path, options) => {
      if (path === `/profiles/${SAM_ID}`) return followed({ status: "following", followsYou: true });
      if (path === `/me/followers/${SAM_ID}` && options.method === "DELETE") return null;
      return undefined;
    });
    await person();
    await fireEvent.press(await screen.findByRole("button", { name: "More about Sam Lee" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Remove follower" }));
    await waitFor(() => expect(sent()).toEqual([["DELETE", `/me/followers/${SAM_ID}`, undefined]]));
    await fireEvent.press(screen.getByRole("button", { name: "More about Sam Lee" }));
    expect(await screen.findByRole("link", { name: "Report Sam" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove follower" })).toBeNull();
  });

  it("your own has no menu, and leads to Edit profile", async () => {
    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? { ...PROFILE, isYou: true } : undefined));
    await person();
    await fireEvent.press(await screen.findByRole("link", { name: "Edit profile" }));
    expect(mockPush).toHaveBeenCalledWith("/settings/profile");
    expect(screen.queryByRole("button", { name: /^More about/ })).toBeNull();
  });

  it("hidden, removed or blocked: not available; a failed read can be tried again", async () => {
    let error = new ApiError(404, "Not found.");
    mockApi = api((path) => {
      if (path === `/profiles/${SAM_ID}`) throw error;
      return undefined;
    });
    await person();
    expect(await screen.findByRole("header", { name: "This profile isn’t available" })).toBeTruthy();
    await screen.unmount();
    error = new ApiError(0, OFFLINE_MESSAGE);
    await person();
    expect(await screen.findByRole("header", { name: "Couldn’t load this profile" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("only a member photo's own path is ever asked for with the account's token", () => {
    expect(["/api/profiles/x/avatar?v=1", "/api/events/x/image", "https://elsewhere.example/api/profiles/x", undefined].map(isMemberPhotoPath)).toEqual([true, false, false, false]);
  });
});

describe("followers and following (F4)", () => {
  const COUNTS: MemberSocialCounts = { beenToCount: 0, followerCount: 1, followingCount: 1, followRequestCount: 0 };
  const member = (n: number, displayName: string, follow: MemberFollow): FollowMember => ({ profileId: `22222222-2222-4222-8222-22222222222${n}`, displayName, username: displayName.toLowerCase(), hasAvatar: false, follow });
  const mia = member(3, "Mia", { status: "none", followsYou: true });
  const lists = (route: Route, counts = COUNTS) =>
    api((path, options) => {
      const answer = route(path, options);
      if (answer !== undefined) return answer;
      if (path === "/me") return { username: "alex.chen", upcomingCount: 0 };
      if (path === "/me/social") return counts;
      if (path === "/me/followers") return { items: [mia] };
      return undefined;
    });
  const open = (tab?: string) => {
    mockParams = tab ? { tab } : {};
    return show(<FollowersRoute />);
  };

  it("on a server from before member follows, says so instead of failing; Try again reads it again (a page in the way looks the same)", async () => {
    let missing = true;
    mockApi = lists((path) => {
      if (missing && (path === "/me/followers" || path === "/me/social")) throw new ApiError(404, "No such page.", undefined, undefined, null, true);
      return undefined;
    });
    await open();
    expect(await screen.findByRole("header", { name: "Following people isn’t ready yet" })).toBeTruthy();
    expect(screen.queryByText("No such page.")).toBeNull();
    missing = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("header", { name: "Following people isn’t ready yet" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("lists the followers with Follow back, a row opens their profile, and Following is its own list", async () => {
    mockApi = lists((path) => {
      if (path === `/profiles/${mia.profileId}/follow`) return { status: "following", followsYou: true };
      if (path === "/me/following/members") return { items: [member(4, "Jordan", { status: "following", followsYou: false })] };
      return undefined;
    });
    await open();
    expect(await screen.findByRole("header", { name: "alex.chen" })).toBeTruthy();
    expect(await screen.findByRole("tab", { name: "Followers · 1" })).toBeTruthy();
    await fireEvent.press(await screen.findByRole("link", { name: "Mia, mia" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/people/[profileId]", params: { profileId: mia.profileId } });
    await fireEvent.press(screen.getByRole("button", { name: "Follow back Mia" }));
    expect(await screen.findByRole("button", { name: "Following Mia" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "Following · 1" }));
    expect(await screen.findByRole("link", { name: "Jordan, jordan" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Mia, mia" })).toBeNull();
  });

  it("people waiting for a yes are over the followers: Approve and Decline each answer one", async () => {
    let counts = { ...COUNTS, followRequestCount: 2 };
    const theo = member(5, "Theo", { status: "none", followsYou: false });
    const ines = member(6, "Ines", { status: "none", followsYou: false });
    mockApi = lists((path, options) => {
      if (path === "/me/social") return counts;
      if (path === "/me/follow-requests") return { items: [theo, ines] };
      if (path.startsWith("/me/follow-requests/")) {
        counts = { ...counts, followRequestCount: counts.followRequestCount - 1 };
        return options.method === "DELETE" ? null : { status: "none", followsYou: true };
      }
      return undefined;
    });
    await open();
    expect(await screen.findByRole("header", { name: "Want to follow you · 2" })).toBeTruthy();
    await fireEvent.press(await screen.findByRole("button", { name: "Approve Theo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve Theo" })).toBeNull());
    await fireEvent.press(screen.getByRole("button", { name: "Decline Ines" }));
    await waitFor(() => expect(screen.queryByRole("header", { name: /^Want to follow you/ })).toBeNull());
    expect(sent().map(([method, path]) => [method, path])).toEqual([["PUT", `/me/follow-requests/${theo.profileId}`], ["DELETE", `/me/follow-requests/${ines.profileId}`]]);
  });

  describe("Decline all", () => {
    const theo = member(5, "Theo", { status: "none", followsYou: false });
    const ines = member(6, "Ines", { status: "none", followsYou: false });
    /** `waiting` people; DELETE on the whole list answers with `decline`. */
    const waiting = (count: () => number, decline: () => null = () => null) =>
      lists((path, options) => {
        if (path === "/me/social") return { ...COUNTS, followRequestCount: count() };
        if (path === "/me/follow-requests") return options.method === "DELETE" ? decline() : { items: [theo, ines].slice(0, count()) };
        return undefined;
      });
    const ask = async () => {
      await fireEvent.press(await screen.findByRole("button", { name: "Decline all" }));
      expect(await screen.findByRole("header", { name: "Decline all 2 requests?" })).toBeTruthy();
    };
    const confirm = () => fireEvent.press(within(screen.getByTestId("dialog-sheet")).getByRole("button", { name: "Decline all" }));

    it("asks first; Cancel changes nothing; then everyone waiting is gone", async () => {
      let left = 2;
      mockApi = waiting(() => left, () => ((left = 0), null));
      await open();
      await ask();
      await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("header", { name: "Decline all 2 requests?" })).toBeNull());
      expect(sent()).toEqual([]);
      await ask();
      await confirm();
      await waitFor(() => expect(screen.queryByRole("header", { name: /^Want to follow you/ })).toBeNull());
      expect(sent()).toEqual([["DELETE", "/me/follow-requests", undefined]]);
      expect(screen.getByRole("link", { name: "Mia, mia" })).toBeTruthy();
    });

    it("isn't there for one person", async () => {
      mockApi = waiting(() => 1);
      await open();
      expect(await screen.findByRole("button", { name: "Decline Theo" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Decline all" })).toBeNull();
    });

    it("a failure says why in the question, keeps everyone, and can be tried again", async () => {
      const errors = [new ApiError(500, "x"), new ApiError(0, OFFLINE_MESSAGE)];
      mockApi = waiting(() => 2, () => {
        throw errors.shift();
      });
      await open();
      await ask();
      for (const words of ["Couldn’t do that. Try again.", OFFLINE_MESSAGE]) {
        await confirm();
        expect(await screen.findByText(words)).toBeTruthy();
        expect(announce).toHaveBeenLastCalledWith(words);
      }
      await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
      expect(await screen.findByRole("button", { name: "Decline Theo" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Decline Ines" })).toBeTruthy();
    });
  });

  it("someone with too many requests waiting: the server's words, and no time to try again", async () => {
    const full = "They can't take any more follow requests right now.";
    mockApi = lists((path, options) => {
      if (path === `/profiles/${mia.profileId}/follow` && options.method === "POST") throw new ApiError(429, full, undefined, { code: "requests_full" });
      return undefined;
    });
    await open();
    await fireEvent.press(await screen.findByRole("button", { name: "Follow back Mia" }));
    expect(await screen.findByText(full)).toBeTruthy();
    expect(screen.queryByText(/try again/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Follow back Mia" })).toBeEnabled();
  });

  it("a request taken back meanwhile goes, saying so; a failed answer stays with why", async () => {
    let status = 500;
    const theo = member(5, "Theo", { status: "none", followsYou: false });
    mockApi = lists((path) => {
      if (path === "/me/social") return { ...COUNTS, followRequestCount: 1 };
      if (path === "/me/follow-requests") return { items: [theo] };
      if (path.startsWith("/me/follow-requests/")) throw new ApiError(status, "Request not found.");
      return undefined;
    });
    await open();
    await fireEvent.press(await screen.findByRole("button", { name: "Approve Theo" }));
    expect(await screen.findByText("Couldn’t do that. Try again.")).toBeTruthy();
    status = 404;
    await fireEvent.press(screen.getByRole("button", { name: "Approve Theo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve Theo" })).toBeNull());
    expect(announce).toHaveBeenLastCalledWith("Theo took their request back.");
  });

  it("empty lists say so, and a failed one can be tried again", async () => {
    let fail = true;
    mockApi = lists((path) => {
      if (path === "/me/followers" && fail) throw new ApiError(503, "This isn't available yet. Try again later.", undefined, { code: "member_social_unavailable" });
      if (path === "/me/followers" || path === "/me/following/members") return { items: [] };
      return undefined;
    });
    await open();
    expect(await screen.findByText("This isn't available yet. Try again later.")).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("header", { name: "No followers yet" })).toBeTruthy();
    await screen.unmount();
    await open("following");
    expect(await screen.findByRole("header", { name: "Not following anyone yet" })).toBeTruthy();
  });
});

describe("reporting an event (H9, H10)", () => {
  const EVENT = { eventId: eventId(1), slug: "here-and-now", title: "Here & Now" };
  const send = async (reason: string, details = "") => {
    await fireEvent.press(screen.getByRole("radio", { name: reason }));
    if (details) await fireEvent.changeText(screen.getByLabelText(/^Tell us more/), details);
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
  };

  it("names the event, offers the event's reasons, sends one, and says the host won't see who", async () => {
    peopleStore.reportOn({ event: EVENT });
    mockApi = api((path) => (path === "/reports" ? { reportId: eventId(5) } : undefined));
    await show(<ReportRoute />);
    expect(screen.getByRole("header", { name: "Report this event" })).toBeTruthy();
    expect(screen.getByText("Here & Now")).toBeTruthy();
    expect(screen.getAllByRole("radio").map((radio) => radio.props.accessibilityLabel)).toEqual([
      "It didn’t happen", "It wasn’t as described", "Safety concern", "Scam or fraud", "Offensive content", "Something else",
    ]);
    await send("It wasn’t as described", " The venue changed. ");
    expect(await screen.findByRole("header", { name: "Thanks for telling us" })).toBeTruthy();
    expect(screen.getByText("The Sheltüh team reviews every report within 2 days. The host won’t see your name.")).toBeTruthy();
    expect(sent()).toEqual([["POST", "/reports", { eventId: eventId(1), reason: "not_as_described", details: "The venue changed." }]]);
  });

  it("from a ticket whose event wasn't read: finds the event by its slug first", async () => {
    peopleStore.reportOn({ event: { slug: EVENT.slug, title: EVENT.title } });
    mockApi = api((path) => (path === "/reports" ? { reportId: eventId(5) } : path === "/events/slug/here-and-now" ? publicEvent(1) : undefined));
    await show(<ReportRoute />);
    await send("Safety concern");
    expect(await screen.findByRole("header", { name: "Thanks for telling us" })).toBeTruthy();
    expect(sent()).toEqual([["POST", "/reports", { eventId: eventId(1), reason: "safety" }]]);
  });

  it.each([
    ["a server that doesn't take them yet", new ApiError(503, "This isn't available yet.", undefined, { code: "profile_extras_unavailable" })],
    ["a server from before event reports (it asks who the report is about)", new ApiError(400, "Check the highlighted fields.", { conversationId: "Give exactly one of conversationId, attendeeId or profileId." })],
    ["an event that's off the site", new ApiError(404, "We couldn't find that event.")],
  ])("%s: the same report goes by email instead", async (_, error) => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no mail app"));
    peopleStore.reportOn({ event: EVENT });
    mockApi = api((path) => {
      if (path === "/reports") throw error;
      return undefined;
    });
    await show(<ReportRoute />);
    await send("Scam or fraud", "Nobody was there.");
    expect(await screen.findByText(EMAIL_INSTEAD)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send report" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REPORT }));
    const mail = decodeURIComponent(String(openURL.mock.calls[0]?.[0]));
    expect(mail).toMatch(/^mailto:/);
    for (const part of ["Here & Now", "/events/here-and-now", "Scam or fraud", "Nobody was there."]) expect(mail).toContain(part);
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REPORT }));
    expect(await screen.findByText(NO_MAIL_APP)).toBeTruthy();
    openURL.mockRestore();
  });

  it("the host's own event, too many, and no connection say why, and it can be sent again", async () => {
    const errors = [new ApiError(400, "You can't report your own event."), new ApiError(429, "Too many reports."), new ApiError(0, OFFLINE_MESSAGE), new ApiError(500, "x")];
    peopleStore.reportOn({ event: EVENT });
    mockApi = api((path) => {
      if (path === "/reports") throw errors.shift();
      return undefined;
    });
    await show(<ReportRoute />);
    for (const words of ["You can't report your own event.", "Too many reports.", OFFLINE_MESSAGE, "Couldn’t send your report. Try again."]) {
      await send("Something else");
      expect(await screen.findByText(words)).toBeTruthy();
      expect(screen.queryByRole("button", { name: EMAIL_REPORT })).toBeNull();
    }
  });
});

it.each([
  ["an event", { event: { eventId: eventId(1), slug: "here-and-now", title: "Here & Now" } }, "Safety concern"],
  ["a person", { target: { profileId: SAM_ID }, name: "Sam Lee" }, "Spam or a scam"],
])("the day's limit on a report about %s: says so, and keeps the reason and what was typed", async (_, subject, reason) => {
  const limit = "You've sent a lot of reports today. Try again tomorrow.";
  let full = true;
  peopleStore.reportOn(subject);
  mockApi = api((path) => {
    if (path !== "/reports") return undefined;
    if (full) throw new ApiError(429, limit);
    return { reportId: eventId(5) };
  });
  await show(<ReportRoute />);
  await fireEvent.press(screen.getByRole("radio", { name: reason }));
  await fireEvent.changeText(screen.getByLabelText(/^Tell us more/), "It happened twice.");
  await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
  expect(await screen.findByText(limit)).toBeTruthy();
  expect(screen.getByRole("radio", { name: reason }).props.accessibilityState.checked).toBe(true);
  expect(screen.getByLabelText(/^Tell us more/).props.value).toBe("It happened twice.");
  // The same report can go as it is, later.
  full = false;
  await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
  expect(await screen.findByRole("header", { name: "Thanks for telling us" })).toBeTruthy();
});

describe("covers, links and interests on a profile", () => {
  const FULL = {
    ...PROFILE,
    hasCover: true,
    coverUrl: `/api/profiles/${SAM_ID}/cover?v=1`,
    coverSmallUrl: `/api/profiles/${SAM_ID}/cover?v=1&size=small`,
    interests: ["live-music", "art", "not-known-here"],
    spotifyPath: "user/sam",
    spotifyUrl: "https://open.spotify.com/user/sam",
    links: [{ url: "https://sam.example.com/zines", label: "sam.example.com" }],
  };
  const showSam = async (profile: unknown) => {
    mockParams = { profileId: SAM_ID };
    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? profile : undefined));
    await show(<PersonRoute />);
    await screen.findByRole("header", { name: "Sam Lee" });
  };

  it("shows them, the cover read with the account's token, and opens links outside the app", async () => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await showSam(FULL);
    expect(screen.getByLabelText("Interests: Live music, Art")).toBeTruthy();
    const cover = await screen.findByTestId("member-cover", { includeHiddenElements: true });
    const image = cover.queryAll((node) => node.props.source !== undefined)[0];
    expect(JSON.stringify(image?.props.source)).toContain(`/api/profiles/${SAM_ID}/cover?v=1`);
    expect(JSON.stringify(image?.props.source)).toContain("Bearer ");
    expect(image?.props.cachePolicy).toBe("memory");
    for (const name of ["@samlee on Instagram", "Spotify", "sam.example.com"]) {
      const link = screen.getByRole("link", { name });
      expect(link.props.accessibilityHint).toBe("Opens outside Sheltüh");
      await fireEvent.press(link);
    }
    expect(openURL.mock.calls.map(([url]) => url)).toEqual(["https://www.instagram.com/samlee/", "https://open.spotify.com/user/sam", "https://sam.example.com/zines"]);
    openURL.mockRestore();
  });

  it.each(["http://sam.example.com/", "javascript:alert(1)", "tel:000", "https://bank.example@evil.example/", "sheltuh://door"])("never opens %s", async (url) => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await showSam({ ...FULL, links: [{ url, label: "sam.example.com" }] });
    await fireEvent.press(screen.getByRole("link", { name: "sam.example.com" }));
    expect(await screen.findByText(LINK_FAILED_MESSAGE)).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    openURL.mockRestore();
  });

  it("a server without them: no cover, tags or other links", async () => {
    await showSam(PROFILE);
    expect(screen.queryByTestId("member-cover", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByLabelText(/^Interests/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Spotify" })).toBeNull();
  });
});

describe("reporting someone", () => {
  beforeEach(() => peopleStore.reportOn({ target: { attendeeId: kim.attendeeId }, name: "Kim" }));

  it("needs a reason, sends it with the details, and says it went", async () => {
    mockApi = api((path) => (path === "/reports" ? { reportId: eventId(5) } : undefined));
    await show(<ReportRoute />);
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(screen.getByText(REASON_ERROR)).toBeTruthy();
    expect(sent()).toEqual([]);
    await fireEvent.press(screen.getByRole("radio", { name: "Spam or a scam" }));
    await fireEvent.changeText(screen.getByLabelText(/^Tell us more/), "  Selling fake tickets.  ");
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByRole("header", { name: "Thanks for telling us" })).toBeTruthy();
    // H10: the whole screen, with no way back but Done; who reported is never shown to them.
    expect(screen.getByText("The Sheltüh team reviews every report within 2 days. Kim won’t see your name.")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(sent()).toEqual([["POST", "/reports", { attendeeId: kim.attendeeId, reason: "spam", details: "Selling fake tickets." }]]);
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("a failure keeps the form as it was", async () => {
    mockApi = api((path) => {
      if (path === "/reports") throw new ApiError(0, OFFLINE_MESSAGE);
      return undefined;
    });
    await show(<ReportRoute />);
    await fireEvent.press(screen.getByRole("radio", { name: "Something else" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText(OFFLINE_MESSAGE)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Something else" }).props.accessibilityState).toMatchObject({ checked: true });
  });
});
