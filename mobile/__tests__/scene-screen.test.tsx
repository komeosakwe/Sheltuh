import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { AccessibilityInfo, Alert, Share, StyleSheet } from "react-native";
import type { ReactElement } from "react";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import SceneScreen from "~/app/(fan)/(tabs)/index";
import type { AuthContextValue } from "~/auth/AuthProvider";
import EventScreen from "~/app/(fan)/events/[slug]";
import { eventCache } from "~/fan/event-cache";
import { PRICE_OPEN_STOP } from "~/fan/filters";
import { brand, dark, figma } from "~/theme/tokens";
import { SHARE_FAILED_MESSAGE } from "~/fan/share";
import type { PublicEvent } from "~/shared";
import { fakeApi, publicEvent, queryOf, ticket } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN } from "./member-harness";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useIsFocused: () => true,
  useNavigation: () => ({ getState: () => undefined, isFocused: () => true, addListener: () => () => undefined }),
  // The event page reads itself again on a return to it (from the checkout).
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(() => effect(), [effect]);
  },
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

async function show(element: ReactElement, auth?: AuthContextValue) {
  await render(<FanProviders auth={auth}>{element}</FanProviders>);
}

const feed = () => screen.getByTestId("scene-feed");

/** Moves a price thumb `times` stops, as a screen reader's swipes do. */
async function slide(name: "Minimum price" | "Maximum price", actionName: "increment" | "decrement", times: number) {
  for (let step = 0; step < times; step += 1) {
    await fireEvent(screen.getByRole("adjustable", { name }), "accessibilityAction", { nativeEvent: { actionName } });
  }
}

/** On the open Price sheet: the maximum all the way down to Free, then the button. */
async function applyFreeOnly() {
  await slide("Maximum price", "decrement", PRICE_OPEN_STOP);
  await fireEvent.press(screen.getByRole("button", { name: "Done, Free" }));
}

const mockLocate = jest.fn();
jest.mock("~/fan/map/locate", () => ({ ...jest.requireActual<typeof import("~/fan/map/locate")>("~/fan/map/locate"), locateMe: () => mockLocate() }));

