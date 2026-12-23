import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { AccessibilityInfo, FlatList, Linking, StyleSheet } from "react-native";
import SceneScreen, { MAP_BUTTON_HIDE_MS } from "~/app/(fan)/(tabs)/index";
import * as FeedItemModule from "~/fan/FeedItem";
import { eventCache } from "~/fan/event-cache";
import { clusterEvents, comingUpCount, nearbyHeading, pinLabel, regionAround, START_REGION } from "~/fan/map/clusters";
import { adaptPublicEvent, type PublicEvent } from "~/shared";
import { fakeApi, publicEvent } from "./fan-fixtures";
import { FanProviders } from "./member-harness";
import { Image } from "expo-image";
import { forgetPrefetched, PREFETCH_CARDS } from "~/ui/image-cache";
import { AROUND_ME } from "~/fan/map/locate";
import { SHOWN_AGAIN_MS } from "~/ui/useNow";
import { SQUARE_OFF, squaredOff } from "~/fan/map/FeedSheet";
import { DENIED_NOTE } from "~/fan/map/LocateButton";

// Where the phone is (Brunswick), and its permission: the tests set them.
let mockPermission = { granted: false, canAskAgain: true };
const mockRequestPermission = jest.fn(async () => mockPermission);
const mockGetPermission = jest.fn(async () => ({ granted: false, canAskAgain: true }));
jest.mock("expo-location", () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: () => mockGetPermission(),
  requestForegroundPermissionsAsync: () => mockRequestPermission(),
  getLastKnownPositionAsync: async () => null,
  getCurrentPositionAsync: async () => ({ coords: { latitude: -37.767, longitude: 144.961 } }),
}));

const mockPush = jest.fn();
/** The Map tab's own presses in the bar, heard by the screen. */
const mockTabPresses = new Set<() => void>();
let mockFocused = true;
/** What hears the screen come and go (focus, blur), and what reads whether it's on screen (useIsFocused). */
const mockFocusListeners = { focus: new Set<() => void>(), blur: new Set<() => void>() };
const mockFocusReaders = new Set<() => void>();
/** Another tab shows, or this one again. */
const setShown = (shown: boolean) =>
  act(async () => {
    mockFocused = shown;
    for (const listener of mockFocusListeners[shown ? "focus" : "blur"]) listener();
    for (const reader of mockFocusReaders) reader();
  });
