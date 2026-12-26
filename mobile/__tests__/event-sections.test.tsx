import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import * as WebBrowser from "expo-web-browser";
import { StyleSheet } from "react-native";
import { ApiError, OFFLINE_MESSAGE, type ApiClient, type RequestOptions } from "~/api/client";
import EventScreen from "~/app/(fan)/events/[slug]";
import { eventCache } from "~/fan/event-cache";
import { playlistSite, sectionLinkHost, shownSections } from "~/fan/EventSections";
import { MORE_PHOTOS } from "~/fan/EventExtraPhotos";
import { SIMILAR_MAX_PAGES } from "~/fan/more-events";
import { ROW_FAILED } from "~/fan/MoreEvents";
import { LINK_FAILED_MESSAGE } from "~/fan/open-link";
import { takeSearchSceneRequest } from "~/fan/search-focus";
import type { EventSection, PublicEvent, PublicOrganiserProfile } from "~/shared";
import { fakeAuth } from "./fake-auth";
import { eventId, fakeApi, HOST_ID, publicEvent, queryOf, type Call } from "./fan-fixtures";
import { FanProviders, SIGNED_OUT } from "./member-harness";

/** The event page's parts below About that the web has too: the host's sections, the host, and the rows of other events. */

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({ slug: "event-1" }),
  useNavigation: () => ({ getState: () => undefined }),
  useFocusEffect: () => undefined,
}));
jest.mock("expo-web-browser", () => ({
  openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })),
  WebBrowserResultType: { DISMISS: "dismiss" },
}));
let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));
let mockApi: ApiClient & { calls: Call[] };
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const openBrowser = jest.mocked(WebBrowser.openBrowserAsync);
const NOW = Date.parse("2026-11-11T01:00:00.000Z");
const OTHER_HOST = "22222222-2222-4222-8222-222222222222";

const SECTIONS: EventSection[] = [
  { type: "lineup", items: [{ name: "Mira Sol", detail: "Live" }, { name: "DJ Okta" }] },
  { type: "custom", title: "The room", body: "Two floors.\n\nThe lift is by the bar." },
  { type: "links", items: [{ label: "Program", url: "https://www.herenow.example/program" }, { label: "Artist page", url: "https://mirasol.example/" }] },
  { type: "playlist", url: "https://open.spotify.com/playlist/37i9dQ" },
];

interface Answers {
  host?: Partial<PublicOrganiserProfile> | (() => never);
  similar?: (path: string) => { items: PublicEvent[]; nextCursor?: string };
}

async function open(overrides: Partial<PublicEvent> = {}, { host = {}, similar = () => ({ items: [] }) }: Answers = {}) {
  mockApi = fakeApi((path: string, options: RequestOptions) => {
    if (path === "/events/slug/event-1") return publicEvent(1, { title: "Here & Now", ...overrides });
    if (path === `/organisers/${HOST_ID}/profile`) {
      if (typeof host === "function") return host();
      return { organiserId: HOST_ID, displayName: "Here & Now Collective", description: "", categories: [], socialLinks: {}, memberSince: "2026-03", followerCount: null, eventCount: 1, upcomingEvents: [], recentEvents: [], ...host };
    }
    if (path.startsWith("/events?")) return similar(path);
    if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: true };
    if (path.endsWith("/view")) return undefined;
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
  await render(
    <FanProviders auth={fakeAuth(SIGNED_OUT)}>
      <EventScreen />
    </FanProviders>,
  );
  await screen.findByRole("header", { name: "Here & Now" });
}

const headers = () => screen.getAllByRole("header").map((header) => String(header.props.children));
const similarQueries = () => mockApi.calls.filter((call) => call.path.startsWith("/events?")).map((call) => queryOf(call.path));

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
  eventCache.clear();
  mockPush.mockClear();
  mockDismissTo.mockClear();
  openBrowser.mockClear();
  mockLargeText = false;
  takeSearchSceneRequest();
});
afterEach(() => jest.useRealTimers());

