import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import WhosGoingRoute from "~/app/(fan)/going/[eventId]";
import PersonRoute from "~/app/(fan)/people/[profileId]";
import ReportRoute from "~/app/(fan)/people/report";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { BLOCK_BODY } from "~/fan/people/MemberMenu";
import { isMemberPhotoPath } from "~/fan/people/MemberPhoto";
import { peopleStore } from "~/fan/people/people-store";
import { REASON_ERROR } from "~/fan/people/ReportScreen";
import type { GoingAttendee, MemberProfile } from "~/shared";
import { eventId, fakeApi, publicEvent } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
const mockFocus: { current: (() => void) | null } = { current: null };
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  // Called through (the mocks above aren't there yet when this runs).
  const router = { push: (href: unknown) => mockPush(href), navigate: jest.fn(), back: () => mockBack(), replace: jest.fn(), canGoBack: () => true };
  return {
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
  mockParams = { eventId: eventId(1) };
  return show(<WhosGoingRoute />, auth);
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
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("Who's going", () => {
  it("shows a face for each person: a tap opens a visible profile", async () => {
    mockApi = api((path) => (path === LIST ? { items: [sam, kim] } : undefined));
    await list();
    await fireEvent.press(await screen.findByRole("link", { name: "Sam Lee" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/people/[profileId]", params: { profileId: SAM_ID } });
    expect(screen.getByRole("button", { name: "Kim" }).props.accessibilityHint).toBe("Their profile is hidden. Opens Report and Block");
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
    expect(screen.getByText(BLOCK_BODY)).toBeTruthy();
    expect(sent()).toEqual([]);
    await fireEvent.press(screen.getByRole("button", { name: "Block Kim" }));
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
    await fireEvent.press(screen.getByRole("button", { name: "Block Kim" }));
    expect(await screen.findByText("Couldn’t block them. Try again.")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Couldn’t block them. Try again.");
  });

  it("reads again on coming back once someone's been blocked on their profile", async () => {
    mockApi = api((path) => (path === LIST ? { items: [sam] } : undefined));
    await list();
    await screen.findByRole("link", { name: "Sam Lee" });
    const reads = () => mockApi.calls.filter((call) => call.path === LIST).length;
    await act(async () => mockFocus.current?.());
    expect(reads()).toBe(1);
    peopleStore.blocked();
    await act(async () => mockFocus.current?.());
    await waitFor(() => expect(reads()).toBe(2));
  });

  it("needs a profile, a confirmed email and a sign-in, and reads no names without them", async () => {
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
    await screen.unmount();
    await list(fakeAuth(SIGNED_OUT));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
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
  it("shows what the API has of them, and their events open", async () => {
    mockApi = api((path) => (path === `/profiles/${SAM_ID}` ? PROFILE : undefined));
    await person();
    expect(await screen.findByRole("header", { name: "Sam Lee" })).toBeTruthy();
    expect(screen.getByText("@samlee")).toBeTruthy();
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
    await fireEvent.press(screen.getByRole("button", { name: "Block Sam Lee" }));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([["POST", "/blocks", { profileId: SAM_ID }]]);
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