const mockNavigation = {
  getState: () => undefined,
  isFocused: () => mockFocused,
  addListener: (type: string, listener: () => void) => {
    const listeners = type === "tabPress" ? mockTabPresses : mockFocusListeners[type as "focus" | "blur"];
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
  useNavigation: () => mockNavigation,
  useIsFocused: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import("react")>("react");
    return useSyncExternalStore(
      (changed) => {
        mockFocusReaders.add(changed);
        return () => void mockFocusReaders.delete(changed);
      },
      () => mockFocused,
    );
  },
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

const { mockAnimateToRegion } = jest.requireMock<{ mockAnimateToRegion: jest.Mock }>("react-native-maps");
// Reanimated's Jest mock (jest.setup.ts), to spy on the sheet's spring.
const Reanimated = jest.requireMock<typeof import("react-native-reanimated")>("react-native-reanimated");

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

  it("scrolls the feed to the top when the Map tab is pressed again, not when it's pressed from another tab", async () => {
    const scroll = jest.spyOn(FlatList.prototype, "scrollToOffset").mockImplementation(() => undefined);
    try {
      await show(<SceneScreen />);
      await screen.findByRole("header", { name: "For you" });
      const press = () =>
        act(async () => {
          for (const listener of mockTabPresses) listener();
          jest.advanceTimersByTime(50);
        });
      mockFocused = false;
      await press();
      expect(scroll).not.toHaveBeenCalled();
      mockFocused = true;
      await press();
      expect(scroll).toHaveBeenCalledWith({ offset: 0, animated: true });
    } finally {
      mockFocused = true;
      scroll.mockRestore();
    }
  });

  it("loads only the first few cards' photos ahead, however long the feed", async () => {
    forgetPrefetched();
    const prefetch = jest.spyOn(Image, "prefetch").mockResolvedValue(true);
    const many = Array.from({ length: 12 }, (_, at) => publicEvent(at + 1, { title: `Event ${at + 1}`, imageUrl: `/photo-${at + 1}.jpg` }));
    mockApi = fakeApi((path) => (path.startsWith("/events?") ? { items: many } : { eventIds: [], organiserIds: [] }));
    await show(<SceneScreen />);
    await waitFor(() => expect(prefetch).toHaveBeenCalled());
    const asked = prefetch.mock.calls.flatMap(([uris]) => uris).filter((uri) => uri.includes("/photo-"));
    expect(asked).toEqual([1, 2, 3, 4].map((n) => `https://sheltuh.example/photo-${n}.jpg`));
    expect(PREFETCH_CARDS).toBe(4);
    prefetch.mockRestore();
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
    const spring = jest.spyOn(Reanimated, "withSpring");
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

  it("squares the sheet off over its last 64 to the top", () => {
    expect(squaredOff(SQUARE_OFF)).toBe(0);
    expect(squaredOff(300)).toBe(0);
    expect(squaredOff(SQUARE_OFF / 2)).toBe(0.5);
    expect(squaredOff(0)).toBe(1);
  });

  it("is black edge to edge when open: square corners and black over the top bar and status bar", async () => {
    await show(<SceneScreen />);
    await screen.findByRole("header", { name: "For you" });
    const cap = () => StyleSheet.flatten(screen.getByTestId("feed-sheet-cap").props.style);
    // At rest over the map: the room above the sheet is clear.
    expect(cap().opacity).toBe(0);
    await fireEvent.press(screen.getByRole("button", { name: "Show all events" }));
    await waitFor(() => expect(cap().opacity).toBe(1));
    expect(cap().backgroundColor).toBe("#000000");
    // It reaches from the screen's top (behind the status bar) down to the sheet.
    expect(cap().top).toBe(-cap().height);
    const inner = StyleSheet.flatten(screen.getByTestId("feed-sheet-body").props.style);
    expect(inner).toMatchObject({ borderTopLeftRadius: 0, borderTopRightRadius: 0, backgroundColor: "#000000" });
  });

  it("stands still while another tab shows: no redraw each minute, one just after it's back", async () => {
    const cards = jest.spyOn(FeedItemModule, "FeedItem");
    try {
      await show(<SceneScreen />);
      await screen.findByRole("header", { name: "For you" });
      const minutes = (n: number) => act(async () => jest.advanceTimersByTime(n * 60_000));
      await minutes(1);
      await setShown(false);
      cards.mockClear();
      await minutes(5);
      await setShown(true);
      expect(cards).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(SHOWN_AGAIN_MS));
      expect(cards).toHaveBeenCalled();
      expect(cards.mock.lastCall?.[0].now.getTime()).toBe(Date.now());
      // Still on screen: each minute as before.
      cards.mockClear();
      await minutes(1);
      expect(cards).toHaveBeenCalled();
    } finally {
      cards.mockRestore();
    }
  });

  describe("locate me", () => {
    beforeEach(() => {
      mockPermission = { granted: true, canAskAgain: true };
      mockGetPermission.mockClear();
      mockRequestPermission.mockClear();
    });

    it("asks for the location only on its first press, zooms to where the person is with their dot, and goes back out", async () => {
      await show(<SceneScreen />);
      await screen.findByRole("header", { name: "For you" });
      // Nothing asked at launch, and no dot.
      expect(mockGetPermission).not.toHaveBeenCalled();
      expect(mockRequestPermission).not.toHaveBeenCalled();
      expect(screen.getByTestId("event-map").props.showsUserLocation).toBe(false);
      const button = screen.getByTestId("locate-me");
      expect(StyleSheet.flatten(button.props.style)).toMatchObject({ width: 40, height: 40, borderRadius: 8, borderWidth: 1 });
      await fireEvent.press(screen.getByRole("button", { name: "Show where I am" }));
      await waitFor(() => expect(mockAnimateToRegion).toHaveBeenLastCalledWith({ latitude: -37.767, longitude: 144.961, latitudeDelta: AROUND_ME, longitudeDelta: AROUND_ME }, 450));
      expect(mockRequestPermission).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("event-map").props.showsUserLocation).toBe(true);
      // Pressed again: back out to the events.
      await fireEvent.press(screen.getByRole("button", { name: "Zoom out to all events" }));
      expect(mockAnimateToRegion).toHaveBeenLastCalledWith(START_REGION, 450);
      expect(screen.getByRole("button", { name: "Show where I am" })).toBeTruthy();
    });

    it("stops reading the location while another tab shows (the map stays mounted), and shows the dot again on the way back", async () => {
      await show(<SceneScreen />);
      await screen.findByRole("header", { name: "For you" });
      await fireEvent.press(screen.getByRole("button", { name: "Show where I am" }));
      const dot = () => screen.getByTestId("event-map").props.showsUserLocation;
      await waitFor(() => expect(dot()).toBe(true));
      await setShown(false);
      expect(dot()).toBe(false);
      await setShown(true);
      expect(dot()).toBe(true);
    });

    it("says quietly when location is off for the app, with a way to Settings, and shows no dot", async () => {
      mockPermission = { granted: false, canAskAgain: false };
      const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
      try {
        await show(<SceneScreen />);
        await screen.findByRole("header", { name: "For you" });
        mockAnimateToRegion.mockClear();
        await fireEvent.press(screen.getByRole("button", { name: "Show where I am" }));
        expect(await screen.findByText(DENIED_NOTE)).toBeTruthy();
        expect(mockAnimateToRegion).not.toHaveBeenCalled();
        expect(screen.getByTestId("event-map").props.showsUserLocation).toBe(false);
        await fireEvent.press(screen.getByRole("button", { name: "Open Settings" }));
        expect(settings).toHaveBeenCalledTimes(1);
      } finally {
        settings.mockRestore();
      }
    });
  });

  describe("the open feed's Map button", () => {
    const scrollTo = (y: number) =>
      fireEvent.scroll(screen.getByTestId("scene-feed"), { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 390, height: 4000 }, layoutMeasurement: { width: 390, height: 800 } } });
    const mapButton = () => screen.getByTestId("map-button", { includeHiddenElements: true });

    it("gets out of the way a second into a scroll down, and comes back on a scroll up", async () => {
      await show(<SceneScreen />);
      await screen.findByRole("header", { name: "For you" });
      await fireEvent.press(screen.getByRole("button", { name: "Show all events" }));
      await scrollTo(120);
      await scrollTo(240);
      // Not yet: it goes a second into the scroll (the fade runs on the UI thread, which Jest doesn't have).
      await act(async () => void jest.advanceTimersByTime(MAP_BUTTON_HIDE_MS - 100));
      expect(screen.getByRole("button", { name: "Map" })).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(100));
      expect(mapButton().props.pointerEvents).toBe("none");
      expect(screen.queryByRole("button", { name: "Map" })).toBeNull();
      await scrollTo(200);
      expect(mapButton().props.pointerEvents).toBe("box-none");
      expect(screen.getByRole("button", { name: "Map" })).toBeTruthy();
      // Gone again, then back at the top.
      await scrollTo(600);
      await act(async () => void jest.advanceTimersByTime(MAP_BUTTON_HIDE_MS));
      expect(screen.queryByRole("button", { name: "Map" })).toBeNull();
      await scrollTo(0);
      expect(screen.getByRole("button", { name: "Map" })).toBeTruthy();
    });

    it("stays with a screen reader on (it's the way back to the map)", async () => {
      const reader = jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
      try {
        await show(<SceneScreen />);
        await screen.findByRole("header", { name: "For you" });
        await act(async () => undefined);
        await fireEvent.press(screen.getByRole("button", { name: "Show all events" }));
        await scrollTo(120);
        await scrollTo(400);
        await act(async () => void jest.advanceTimersByTime(MAP_BUTTON_HIDE_MS * 2));
        expect(screen.getByRole("button", { name: "Map" })).toBeTruthy();
      } finally {
        reader.mockResolvedValue(false);
      }
    });
  });
});