describe("the host's sections", () => {
  it("shows them in the host's order, between About and the extra photos, as the web does", async () => {
    await open({ description: "A night out.", sections: SECTIONS, extraPhotos: [{ photoId: "p1", url: "/api/event-photos/p1" }] });
    expect(headers()).toEqual(["Here & Now", "About", "Lineup", "The room", "Links", "Playlist", MORE_PHOTOS, "Location"]);
    expect(screen.getByLabelText("Mira Sol, Live")).toBeTruthy();
    expect(screen.getByLabelText("DJ Okta")).toBeTruthy();
    // Its lines and paragraphs as typed.
    expect(screen.getByText("Two floors.\n\nThe lift is by the bar.")).toBeTruthy();
  });

  it("says where each link goes, and opens links and the playlist in the in-app browser", async () => {
    await open({ sections: SECTIONS });
    const link = screen.getByRole("link", { name: "Program: herenow.example" });
    expect(link.props.accessibilityHint).toBe("Opens in a browser");
    await fireEvent.press(link);
    expect(openBrowser).toHaveBeenLastCalledWith("https://www.herenow.example/program");
    await fireEvent.press(screen.getByRole("link", { name: "Listen on Spotify" }));
    expect(openBrowser).toHaveBeenLastCalledWith("https://open.spotify.com/playlist/37i9dQ");
  });

  it("says so when a link won't open", async () => {
    await open({ sections: SECTIONS });
    openBrowser.mockRejectedValueOnce(new Error("no browser"));
    await fireEvent.press(screen.getByRole("link", { name: "Artist page: mirasol.example" }));
    expect(await screen.findByText(LINK_FAILED_MESSAGE)).toBeTruthy();
  });

  it("shows nothing for a section left empty, or for an event with none", async () => {
    await open({
      sections: [
        { type: "links", items: [] },
        { type: "lineup", items: [{ name: " " }] },
        { type: "playlist", url: "" },
        { type: "custom", title: "Parking", body: "  " },
      ],
    });
    expect(screen.queryAllByTestId("event-section")).toHaveLength(0);
    expect(headers()).toEqual(["Here & Now", "Location"]);
    await screen.unmount();
    eventCache.clear();
    await open();
    expect(screen.queryAllByTestId("event-section")).toHaveLength(0);
  });

  it("only takes the kinds of link the API allows", () => {
    expect(sectionLinkHost("https://www.herenow.example/a?b#c")).toBe("herenow.example");
    for (const url of ["http://herenow.example", "javascript:alert(1)", "sheltuh://x", "https://sheltuh.com.au@evil.example", "https://evil.example:8443", "https://10.0.0.1/"]) {
      expect(sectionLinkHost(url)).toBeNull();
      expect(shownSections([{ type: "links", items: [{ label: "Go", url }] }, { type: "playlist", url }])).toEqual([]);
    }
    expect(playlistSite("https://open.spotify.com/playlist/1")).toBe("Spotify");
    expect(playlistSite("https://music.apple.com/au/playlist/x")).toBe("Apple Music");
    expect(playlistSite("https://soundcloud.com/herenow/sets/one")).toBe("SoundCloud");
    // An @ in the path isn't a user name.
    expect(playlistSite("https://www.youtube.com/@herenow/playlists")).toBe("YouTube");
    expect(playlistSite("https://evil.example/x@open.spotify.com")).toBeNull();
    expect(playlistSite("https://notspotify.com/playlist/1")).toBeNull();
  });

  it("leaves out a kind it doesn't know", () => {
    const later = JSON.parse('[{"type":"poll","question":"?"},{"type":"custom","title":"The room","body":"Two floors."}]') as EventSection[];
    expect(shownSections(later).map((section) => section.title)).toEqual(["The room"]);
  });

  it("puts a detail under its name at large text", async () => {
    const direction = () => StyleSheet.flatten(within(screen.getByLabelText("Mira Sol, Live")).getByTestId("row-text").props.style).flexDirection;
    await open({ sections: SECTIONS });
    expect(direction()).toBe("row");
    await screen.unmount();
    mockLargeText = true;
    await open({ sections: SECTIONS });
    expect(direction()).toBe("column");
  });
});

describe("the age restriction", () => {
  it("is a tag beside the category and a row under Good to know", async () => {
    await open({ ageRestriction: "18_plus" });
    expect(screen.getByLabelText(/Age restriction: 18\+$/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "More about this event" }));
    expect(screen.getByLabelText("Age restriction: 18+")).toBeTruthy();
  });

  it("isn't there when the host gave none", async () => {
    await open();
    expect(screen.queryByLabelText(/Age restriction/)).toBeNull();
  });
});

