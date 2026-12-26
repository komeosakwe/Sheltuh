import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { isValidElement } from "react";
import { AccessibilityInfo, Share, StyleSheet, type RefreshControlProps } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type ApiClient } from "~/api/client";
import HostScreen from "~/app/(fan)/organisers/[organiserId]";
import type { AuthContextValue } from "~/auth/AuthProvider";
import { eventCache } from "~/fan/event-cache";
import { hostFacts, hostLinks, hostScenes, memberSinceLabel } from "~/fan/HostProfile";
import { LINK_FAILED_MESSAGE } from "~/fan/open-link";
import { SHARE_FAILED_MESSAGE } from "~/fan/share";
import type { PublicOrganiserProfile } from "~/shared";
import { FanLookProvider } from "~/theme/fan-look";
import { brand, dark, fanLook, radius, TARGET_MIN, type FanLook } from "~/theme/tokens";
import { siteUrl } from "~/ui/legal";
import { fakeApi, HOST_ID, publicEvent, type Call } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN, SIGNED_OUT } from "./member-harness";

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: mockReplace, canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ getState: () => undefined }),
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ApiClient & { calls: Call[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The phone's text size: large (at or past LARGE_TEXT_SCALE) when set.
let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

function profile(overrides: Partial<PublicOrganiserProfile> = {}): PublicOrganiserProfile {
  return {
    organiserId: HOST_ID,
    displayName: "Here & Now Collective",
    description: "Phone-free live nights in Melbourne’s north.",
    categories: ["live-music"],
    socialLinks: {},
    memberSince: "2026-03",
    followerCount: null,
    eventCount: 24,
    upcomingEvents: [publicEvent(1, { slug: "here-and-now", title: "Here & Now" }), publicEvent(2, { title: "Here & Now: Summer", startsAt: "2026-12-05T08:00:00.000Z", endsAt: "2026-12-05T12:00:00.000Z" })],
    recentEvents: [publicEvent(3, { title: "Spring", startsAt: "2026-10-03T08:00:00.000Z", endsAt: "2026-10-03T12:00:00.000Z" })],
    ...overrides,
  };
}

/** The account the page is shown to (signed out unless a test signs in), and its own host (GET /organisers/me). */
let auth: AuthContextValue = fakeAuth(SIGNED_OUT);
let ownHost: string | null = null;

async function openHost(answer: PublicOrganiserProfile | (() => unknown), organiserId = HOST_ID, look?: FanLook) {
  mockParams = { organiserId };
  mockApi = fakeApi((path, options) => {
    // A signed-in account's own reads, and its follow.
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") {
      if (!ownHost) throw new ApiError(404, "Not found.");
      return { organiserId: ownHost, displayName: "Mine", status: "approved" };
    }
    if (path.endsWith("/follow")) return options.method === "POST" ? { following: true } : undefined;
    return typeof answer === "function" ? answer() : answer;
  });
  await render(
    <FanProviders auth={auth}>
      {look ? (
        <FanLookProvider value={look}>
          <HostScreen />
        </FanLookProvider>
      ) : (
        <HostScreen />
      )}
    </FanProviders>,
  );
}

/** The host's links, behind the About tab by default (fanLook.hostSections "tabs"). */
async function openAbout() {
  await fireEvent.press(await screen.findByRole("tab", { name: "About" }));
}

/** The looks as shipped: a test that flips one (fanLook) gets them back after it. */
const LOOK: FanLook = { ...fanLook };

describe("the host page", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    auth = fakeAuth(SIGNED_OUT);
    ownHost = null;
    mockReplace.mockClear();
    mockPush.mockClear();
    openBrowser.mockClear();
    mockLargeText = false;
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.assign(fanLook, LOOK);
  });

  describe("Follow and Share", () => {
    it("pairs an orange Follow with an outline Share under the bio, and has no Share in the header", async () => {
      await openHost(profile());
      const follow = await screen.findByRole("button", { name: "Follow Here & Now Collective" });
      expect(StyleSheet.flatten(follow.props.style)).toMatchObject({ backgroundColor: brand.signal, flexGrow: 1, flexBasis: 144 });
      const shares = screen.getAllByRole("button", { name: /^Share/ });
      expect(shares).toHaveLength(1);
      expect(StyleSheet.flatten(shares[0]?.props.style)).toMatchObject({ backgroundColor: "transparent", flexGrow: 1, flexBasis: 144 });
      // Reading order: Back, then (past the name, facts and bio) Follow, then Share.
      const buttons = screen.getAllByRole("button").map((button) => button.props.accessibilityLabel as string);
      expect(buttons.slice(0, 3)).toEqual(["Back", "Follow Here & Now Collective", "Share Here & Now Collective"]);
    });

    it("at large text, stacks Follow and Share full width", async () => {
      mockLargeText = true;
      await openHost(profile());
      const follow = await screen.findByRole("button", { name: "Follow Here & Now Collective" });
      expect(StyleSheet.flatten(follow.props.style)).toMatchObject({ flexGrow: 1, flexBasis: "100%" });
      const share = screen.getByRole("button", { name: "Share Here & Now Collective" });
      expect(StyleSheet.flatten(share.props.style)).toMatchObject({ flexGrow: 1, flexBasis: "100%" });
    });

    it("signed out, Follow opens the sign-in prompt", async () => {
      await openHost(profile());
      await fireEvent.press(await screen.findByRole("button", { name: "Follow Here & Now Collective" }));
      expect(await screen.findByRole("header", { name: "Sign in to follow hosts" })).toBeTruthy();
      expect(mockApi.calls.some((call) => call.path.endsWith("/follow"))).toBe(false);
    });

    it("signed in, flips to an outline Following at once and follows with an empty body", async () => {
      auth = fakeAuth(SIGNED_IN);
      await openHost(profile());
      const follow = await screen.findByRole("button", { name: "Follow Here & Now Collective" });
      await waitFor(() => expect(follow.props.accessibilityState).toMatchObject({ busy: false }));
      await fireEvent.press(follow);
      const following = screen.getByRole("button", { name: "Following Here & Now Collective" });
      expect(following.props.accessibilityHint).toBe("Unfollows");
      expect(within(following).getByText("Following")).toBeTruthy();
      expect(StyleSheet.flatten(following.props.style)).toMatchObject({ backgroundColor: "transparent", borderColor: dark.foreground });
      expect(mockApi.calls.find((call) => call.path === `/organisers/${HOST_ID}/follow`)?.options).toMatchObject({ method: "POST", body: {} });
    });

    it("on the account's own host page, hides Follow and Share hugs the left", async () => {
      auth = fakeAuth(SIGNED_IN);
      ownHost = HOST_ID;
      await openHost(profile());
      await screen.findByRole("header", { name: "Here & Now Collective" });
      await waitFor(() => expect(screen.queryByRole("button", { name: /^Follow/ })).toBeNull());
      const share = screen.getByRole("button", { name: "Share Here & Now Collective" });
      expect(StyleSheet.flatten(share.props.style)).toMatchObject({ alignSelf: "flex-start" });
    });

    it("isn't there while loading or for a host that isn't available", async () => {
      await openHost(() => {
        throw new ApiError(404, "Organiser not found.");
      });
      await screen.findByRole("header", { name: "This host isn’t available" });
      expect(screen.queryByRole("button", { name: /^Follow/ })).toBeNull();
    });
  });

  it("shows the profile, read with no token: name, one line of facts and the bio", async () => {
    await openHost(profile());
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    expect(screen.getByText("24 events · Member since Mar 2026")).toBeTruthy();
    expect(screen.getByText("Phone-free live nights in Melbourne’s north.")).toBeTruthy();
    expect(mockApi.calls).toEqual([{ path: `/organisers/${HOST_ID}/profile`, options: expect.objectContaining({ auth: false }) }]);
  });

  it("shows followers only when the API sends a count", async () => {
    expect(hostFacts({ eventCount: 24, followerCount: 1200, memberSince: "2026-03" })).toBe("24 events · 1,200 followers · Member since Mar\u00a02026");
    expect(hostFacts({ eventCount: 1, followerCount: null, memberSince: "2026-03" })).toBe("1 event · Member since Mar\u00a02026");
    expect(hostFacts({ eventCount: undefined, followerCount: undefined, memberSince: "2026-03" })).toBe("Member since Mar\u00a02026");
    // App v8 HP1's scenes line, by label.
    expect(hostScenes(["live-music"])).toBe("Live music");
    expect(hostScenes([])).toBe("");
    expect(memberSinceLabel("2026-13")).toBe("2026-13");
    await openHost(profile({ followerCount: 1200 }));
    expect(await screen.findByText("24 events · 1,200 followers · Member since Mar\u00a02026")).toBeTruthy();
  });

  it("links only https addresses, the website last, opening in the in-app browser", async () => {
    const links = {
      websiteUrl: "https://herenow.example",
      socialLinks: { instagram: "https://instagram.com/herenow", tiktok: "http://tiktok.com/@herenow", x: "javascript:alert(1)" },
    };
    expect(hostLinks(links)).toEqual([
      { label: "Instagram", detail: "@herenow", url: "https://instagram.com/herenow" },
      { label: "Website", detail: "herenow.example", url: "https://herenow.example" },
    ]);
    await openHost(profile(links));
    await openAbout();
    const website = await screen.findByRole("link", { name: "Website: herenow.example" });
    expect(website.props.accessibilityHint).toBe("Opens in a browser");
    expect(screen.queryByRole("link", { name: "TikTok" })).toBeNull();
    expect(screen.queryByRole("link", { name: "X" })).toBeNull();
    await fireEvent.press(screen.getByRole("link", { name: "Instagram: @herenow" }));
    expect(openBrowser).toHaveBeenCalledWith("https://instagram.com/herenow");
  });

  it("shows where each link goes beside its name, as the web does", async () => {
    const socialLinks = {
      instagram: "https://www.instagram.com/here.now/",
      tiktok: "https://www.tiktok.com/@herenow",
      spotify: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb",
      soundcloud: "https://soundcloud.com/herenow",
      youtube: "https://www.youtube.com/channel/UC123",
      facebook: "https://www.facebook.com/herenowcollective",
      x: "https://x.com/herenow",
      linkedin: "https://www.linkedin.com/company/here-now",
    };
    expect(hostLinks({ websiteUrl: "https://www.HereNow.example/about?x=1", socialLinks }).map(({ label, detail }) => [label, detail])).toEqual([
      ["Instagram", "@here.now"],
      ["TikTok", "@herenow"],
      ["Spotify", null],
      ["SoundCloud", "soundcloud.com/herenow"],
      ["YouTube", null],
      ["Facebook", "facebook.com/herenowcollective"],
      ["X", "@herenow"],
      ["LinkedIn", "linkedin.com/company/here-now"],
      ["Website", "herenow.example"],
    ]);
    expect(hostLinks({ websiteUrl: undefined, socialLinks: { youtube: "https://youtube.com/@here%20now" } })[0]?.detail).toBe("@here now");
    expect(hostLinks({ websiteUrl: undefined, socialLinks: { instagram: "https://instagram.com/%E0%A4%A" } })[0]?.detail).toBeNull();
    // A website whose host could mislead (look-alike letters, a user name, a port, an IP address) isn't offered.
    for (const websiteUrl of ["https://sh\u0435ltuh.com.au", "https://sheltuh.com.au@evil.example", "https://evil.example:8443", "https://10.0.0.1/"]) {
      expect(hostLinks({ websiteUrl, socialLinks: {} })).toEqual([]);
    }
    await openHost(profile({ websiteUrl: "https://www.herenow.example/about", socialLinks: { spotify: socialLinks.spotify } }));
    await openAbout();
    expect(await screen.findByText("herenow.example")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Website: herenow.example" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Spotify" })).toBeTruthy();
  });

  it("says so at once when a link won't open, every time", async () => {
    openBrowser.mockRejectedValueOnce(new Error("no browser")).mockRejectedValueOnce(new Error("no browser"));
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await openHost(profile({ websiteUrl: "https://herenow.example" }));
    await openAbout();
    await fireEvent.press(await screen.findByRole("link", { name: "Website: herenow.example" }));
    expect(await screen.findByText(LINK_FAILED_MESSAGE)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(LINK_FAILED_MESSAGE);
    await fireEvent.press(screen.getByRole("link", { name: "Website: herenow.example" }));
    await act(async () => undefined);
    expect(announce.mock.calls.filter(([message]) => message === LINK_FAILED_MESSAGE)).toHaveLength(2);
    announce.mockRestore();
  });

  it("keeps the pressed fill of a link row off its words", async () => {
    await openHost(profile({ websiteUrl: "https://herenow.example" }));
    await openAbout();
    const row = await screen.findByRole("link", { name: "Website: herenow.example" });
    expect(StyleSheet.flatten(row.props.style).paddingHorizontal).toBeGreaterThan(0);
  });

  it("shares the host's page by organiserPageLink", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    await openHost(profile());
    await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now Collective" }));
    expect(JSON.stringify(share.mock.calls[0]?.[0])).toContain(siteUrl(`/organisers/${HOST_ID}`));
    share.mockRestore();
  });

  it("says at once when the share sheet won't open", async () => {
    const share = jest.spyOn(Share, "share").mockRejectedValue(new Error("no sheet"));
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await openHost(profile());
    await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now Collective" }));
    expect(await screen.findByText(SHARE_FAILED_MESSAGE)).toBeTruthy();
    // Said once: announced, not also a role alert (which some screen readers say again).
    expect(announce.mock.calls.filter(([message]) => message === SHARE_FAILED_MESSAGE)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    share.mockRestore();
    announce.mockRestore();
  });

  it("keeps the page with a notice when a pull to refresh fails", async () => {
    let fail = false;
    await openHost(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return profile();
    });
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    fail = true;
    const [scroll] = screen.container.queryAll((node) => isValidElement(node.props.refreshControl));
    const pull: unknown = scroll?.props.refreshControl;
    if (!isValidElement<RefreshControlProps>(pull) || !pull.props.onRefresh) throw new Error("expected pull to refresh");
    const onRefresh = pull.props.onRefresh;
    await act(async () => onRefresh());
    // A button as well as the pull (WCAG 2.5.1: no path gesture is the only way).
    expect(await screen.findByLabelText("Couldn’t refresh.")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Couldn’t load this host" })).toBeNull();
    const reads = mockApi.calls.length;
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await act(async () => undefined);
    expect(mockApi.calls.length).toBe(reads + 1);
    expect(screen.queryByLabelText("Couldn’t refresh.")).toBeNull();
  });

  describe("hostSections tabs (the default, F5)", () => {
    const tab = (name: string | RegExp) => screen.getByRole("tab", { name });

    it("shows Upcoming, Past and About as tabs, Upcoming selected with the orange underline", async () => {
      await openHost(profile({ websiteUrl: "https://herenow.example" }));
      expect((await screen.findByTestId("host-tabs")).props.accessibilityRole).toBe("tablist");
      expect(screen.getAllByRole("tab").map((node) => node.props.accessibilityLabel)).toEqual(["Upcoming, 2 events", "Past, 1 event", "About"]);
      expect(tab("Upcoming, 2 events").props.accessibilityState).toEqual({ selected: true });
      expect(tab("Past, 1 event").props.accessibilityState).toEqual({ selected: false });
      expect(tab("About").props.accessibilityState).toEqual({ selected: false });
      // F5's names, the count after a dot; the selected one white, the others muted.
      expect(screen.getByText("Upcoming · 2")).toHaveStyle({ color: dark.foreground });
      expect(screen.getByText("Past · 1")).toHaveStyle({ color: dark.muted });
      // One underline, in orange (a mark, 3:1 needed: 6.18:1 on black), under the selected tab.
      const underlines = screen.getAllByTestId("host-tab-underline");
      expect(underlines).toHaveLength(1);
      expect(underlines[0]).toHaveStyle({ backgroundColor: brand.signal, height: 2 });
      expect(tab("Upcoming, 2 events")).toContainElement(underlines[0] ?? null);
      for (const node of screen.getAllByRole("tab")) expect(StyleSheet.flatten(node.props.style).minHeight).toBeGreaterThanOrEqual(TARGET_MIN);
      // Upcoming's rows only; no section headings, and the links wait under About.
      expect(screen.getByRole("link", { name: /^Here & Now, Sat 14 Nov/ })).toBeTruthy();
      expect(screen.queryByRole("link", { name: /^Spring, / })).toBeNull();
      expect(screen.queryByRole("header", { name: /^Upcoming|^Past/ })).toBeNull();
      expect(screen.queryByRole("link", { name: "Website: herenow.example" })).toBeNull();
      // Who's going on each upcoming row; none on a past one.
      expect(screen.getAllByTestId("going-line", { includeHiddenElements: true })).toHaveLength(2);
      await fireEvent.press(tab("Past, 1 event"));
      expect(screen.getByRole("link", { name: /^Spring, / })).toBeTruthy();
      expect(screen.queryByTestId("going-line", { includeHiddenElements: true })).toBeNull();
    });

    it("shows the chosen tab's content, each row opening its event (from the cache)", async () => {
      await openHost(profile({ websiteUrl: "https://herenow.example" }));
      await fireEvent.press(await screen.findByRole("tab", { name: "Past, 1 event" }));
      expect(tab("Past, 1 event").props.accessibilityState).toEqual({ selected: true });
      expect(tab("Upcoming, 2 events").props.accessibilityState).toEqual({ selected: false });
      expect(tab("Past, 1 event")).toContainElement(screen.getByTestId("host-tab-underline"));
      expect(screen.getByRole("link", { name: /^Spring, .*, Ended$/ })).toBeTruthy();
      expect(screen.queryByRole("link", { name: /^Here & Now, / })).toBeNull();
      await openAbout();
      expect(tab("About").props.accessibilityState).toEqual({ selected: true });
      expect(screen.getByRole("link", { name: "Website: herenow.example" })).toBeTruthy();
      expect(screen.queryByRole("link", { name: /^Spring, / })).toBeNull();
      await fireEvent.press(tab("Upcoming, 2 events"));
      await fireEvent.press(screen.getByRole("link", { name: /^Here & Now, / }));
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "here-and-now" } });
      expect(eventCache.get("here-and-now")?.event.title).toBe("Here & Now");
    });

    it("says when a tab is empty, and has no About without links", async () => {
      await openHost(profile({ upcomingEvents: [], recentEvents: [] }));
      expect(await screen.findByText("No upcoming events.")).toBeTruthy();
      expect(screen.getAllByRole("tab").map((node) => node.props.accessibilityLabel)).toEqual(["Upcoming", "Past"]);
      expect(screen.getByText("Upcoming")).toBeTruthy();
      await fireEvent.press(tab("Past"));
      expect(screen.getByText("No past events.")).toBeTruthy();
      expect(screen.queryByText("No upcoming events.")).toBeNull();
    });
  });

  describe("hostSections stacked (the brand's)", () => {
    beforeEach(() => {
      fanLook.hostSections = "stacked";
    });

    it("stacks the links, Upcoming and Past, with no tabs, each row opening its event", async () => {
      await openHost(profile({ websiteUrl: "https://herenow.example" }));
      expect(await screen.findByRole("header", { name: "Upcoming, 2 events" })).toBeTruthy();
      expect(screen.getByRole("header", { name: "Past, 1 event" })).toBeTruthy();
      expect(screen.queryByTestId("host-tabs")).toBeNull();
      expect(screen.queryAllByRole("tab")).toHaveLength(0);
      expect(screen.getByRole("link", { name: "Website: herenow.example" })).toBeTruthy();
      expect(screen.getByRole("link", { name: /^Here & Now, Sat 14 Nov/ })).toBeTruthy();
      expect(screen.getByRole("link", { name: /^Spring, .*, Ended$/ })).toBeTruthy();
      await fireEvent.press(screen.getByRole("link", { name: /^Here & Now, / }));
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "here-and-now" } });
    });

    it("says when there's nothing upcoming, and has no Past without past events", async () => {
      await openHost(profile({ upcomingEvents: [], recentEvents: [] }));
      expect(await screen.findByText("No upcoming events.")).toBeTruthy();
      expect(screen.queryByRole("header", { name: "Past" })).toBeNull();
      expect(screen.queryByText("No past events.")).toBeNull();
    });
  });

  describe("the logo (fanLook.thumbShape)", () => {
    const withCover = () => profile({ logoUrl: "/assets/logo.png", coverSmallUrl: "/assets/cover.png" });

    it("is a circle the earlier Figma's way (thumbShape round), its black ring round too over the cover", async () => {
      fanLook.thumbShape = "round";
      await openHost(withCover());
      await screen.findByRole("header", { name: "Here & Now Collective" });
      const logo = screen.getByTestId("host-logo", { includeHiddenElements: true });
      expect(logo).toHaveStyle({ width: 96, height: 96, borderRadius: 48 });
      expect(logo.parent).toHaveStyle({ borderRadius: 52, borderWidth: 4, borderColor: dark.background });
    });

    it("is radius 8 by default (App v8: avatars are rounded squares, never circles)", async () => {
      expect(fanLook.thumbShape).toBe("control");
      await openHost(withCover());
      await screen.findByRole("header", { name: "Here & Now Collective" });
      const logo = screen.getByTestId("host-logo", { includeHiddenElements: true });
      expect(logo).toHaveStyle({ borderRadius: radius.control });
      expect(logo.parent).toHaveStyle({ borderRadius: radius.control + 4 });
    });

    it("follows the look in scope: under a stacked look, stacked sections and a radius-8 logo", async () => {
      await openHost(profile({ logoUrl: "/assets/logo.png", websiteUrl: "https://herenow.example" }), HOST_ID, { ...fanLook, hostSections: "stacked" });
      expect(await screen.findByRole("header", { name: "Upcoming, 2 events" })).toBeTruthy();
      expect(screen.queryAllByRole("tab")).toHaveLength(0);
      expect(screen.getByRole("link", { name: "Website: herenow.example" })).toBeTruthy();
      expect(screen.getByTestId("host-logo", { includeHiddenElements: true })).toHaveStyle({ borderRadius: radius.control });
    });

    it("keeps the event rows' photos radius 8 either way, as F5 draws them", async () => {
      await openHost(profile());
      await screen.findByRole("header", { name: "Here & Now Collective" });
      const photos = screen.container.queryAll((node) => typeof node.type === "string" && StyleSheet.flatten(node.props.style)?.width === 80);
      expect(photos).toHaveLength(2);
      for (const photo of photos) expect(photo).toHaveStyle({ height: 80, borderRadius: radius.control });
    });
  });

  it("says the host isn't available on a 404, with no Share, and goes back to Scene", async () => {
    await openHost(() => {
      throw new ApiError(404, "Organiser not found.");
    });
    expect(await screen.findByRole("header", { name: "This host isn’t available" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Share/ })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Scene" }));
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("treats an id that isn't one as not found, with no request", async () => {
    await openHost(profile(), "me");
    expect(await screen.findByRole("header", { name: "This host isn’t available" })).toBeTruthy();
    expect(mockApi.calls).toEqual([]);
  });

  it("says why it couldn't load, and Try again reads it", async () => {
    let fail = true;
    await openHost(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return profile();
    });
    expect(await screen.findByRole("header", { name: "Couldn’t load this host" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("header", { name: "Here & Now Collective" })).toBeTruthy();
  });

  it("shows placeholders while it loads", async () => {
    await openHost(() => new Promise(() => undefined));
    expect(screen.getByLabelText("Loading host").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => undefined);
  });
});
