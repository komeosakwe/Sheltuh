import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { AccessibilityInfo, Animated } from "react-native";
import SceneScreen from "~/app/(fan)/(tabs)/index";
import { eventCache } from "~/fan/event-cache";
import { clusterEvents, comingUpCount, nearbyHeading, pinLabel, regionAround, START_REGION } from "~/fan/map/clusters";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { fakeApi, publicEvent } from "./fan-fixtures";
import { FanProviders } from "./member-harness";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
  useScrollToTop: jest.fn(),
  useNavigation: () => ({ getState: () => undefined }),
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const { mockAnimateToRegion } = jest.requireMock<{ mockAnimateToRegion: jest.Mock }>("react-native-maps");

const NOW = Date.parse("2026-11-11T01:00:00.000Z");

/** An event pinned by its organiser at `lat`, `lng`. */
function pinned(n: number, title: string, lat: number, lng: number): PublicEvent {
  return publicEvent(n, { title, location: { source: "manual_pin", pin: { lat, lng } } });
}

// Two a street apart in Coburg North, one in Fitzroy, one with no pin in a suburb the app can't place.
const HERE = pinned(1, "Here & Now", -37.7339, 144.9637);
const NEXT_DOOR = pinned(2, "Late Night Listening", -37.7342, 144.9641);
const FITZROY = pinned(3, "Gallery Night", -37.7997, 144.9784);
const UNPLACED = publicEvent(4, { title: "Somewhere" });

async function show(element: ReactElement) {
  await render(<FanProviders>{element}</FanProviders>);
}

describe("the map's stacks", () => {
  const events = [HERE, NEXT_DOOR, FITZROY, UNPLACED].map(adaptPublicEvent);

  it("puts events a street apart in one stack and the rest apart, at their own pins; an unplaceable event is left off", () => {
    const clusters = clusterEvents(events, START_REGION);
    expect(clusters.map((cluster) => cluster.events.map((event) => event.title))).toEqual([["Here & Now", "Late Night Listening"], ["Gallery Night"]]);
    expect(clusters[1]).toMatchObject({ latitude: -37.7997, longitude: 144.9784 });
    expect(pinLabel(clusters[0]!)).toBe("Here & Now and 1 more event");
    expect(pinLabel(clusters[1]!)).toBe("Gallery Night");
  });

  it("opens a stack out: zoomed in, its events apart", () => {
    const stack = events.slice(0, 2);
    const region = regionAround(stack);
    expect(region?.latitudeDelta).toBeLessThan(0.02);
    expect(clusterEvents(stack, region ?? START_REGION)).toHaveLength(2);
  });

  it("writes C1's and C5's lines", () => {
    expect(nearbyHeading(events.slice(0, 3))).toBe("Here & Now + 2 more nearby");
    expect(nearbyHeading(events.slice(0, 1))).toBe("Here & Now");
    expect(comingUpCount(49, false)).toBe("49");
    expect(comingUpCount(20, true)).toBe("20+");
  });
});

describe("Scene as a map", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockAnimateToRegion.mockClear();
    mockApi = fakeApi(() => ({ items: [HERE, NEXT_DOOR, FITZROY, UNPLACED] }));
  });
  afterEach(() => jest.useRealTimers());

  it("opens on the map with its stacks, the feed's sheet over it saying how many are coming up", async () => {
    await show(<SceneScreen />);
    expect(await screen.findByRole("header", { name: "For you" })).toBeTruthy();
    expect(screen.getByText("4 events coming up · swipe up for all")).toBeTruthy();
    const map = screen.getByTestId("event-map");
    expect(within(map).getByRole("button", { name: "Here & Now and 1 more event" })).toBeTruthy();
    expect(within(map).getByRole("button", { name: "Gallery Night" })).toBeTruthy();
    expect(within(map).queryByRole("button", { name: /Somewhere/ })).toBeNull();
    // Collapsed, the feed doesn't scroll: a drag moves the sheet. No Map button yet.
    expect(screen.getByTestId("scene-feed").props.scrollEnabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Map" })).toBeNull();
  });

  it("opens the whole feed from the grabber (no drag needed) and goes back with Map", async () => {
    await show(<SceneScreen />);
    await screen.findByRole("header", { name: "For you" });
    await fireEvent.press(screen.getByRole("button", { name: "Show all events" }));
    expect(screen.getByTestId("scene-feed").props.scrollEnabled).toBe(true);
    expect(screen.getByText("4 events coming up")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show all events" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Map" }));
    expect(screen.getByTestId("scene-feed").props.scrollEnabled).toBe(false);
    expect(screen.getByText("4 events coming up · swipe up for all")).toBeTruthy();
  });

  it("opens a tapped stack out (C5): the map moves in, its events lead the feed, and a tap on the map clears it", async () => {
    await show(<SceneScreen />);
    await screen.findByRole("header", { name: "For you" });
    await fireEvent.press(screen.getByRole("button", { name: "Gallery Night" }));
    // One event: nothing to open out, so the map stays; it heads the sheet and the feed.
    expect(screen.getByRole("header", { name: "Gallery Night" })).toBeTruthy();
    expect(mockAnimateToRegion).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Here & Now and 1 more event" }));
    expect(screen.getByRole("header", { name: "Here & Now + 1 more nearby" })).toBeTruthy();
    expect(screen.getByText("Swipe up to keep scrolling")).toBeTruthy();
    expect(mockAnimateToRegion).toHaveBeenCalledWith(expect.objectContaining({ latitudeDelta: expect.any(Number) }), 450);
    const links = within(screen.getByTestId("scene-feed")).getAllByRole("link", { name: /^(Here & Now|Late Night Listening|Gallery Night|Somewhere), / });
    expect(links.map((link) => String(link.props.accessibilityLabel).split(",")[0])).toEqual(["Here & Now", "Late Night Listening", "Gallery Night", "Somewhere"]);
    // Open, the heading says where the feed starts.
    await fireEvent.press(screen.getByRole("button", { name: "Show all events" }));
    expect(screen.getByRole("header", { name: "For you" })).toBeTruthy();
    expect(screen.getByText("Starting from Here & Now · 4 coming up")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Map" }));
    expect(screen.getByRole("header", { name: "Here & Now + 1 more nearby" })).toBeTruthy();
    await fireEvent.press(screen.getByTestId("event-map"));
    expect(screen.getByRole("header", { name: "For you" })).toBeTruthy();
    expect(screen.getByText("4 events coming up · swipe up for all")).toBeTruthy();
  });

  it("moves the map straight there with Reduce Motion on, and the sheet doesn't spring", async () => {
    const reduce = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
    const spring = jest.spyOn(Animated, "spring");
    try {
      await show(<SceneScreen />);
      await screen.findByRole("header", { name: "For you" });
      await act(async () => undefined);
      spring.mockClear();
      await fireEvent.press(screen.getByRole("button", { name: "Here & Now and 1 more event" }));
      expect(mockAnimateToRegion).toHaveBeenLastCalledWith(expect.anything(), 0);
      expect(spring).not.toHaveBeenCalled();
    } finally {
      reduce.mockResolvedValue(false);
      spring.mockRestore();
    }
  });
});