describe("the host's card", () => {
  it("has their bio, followers, links (the website last) and View profile", async () => {
    await open(
      { organiserBio: "Parties for people who dance.", organiserWebsiteUrl: "https://herenow.example", organiserSocialLinks: { instagram: "https://instagram.com/herenow" } },
      { host: { followerCount: 1200 } },
    );
    const card = within(screen.getByTestId("event-host"));
    expect(card.getByRole("header", { name: "Host" })).toBeTruthy();
    expect(card.getByText("Parties for people who dance.")).toBeTruthy();
    expect(await card.findByText("1,200 followers · ✓\u00a0Checked")).toBeTruthy();
    expect(card.getAllByRole("link").map((link) => String(link.props.accessibilityLabel))).toEqual(["Instagram: @herenow", "Website: herenow.example"]);
    await fireEvent.press(card.getByRole("link", { name: "Website: herenow.example" }));
    expect(openBrowser).toHaveBeenLastCalledWith("https://herenow.example");
    await fireEvent.press(card.getByRole("button", { name: "View profile of Here & Now Collective" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/organisers/[organiserId]", params: { organiserId: HOST_ID } });
  });

  it("isn't there without a bio or a link: the host row is enough", async () => {
    await open({}, { host: { followerCount: 1200 } });
    expect(screen.queryByTestId("event-host")).toBeNull();
    expect(screen.getByRole("link", { name: "Hosted by Here & Now Collective" })).toBeTruthy();
  });

  it("doesn't claim a check when their page can't be read", async () => {
    await open({ organiserBio: "Parties." }, {
      host: () => {
        throw new ApiError(404, "Not found.");
      },
    });
    expect(screen.getByTestId("event-host")).toBeTruthy();
    expect(screen.queryByText(/Checked/)).toBeNull();
    // No public page: no row either, and no error.
    expect(screen.queryByText(ROW_FAILED)).toBeNull();
  });
});

describe("other events under the page", () => {
  const from = (n: number, title: string, overrides: Partial<PublicEvent> = {}) =>
    publicEvent(n, { title, startsAt: "2026-12-12T06:00:00.000Z", endsAt: "2026-12-12T10:00:00.000Z", ...overrides });
  const near = (n: number, title: string, overrides: Partial<PublicEvent> = {}) =>
    from(n, title, { organiserId: OTHER_HOST, organiserName: "Studio Nine", suburb: "Fitzroy", ...overrides });
  const HERE = { suburb: "Brunswick" };

  it("shows the host's others, then ones like it nearby, never the event itself", async () => {
    await open(HERE, {
      host: { upcomingEvents: [publicEvent(1, HERE), from(2, "December")] },
      similar: () => ({ items: [publicEvent(1, HERE), near(3, "Fitzroy gig"), near(4, "Perth gig", { suburb: "Perth", state: "WA", timeZone: "Australia/Perth" })] }),
    });
    expect(await screen.findByRole("header", { name: "More from Here & Now Collective" })).toBeTruthy();
    expect(await screen.findByRole("header", { name: "Similar nearby" })).toBeTruthy();
    expect(screen.getByText("Live music · near Brunswick")).toBeTruthy();
    const [host, similar] = screen.getAllByTestId("more-events");
    if (!host || !similar) throw new Error("two rows expected");
    expect(within(host).getAllByTestId("event-tile")).toHaveLength(1);
    expect(within(similar).getAllByTestId("event-tile")).toHaveLength(1);
    await fireEvent.press(within(similar).getByRole("link", { name: /^Fitzroy gig/ }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/events/[slug]", params: { slug: "event-3" } });
    await fireEvent.press(screen.getByRole("link", { name: "See all events by Here & Now Collective" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/organisers/[organiserId]", params: { organiserId: HOST_ID } });
    // The category's events are Search's.
    await fireEvent.press(screen.getByRole("link", { name: "See all Live music events" }));
    expect(mockDismissTo).toHaveBeenCalledWith("/search");
    expect(takeSearchSceneRequest()).toBe("live-music");
  });

  it("lists them as rows at large text, where a tile would cut its title short", async () => {
    mockLargeText = true;
    await open(HERE, { similar: () => ({ items: [near(3, "Fitzroy gig")] }) });
    await screen.findByRole("header", { name: "Similar nearby" });
    expect(screen.queryAllByTestId("event-tile")).toHaveLength(0);
    await fireEvent.press(screen.getByRole("link", { name: /Fitzroy gig/ }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/events/[slug]", params: { slug: "event-3" } });
  });

  it("shows no row when there's nothing for it", async () => {
    await open(HERE);
    await waitFor(() => expect(similarQueries()).toHaveLength(1));
    expect(screen.queryAllByTestId("more-events")).toHaveLength(0);
  });

  it("reads on only while the row isn't full, four pages at most", async () => {
    let page = 0;
    await open(HERE, { similar: () => ({ items: [], nextCursor: `c${++page}` }) });
    await waitFor(() => expect(similarQueries()).toHaveLength(SIMILAR_MAX_PAGES));
    expect(similarQueries()[0]).toEqual({ upcoming: "1", category: "live-music", limit: "50" });
    expect(similarQueries()[3]).toEqual({ upcoming: "1", category: "live-music", limit: "50", cursor: "c3" });
    await screen.unmount();
    eventCache.clear();
    await open(HERE, { similar: () => ({ items: [3, 4, 5, 6, 7].map((n) => near(n, `Gig ${n}`)), nextCursor: "more" }) });
    await screen.findByRole("header", { name: "Similar nearby" });
    expect(screen.getAllByTestId("event-tile")).toHaveLength(4);
    expect(similarQueries()).toHaveLength(1);
  });

  it("says when a row can't be read, and tries again", async () => {
    let up = false;
    await open(HERE, {
      similar: () => {
        if (!up) throw new ApiError(0, OFFLINE_MESSAGE);
        return { items: [near(3, "Fitzroy gig")] };
      },
    });
    expect(await screen.findByText(ROW_FAILED)).toBeTruthy();
    up = true;
    await fireEvent.press(screen.getByRole("button", { name: "Try again, Similar nearby" }));
    expect(await screen.findByRole("link", { name: /^Fitzroy gig/ })).toBeTruthy();
    expect(screen.queryByText(ROW_FAILED)).toBeNull();
  });

  it("keeps the event's own sections when the host's list brings it back", async () => {
    await open({ ...HERE, sections: SECTIONS }, { host: { upcomingEvents: [publicEvent(1, HERE)] } });
    await waitFor(() => expect(eventCache.get("event-1")?.event.sections).toHaveLength(4));
    expect(eventId(1)).toBe(eventCache.get("event-1")?.event.id);
  });
});