describe("Scene", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockPush.mockClear();
    mockNavigate.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("shows placeholders while the first page loads, then the cards", async () => {
    let answer: (value: unknown) => void = () => undefined;
    mockApi = fakeApi(() => new Promise((resolve) => (answer = resolve)));
    await show(<SceneScreen />);
    expect(screen.getByLabelText("Loading events").props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => answer({ items: [publicEvent(1, { title: "Here & Now" })] }));
    expect(screen.getByRole("header", { name: "For you" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Here & Now, Sat 14 Nov · 5pm, .*, A\$24\.88, Live music$/ })).toBeTruthy();
    expect(queryOf(mockApi.calls[0]?.path ?? "")).toEqual({ upcoming: "1", limit: "20" });
    expect(mockApi.calls[0]?.options.auth).toBe(false);
    expect(screen.getByText("That’s everything for now.")).toBeTruthy();
  });

  it("says when nothing is on", async () => {
    mockApi = fakeApi(() => ({ items: [] }));
    await show(<SceneScreen />);
    expect(await screen.findByRole("header", { name: "Nothing on yet" })).toBeTruthy();
  });

  it("says why it couldn't load, and Try again loads it", async () => {
    let fail = true;
    mockApi = fakeApi(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return { items: [publicEvent(1)] };
    });
    await show(<SceneScreen />);
    expect(await screen.findByRole("header", { name: "Couldn’t load events" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Event 1, / })).toBeTruthy();
  });

  it("reads the next page at the list's end, keeping what's there", async () => {
    mockApi = fakeApi((path) => (queryOf(path).cursor === "20" ? { items: [publicEvent(2)] } : { items: [publicEvent(1)], nextCursor: "20" }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Event 1, / });
    expect(screen.queryByText("That’s everything for now.")).toBeNull();
    await act(async () => feed().props.onEndReached());
    expect(queryOf(mockApi.calls[1]?.path ?? "").cursor).toBe("20");
    expect(screen.getByRole("link", { name: /^Event 1, / })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Event 2, / })).toBeTruthy();
    expect(screen.getByText("That’s everything for now.")).toBeTruthy();
  });

  it("says when the next page fails, and Try again reads it", async () => {
    let failNext = true;
    mockApi = fakeApi((path) => {
      if (!queryOf(path).cursor) return { items: [publicEvent(1)], nextCursor: "20" };
      if (failNext) throw new ApiError(0, OFFLINE_MESSAGE);
      return { items: [publicEvent(2)] };
    });
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Event 1, / });
    await act(async () => feed().props.onEndReached());
    expect(screen.getByText("Couldn’t load more.")).toBeTruthy();
    failNext = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Event 2, / })).toBeTruthy();
  });

  it("refreshes from the top on pull, and keeps the list with a notice when that fails", async () => {
    let round = 0;
    mockApi = fakeApi(() => {
      round += 1;
      if (round === 2) return { items: [publicEvent(3, { title: "Fresh" })] };
      if (round === 3) throw new ApiError(0, OFFLINE_MESSAGE);
      return { items: [publicEvent(1)] };
    });
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Event 1, / });
    await act(async () => feed().props.refreshControl.props.onRefresh());
    expect(queryOf(mockApi.calls[1]?.path ?? "").cursor).toBeUndefined();
    expect(await screen.findByRole("link", { name: /^Fresh, / })).toBeTruthy();
    await act(async () => feed().props.refreshControl.props.onRefresh());
    expect(screen.getByRole("link", { name: /^Fresh, / })).toBeTruthy();
    expect(screen.getByLabelText("Couldn’t refresh. Pull down to try again.")).toBeTruthy();
  });

  it("a pull that cancels the next page's read, then fails, leaves the next page readable again", async () => {
    let tops = 0;
    mockApi = fakeApi((path) => {
      if (queryOf(path).cursor) return new Promise(() => undefined); // The next page never answers: the pull cancels it.
      tops += 1;
      if (tops === 2) throw new ApiError(0, OFFLINE_MESSAGE);
      return { items: [publicEvent(1)], nextCursor: "20" };
    });
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Event 1, / });
    await act(async () => feed().props.onEndReached());
    expect(mockApi.calls).toHaveLength(2);
    await act(async () => feed().props.refreshControl.props.onRefresh());
    expect(screen.getByLabelText("Couldn’t refresh. Pull down to try again.")).toBeTruthy();
    await act(async () => feed().props.onEndReached());
    expect(mockApi.calls).toHaveLength(4);
    expect(queryOf(mockApi.calls[3]?.path ?? "").cursor).toBe("20");
  });

  it("has App v8's look: orange prices, the dark raised sheet, orange square-cornered chips", async () => {
    mockApi = fakeApi(() => ({ items: [publicEvent(1, { title: "Here & Now" })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Here & Now, / });
    // The card's all-inclusive price in orange (factTone "signal").
    expect(screen.getByText("A$24.88")).toHaveStyle({ color: brand.signal });

    await fireEvent.press(screen.getByRole("button", { name: "Date, any" }));
    // The raised dark sheet with its grabber; nothing chosen yet, and no dots anywhere.
    expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
    expect(screen.getByTestId("sheet-grabber")).toHaveStyle({ backgroundColor: figma.handle });
    expect(screen.getByRole("radio", { name: "Tonight" }).props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.queryAllByTestId("dots", { includeHiddenElements: true })).toHaveLength(0);
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    expect(await screen.findByRole("button", { name: "Date, Tonight" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: 8 });
  });

  it("filters by suburb from the Area chip, on the phone, and choosing it again takes it off", async () => {
    mockApi = fakeApi(() => ({ items: [publicEvent(1, { title: "Up north", suburb: "Brunswick" }), publicEvent(2, { title: "By the bay", suburb: "St Kilda" })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Up north, / });
    const chips = screen.getAllByRole("button", { name: /^(Date|Area|Price), / }).map((chip) => chip.props.accessibilityLabel);
    expect(chips).toEqual(["Date, any", "Area, Melbourne", "Price, any"]);
    await fireEvent.press(screen.getByRole("button", { name: "Area, Melbourne" }));
    expect(screen.getByRole("header", { name: "Area" })).toBeTruthy();
    // Nothing chosen is all of Melbourne: there's no chip for it (App v8 D1).
    expect(screen.queryByRole("radio", { name: "Melbourne" })).toBeNull();
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
    await fireEvent.press(screen.getByRole("radio", { name: "St Kilda" }));
    expect(await screen.findByRole("button", { name: "Area, St Kilda" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^By the bay, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Up north, / })).toBeNull();
    // The area is the phone's own check: the API is never told.
    expect(mockApi.calls.every((call) => !/kilda|area|lat|lng/i.test(call.path))).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Area, St Kilda" }));
    await fireEvent.press(screen.getByRole("radio", { name: "St Kilda" }));
    expect(await screen.findByRole("link", { name: /^Up north, / })).toBeTruthy();
  });

  it("Near me asks the phone only when it's chosen, and never sends where it is", async () => {
    mockLocate.mockResolvedValue({ status: "found", region: { latitude: -37.7667, longitude: 144.96, latitudeDelta: 0.02, longitudeDelta: 0.02 } });
    mockApi = fakeApi(() => ({ items: [publicEvent(1, { title: "Up north", suburb: "Brunswick" }), publicEvent(2, { title: "By the bay", suburb: "St Kilda" })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^By the bay, / });
    await fireEvent.press(screen.getByRole("button", { name: "Area, Melbourne" }));
    expect(mockLocate).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("radio", { name: "Near me" }));
    expect(await screen.findByRole("button", { name: "Area, Near me" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: /^Up north, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^By the bay, / })).toBeNull();
    expect(mockApi.calls.every((call) => !/37\.7|144\.9/.test(call.path))).toBe(true);
  });

  it("Near me with location not allowed says so in the sheet, and filters nothing", async () => {
    mockLocate.mockResolvedValue({ status: "denied" });
    mockApi = fakeApi(() => ({ items: [publicEvent(1, { title: "Up north" })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Up north, / });
    const calls = mockApi.calls.length;
    await fireEvent.press(screen.getByRole("button", { name: "Area, Melbourne" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Near me" }));
    expect(await screen.findByRole("button", { name: "Open Settings" })).toBeTruthy();
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
    expect(mockApi.calls).toHaveLength(calls);
  });

  it("filters by Date, Price and Type through their sheets, and reloads from the top each time", async () => {
    mockApi = fakeApi((path) => {
      const query = queryOf(path);
      if (query.pricing === "free") return { items: [publicEvent(2, { title: "Zine Fair", ticketTypes: [ticket({ priceCents: 0 })] })] };
      return { items: [publicEvent(1, { title: "Tonight's gig", startsAt: "2026-11-11T09:00:00.000Z", endsAt: "2026-11-11T12:00:00.000Z" }), publicEvent(4)] };
    });
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Tonight's gig, / });

    await fireEvent.press(screen.getByRole("button", { name: "Date, any" }));
    expect(screen.getByRole("header", { name: "Date" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    expect(await screen.findByRole("header", { name: "For you tonight" })).toBeTruthy();
    expect(queryOf(mockApi.calls[1]?.path ?? "").limit).toBe("50");
    // Tonight is checked on the phone: the Saturday event isn't shown.
    expect(screen.getByRole("link", { name: /^Tonight's gig, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Event 4, / })).toBeNull();
    expect(screen.getByRole("button", { name: "Date, Tonight" })).toBeTruthy();

    // Choosing the chosen option again goes back to any date.
    await fireEvent.press(screen.getByRole("button", { name: "Date, Tonight" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Price, any" }));
    await applyFreeOnly();
    expect(await screen.findByRole("link", { name: /^Zine Fair, / })).toBeTruthy();
    expect(queryOf(mockApi.calls.at(-1)?.path ?? "").pricing).toBe("free");
    expect(screen.getByRole("button", { name: "Price, Free" })).toBeTruthy();

    // Type lives in the Filters sheet: a draft, applied by Done.
    await fireEvent.press(screen.getByRole("button", { name: /^Filters/ }));
    await fireEvent.press(screen.getByRole("radio", { name: "Art" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done, show events" }));
    expect(queryOf(mockApi.calls.at(-1)?.path ?? "")).toMatchObject({ pricing: "free", category: "art" });
    expect(await screen.findByText("Free · Art")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Clear all filters" }));
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(queryOf(mockApi.calls.at(-1)?.path ?? "")).toEqual({ upcoming: "1", limit: "20" });
  });

  it("just closes the sheet when what's already chosen is applied again: no reload", async () => {
    mockApi = fakeApi(() => ({ items: [publicEvent(1)] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Event 1, / });
    await fireEvent.press(screen.getByRole("button", { name: "Price, any" }));
    await applyFreeOnly();
    await screen.findByRole("button", { name: "Price, Free" });
    const reads = mockApi.calls.length;
    await fireEvent.press(screen.getByRole("button", { name: "Price, Free" }));
    expect(screen.getByRole("header", { name: "Price" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Done, Free" }));
    expect(screen.queryByRole("header", { name: "Price" })).toBeNull();
    expect(mockApi.calls).toHaveLength(reads);
    expect(screen.getByRole("link", { name: /^Event 1, / })).toBeTruthy();
  });

  it("filters by a price range from the Price sheet's slider, on the all-inclusive price", async () => {
    // A$23 is A$24.88 all in; A$60 is A$64.10.
    mockApi = fakeApi(() => ({ items: [publicEvent(1), publicEvent(2, { title: "Big Night", ticketTypes: [ticket({ priceCents: 6000 })] })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Big Night, / });
    await fireEvent.press(screen.getByRole("button", { name: "Price, any" }));
    expect(screen.getByRole("header", { name: "Price" })).toBeTruthy();
    expect(screen.getByRole("adjustable", { name: "Minimum price" }).props.accessibilityValue).toEqual({ text: "Free" });
    expect(screen.getByRole("adjustable", { name: "Maximum price" }).props.accessibilityValue).toEqual({ text: "A$100+" });
    expect(screen.getByText("Any price", { includeHiddenElements: true })).toBeTruthy();

    // Down to A$50: the range is written above the slider, and Done applies it and reloads from the top.
    await slide("Maximum price", "decrement", 2);
    expect(screen.getByRole("adjustable", { name: "Maximum price" }).props.accessibilityValue).toEqual({ text: "A$50" });
    expect(screen.getByText("Free – A$50", { includeHiddenElements: true })).toBeTruthy();
    const reads = mockApi.calls.length;
    await fireEvent.press(screen.getByRole("button", { name: "Done, Free to A$50" }));
    expect(screen.queryByRole("header", { name: "Price" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Price, Free to A$50" })).toBeTruthy();
    // The chip and the line under the heading.
    expect(screen.getAllByText("Free – A$50")).toHaveLength(2);
    // Checked on the phone: no pricing param, the checked page size, and A$64.10 is out.
    const query = queryOf(mockApi.calls[reads]?.path ?? "");
    expect(query.pricing).toBeUndefined();
    expect(query.limit).toBe("50");
    expect(screen.getByRole("link", { name: /^Event 1, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Big Night, / })).toBeNull();

    // Reset puts the draft back to any price; closing without applying keeps what was applied.
    await fireEvent.press(screen.getByRole("button", { name: "Price, Free to A$50" }));
    expect(screen.getAllByText("Free – A$50", { includeHiddenElements: true }).length).toBeGreaterThan(2);
    await fireEvent.press(screen.getByRole("button", { name: "Reset price" }));
    expect(screen.getByText("Any price", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByRole("adjustable", { name: "Maximum price" }).props.accessibilityValue).toEqual({ text: "A$100+" });
    // VoiceOver's escape (the scrim and Android's back close it the same way).
    await fireEvent(screen.getByTestId("sheet-panel"), "accessibilityEscape");
    expect(screen.getByRole("button", { name: "Price, Free to A$50" })).toBeTruthy();
    expect(mockApi.calls.length).toBe(reads + 1);

    // Above Free: the API is asked for paid events only.
    await fireEvent.press(screen.getByRole("button", { name: "Price, Free to A$50" }));
    await slide("Minimum price", "increment", 1);
    await fireEvent.press(screen.getByRole("button", { name: "Done, A$20 to A$50" }));
    expect(await screen.findByRole("button", { name: "Price, A$20 to A$50" })).toBeTruthy();
    expect(queryOf(mockApi.calls.at(-1)?.path ?? "").pricing).toBe("paid");
  });

  it("says when nothing matches the filters, and clears them", async () => {
    mockApi = fakeApi((path) => (queryOf(path).pricing === "free" ? { items: [] } : { items: [publicEvent(1)] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Event 1, / });
    await fireEvent.press(screen.getByRole("button", { name: "Price, any" }));
    await applyFreeOnly();
    expect(await screen.findByRole("header", { name: "Nothing matches these filters" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear all filters" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByRole("link", { name: /^Event 1, / })).toBeTruthy();
  });

  it("opens Search from the search entry", async () => {
    mockApi = fakeApi(() => ({ items: [] }));
    await show(<SceneScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Search events" }));
    expect(mockNavigate).toHaveBeenCalledWith("/search");
  });

  it("opens an event, which shows at once from the feed's copy", async () => {
    mockApi = fakeApi((path) => {
      if (path.startsWith("/events?")) return { items: [publicEvent(1, { slug: "here-and-now", title: "Here & Now" })] };
      // The event's own read never answers: what shows is the feed's copy.
      return new Promise(() => undefined);
    });
    await show(<SceneScreen />);
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "here-and-now" } });

    mockParams = { slug: "here-and-now" };
    await show(<EventScreen />);
    expect(screen.getByRole("header", { name: "Here & Now" })).toBeTruthy();
    // The action bar's button opens the Tickets sheet, with its Checkout (the lone type at 1, its total the button).
    await fireEvent.press(screen.getByRole("button", { name: /^Buy tickets/ }));
    expect(screen.getByRole("button", { name: "Checkout · A$24.88" })).toBeTruthy();
    // ...and reads it again (alongside the page's going count and view beacon).
    expect(mockApi.calls.map((call) => call.path)).toContain("/events/slug/here-and-now");
  });
});

describe("the feed item: host row, card, actions", () => {
  const HOST = "11111111-1111-4111-8111-111111111111";
  let alert: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockPush.mockClear();
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  /** The feed of `events`, with the account's routes: ids, follows, saves. */
  function feedOf(events: PublicEvent[], { following = [] as string[], saved = [] as string[] } = {}) {
    return fakeApi((path, options) => {
      if (path.startsWith("/events?")) return { items: events };
      if (path === "/favourites/ids") return { eventIds: saved };
      if (path === "/me/following/ids") return { organiserIds: following };
      if (path === "/organisers/me") throw new ApiError(404, "Not found.");
      if (path.endsWith("/follow")) return options.method === "POST" ? { following: true } : undefined;
      if (path.endsWith("/favourite")) return { favourited: options.method === "PUT" };
      throw new Error(`unexpected ${path}`);
    });
  }

  const signedIn = () => fakeAuth(SIGNED_IN);

  it("reads host link, Follow, card, Save, Share in that order: siblings, none inside another", async () => {
    mockApi = feedOf([publicEvent(1, { title: "Here & Now", goingCount: 113 })]);
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Here & Now, / });
    const labels = screen.getAllByLabelText(/Here & Now/).map((node) => node.props.accessibilityLabel as string);
    expect(labels).toEqual([
      "Here & Now Collective",
      "Follow Here & Now Collective",
      expect.stringMatching(/^Here & Now, Sat 14 Nov · 5pm, .*, A\$24\.88, Live music, 113 going$/),
      "Save Here & Now",
      "Share Here & Now",
    ]);
    const card = screen.getByRole("link", { name: /^Here & Now, / });
    expect(within(card).queryAllByRole("button")).toHaveLength(0);
    const host = screen.getByRole("link", { name: "Here & Now Collective" });
    expect(within(host).queryAllByRole("button")).toHaveLength(0);
  });

  it("names the host with its 32pt logo (App v8: 8pt corners) and the suburb (no distance), and opens their page", async () => {
    mockApi = feedOf([publicEvent(1, { title: "Here & Now", organiserLogoThumbUrl: "/api/organisers/x/logo-thumb?v=1" })]);
    await show(<SceneScreen />);
    const host = await screen.findByRole("link", { name: "Here & Now Collective" });
    expect(host.props.accessibilityHint).toBe("Opens their host page");
    expect(within(host).getByText("Coburg North")).toBeTruthy();
    const logo = within(host).getByTestId("host-logo", { includeHiddenElements: true });
    expect(StyleSheet.flatten(logo.props.style)).toMatchObject({ width: 32, height: 32, borderRadius: 8 });
    await fireEvent.press(host);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/organisers/[organiserId]", params: { organiserId: HOST } });
  });

  it("has no host row without a host id, and starts with the card", async () => {
    mockApi = feedOf([publicEvent(1, { title: "Here & Now", organiserId: undefined })]);
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Here & Now, / });
    expect(screen.queryByRole("link", { name: "Here & Now Collective" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Follow/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Save Here & Now" })).toBeTruthy();
  });

  describe("the going count", () => {
    it("keeps the row's shape with no count: three empty squares and “Who’s going?”, never a number, Save and Share beside them", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })]);
      await show(<SceneScreen />);
      const card = await screen.findByRole("link", { name: /^Here & Now, / });
      expect(card.props.accessibilityLabel).not.toMatch(/going/);
      expect(screen.queryByText(/going$/, { includeHiddenElements: true })).toBeNull();
      const words = screen.getByText("Who’s going?", { includeHiddenElements: true });
      expect(words).toHaveStyle({ color: dark.muted });
      const stack = screen.getByTestId("avatar-stack-empty", { includeHiddenElements: true });
      expect(stack.children).toHaveLength(3);
      for (const square of stack.children) {
        expect(StyleSheet.flatten((square as typeof stack).props.style)).toMatchObject({ width: 24, height: 24, borderRadius: 6, backgroundColor: figma.selected });
      }
      // One row: the going side and the heart and Share in it, side by side.
      const save = screen.getByRole("button", { name: "Save Here & Now" });
      const row = screen.getByTestId("going-row");
      expect(within(row).getByRole("button", { name: "Save Here & Now" })).toBe(save);
      expect(within(row).getByRole("button", { name: "Share Here & Now" })).toBeTruthy();
      expect(within(row).getByTestId("avatar-stack-empty", { includeHiddenElements: true })).toBe(stack);
      expect(StyleSheet.flatten(row.props.style)).toMatchObject({ flexDirection: "row", alignItems: "center" });
    });

    it("shows “{n} going” when sent, said once through the card's name (the row's text is hidden)", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now", goingCount: 1204 })]);
      await show(<SceneScreen />);
      await screen.findByRole("link", { name: /, 1,204 going$/ });
      expect(screen.queryByText("1,204 going")).toBeNull();
      expect(screen.getByText("1,204 going", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.queryByText("Who’s going?", { includeHiddenElements: true })).toBeNull();
      expect(screen.getByTestId("avatar-stack", { includeHiddenElements: true })).toBeTruthy();
    });

    it("never shows a count under 3, even if one is sent", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now", goingCount: 2 })]);
      await show(<SceneScreen />);
      const card = await screen.findByRole("link", { name: /^Here & Now, / });
      expect(card.props.accessibilityLabel).not.toMatch(/going/);
      expect(screen.queryByText("2 going", { includeHiddenElements: true })).toBeNull();
      expect(screen.getByText("Who’s going?", { includeHiddenElements: true })).toBeTruthy();
    });
  });

  describe("Follow", () => {
    it("is orange words on black (6.18:1), and signed out opens the sign-in prompt", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })]);
      await show(<SceneScreen />);
      const follow = await screen.findByRole("button", { name: "Follow Here & Now Collective" });
      expect(StyleSheet.flatten(within(follow).getByText("Follow").props.style)).toMatchObject({ color: brand.signal });
      // Flush with the row (App v8), its touch area grown to 48 tall by the hit slop.
      expect(StyleSheet.flatten(follow.props.style)).toMatchObject({ minHeight: 20 });
      expect(follow.props.hitSlop).toMatchObject({ top: 14, bottom: 14 });
      await fireEvent.press(follow);
      expect(await screen.findByRole("header", { name: "Sign in to follow hosts" })).toBeTruthy();
      expect(mockApi.calls.some((call) => call.path.endsWith("/follow"))).toBe(false);
    });

    it("signed in, flips to a muted Following at once, sends an empty body, and says so", async () => {
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions");
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })]);
      await show(<SceneScreen />, signedIn());
      const follow = await screen.findByRole("button", { name: "Follow Here & Now Collective" });
      await waitFor(() => expect(follow.props.accessibilityState).toMatchObject({ busy: false }));
      await fireEvent.press(follow);
      const following = screen.getByRole("button", { name: "Following Here & Now Collective" });
      expect(following.props.accessibilityHint).toBe("Unfollows");
      expect(StyleSheet.flatten(within(following).getByText("Following").props.style)).toMatchObject({ color: dark.muted });
      const post = mockApi.calls.find((call) => call.path === `/organisers/${HOST}/follow`);
      expect(post?.options).toMatchObject({ method: "POST", body: {} });
      await waitFor(() => expect(announce).toHaveBeenCalledWith("Following Here & Now Collective", { queue: true }));
    });

    it("is busy until the followed hosts are read, then shows Following for a followed host", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })], { following: [HOST] });
      await show(<SceneScreen />, signedIn());
      expect(await screen.findByRole("button", { name: "Following Here & Now Collective" })).toBeTruthy();
    });

    it("is hidden on the account's own host", async () => {
      mockApi = fakeApi((path) => {
        if (path.startsWith("/events?")) return { items: [publicEvent(1, { title: "Here & Now" })] };
        if (path === "/favourites/ids") return { eventIds: [] };
        if (path === "/me/following/ids") return { organiserIds: [] };
        if (path === "/organisers/me") return { organiserId: HOST, displayName: "Here & Now Collective", status: "approved" };
        throw new Error(`unexpected ${path}`);
      });
      await show(<SceneScreen />, signedIn());
      await screen.findByRole("link", { name: "Here & Now Collective" });
      await waitFor(() => expect(screen.queryByRole("button", { name: /^Follow/ })).toBeNull());
    });

    it("puts it back and says so when it fails", async () => {
      mockApi = fakeApi((path) => {
        if (path.startsWith("/events?")) return { items: [publicEvent(1, { title: "Here & Now" })] };
        if (path === "/favourites/ids") return { eventIds: [] };
        if (path === "/me/following/ids") return { organiserIds: [] };
        if (path === "/organisers/me") throw new ApiError(404, "Not found.");
        if (path.endsWith("/follow")) throw new ApiError(500, "");
        throw new Error(`unexpected ${path}`);
      });
      await show(<SceneScreen />, signedIn());
      await fireEvent.press(await screen.findByRole("button", { name: "Follow Here & Now Collective" }));
      expect(await screen.findByRole("button", { name: "Follow Here & Now Collective" })).toBeTruthy();
      await waitFor(() => expect(alert).toHaveBeenCalled());
    });
  });

  describe("Save", () => {
    it("signed out opens the sign-in prompt", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })]);
      await show(<SceneScreen />);
      const save = await screen.findByRole("button", { name: "Save Here & Now" });
      expect(save.props.accessibilityState).toMatchObject({ selected: false });
      await fireEvent.press(save);
      expect(await screen.findByRole("header", { name: "Sign in to save events" })).toBeTruthy();
    });

    it("signed in, fills at once (said selected, its name fixed) and sends the save", async () => {
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })]);
      await show(<SceneScreen />, signedIn());
      const save = await screen.findByRole("button", { name: "Save Here & Now" });
      await waitFor(() => expect(save.props.accessibilityState).toMatchObject({ busy: false }));
      await fireEvent.press(save);
      expect(screen.getByRole("button", { name: "Save Here & Now" }).props.accessibilityState).toMatchObject({ selected: true });
      expect(mockApi.calls.some((call) => call.path.endsWith("/favourite") && call.options.method === "PUT")).toBe(true);
    });
  });

  describe("Share", () => {
    it("opens the share sheet with the event's public address", async () => {
      const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
      mockApi = feedOf([publicEvent(1, { slug: "here-and-now", title: "Here & Now" })]);
      await show(<SceneScreen />);
      await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now" }));
      expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Here & Now") }));
      expect(JSON.stringify(share.mock.calls[0]?.[0])).toContain("/events/here-and-now");
    });

    it("says under the row when the sheet won't open, until the next tap in the item", async () => {
      jest.spyOn(Share, "share").mockRejectedValue(new Error("no"));
      mockApi = feedOf([publicEvent(1, { title: "Here & Now" })]);
      await show(<SceneScreen />);
      await fireEvent.press(await screen.findByRole("button", { name: "Share Here & Now" }));
      expect((await screen.findByRole("alert")).props.children).toBe(SHARE_FAILED_MESSAGE);
      await fireEvent.press(screen.getByRole("button", { name: "Save Here & Now" }));
      expect(screen.queryByText(SHARE_FAILED_MESSAGE)).toBeNull();
    });
  });
});
