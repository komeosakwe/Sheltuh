import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE } from "~/api/client";
import SceneScreen from "~/app/(fan)/(tabs)/index";
import EventScreen from "~/app/(fan)/events/[slug]";
import { eventCache } from "~/fan/event-cache";
import { PRICE_OPEN_STOP } from "~/fan/filters";
import { PaletteScope } from "~/theme/palette";
import { brand, dark, light } from "~/theme/tokens";
import { fakeApi, publicEvent, queryOf, ticket } from "./fan-fixtures";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useScrollToTop: jest.fn(),
  useNavigation: () => ({ getState: () => undefined }),
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

async function show(element: ReactElement) {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>{element}</PaletteScope>
    </SafeAreaProvider>,
  );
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
  await fireEvent.press(screen.getByRole("button", { name: "Show events, Free" }));
}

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

  it("keeps Latte's look (Search alone takes the brand guide's): orange pills and prices, the white sheet", async () => {
    mockApi = fakeApi(() => ({ items: [publicEvent(1, { title: "Here & Now" })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Here & Now, / });
    // The card's all-inclusive price in orange (factTone "signal").
    expect(screen.getByText("A$24.88")).toHaveStyle({ color: brand.signal });

    await fireEvent.press(screen.getByRole("button", { name: "When, any" }));
    // The white sheet with its grabber, and the selected chip an orange pill with no dots.
    expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: light.card });
    expect(screen.getByTestId("sheet-grabber")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Any" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: 999 });
    expect(screen.queryAllByTestId("dots", { includeHiddenElements: true })).toHaveLength(0);
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    expect(await screen.findByRole("button", { name: "When, Tonight" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: 999 });
  });

  it("filters by When, Price and Scene through their sheets, and reloads from the top each time", async () => {
    mockApi = fakeApi((path) => {
      const query = queryOf(path);
      if (query.pricing === "free") return { items: [publicEvent(2, { title: "Zine Fair", ticketTypes: [ticket({ priceCents: 0 })] })] };
      return { items: [publicEvent(1, { title: "Tonight's gig", startsAt: "2026-11-11T09:00:00.000Z", endsAt: "2026-11-11T12:00:00.000Z" }), publicEvent(4)] };
    });
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Tonight's gig, / });

    await fireEvent.press(screen.getByRole("button", { name: "When, any" }));
    expect(screen.getByRole("header", { name: "When" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    expect(await screen.findByRole("header", { name: "For you tonight" })).toBeTruthy();
    expect(queryOf(mockApi.calls[1]?.path ?? "").limit).toBe("50");
    // Tonight is checked on the phone: the Saturday event isn't shown.
    expect(screen.getByRole("link", { name: /^Tonight's gig, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Event 4, / })).toBeNull();
    expect(screen.getByRole("button", { name: "When, Tonight" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "When, Tonight" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Any" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Price, any" }));
    await applyFreeOnly();
    expect(await screen.findByRole("link", { name: /^Zine Fair, / })).toBeTruthy();
    expect(queryOf(mockApi.calls.at(-1)?.path ?? "").pricing).toBe("free");
    expect(screen.getByRole("button", { name: "Price, Free" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Scene, any" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Art" }));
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
    await fireEvent.press(screen.getByRole("button", { name: "Show events, Free" }));
    expect(screen.queryByRole("header", { name: "Price" })).toBeNull();
    expect(mockApi.calls).toHaveLength(reads);
    expect(screen.getByRole("link", { name: /^Event 1, / })).toBeTruthy();
  });

  it("filters by a price range from the Price sheet's slider, on the all-inclusive price", async () => {
    // A$23 is A$24.88 all in; A$40 is A$42.90.
    mockApi = fakeApi(() => ({ items: [publicEvent(1), publicEvent(2, { title: "Big Night", ticketTypes: [ticket({ priceCents: 4000 })] })] }));
    await show(<SceneScreen />);
    await screen.findByRole("link", { name: /^Big Night, / });
    await fireEvent.press(screen.getByRole("button", { name: "Price, any" }));
    expect(screen.getByRole("header", { name: "Price" })).toBeTruthy();
    expect(screen.getByRole("adjustable", { name: "Minimum price" }).props.accessibilityValue).toEqual({ text: "Free" });
    expect(screen.getByRole("adjustable", { name: "Maximum price" }).props.accessibilityValue).toEqual({ text: "A$100+" });
    expect(screen.getByText("Any price")).toBeTruthy();

    // Down to A$30: the button says the chosen range, and applying it reloads from the top.
    await slide("Maximum price", "decrement", PRICE_OPEN_STOP - 6);
    expect(screen.getByRole("adjustable", { name: "Maximum price" }).props.accessibilityValue).toEqual({ text: "A$30" });
    expect(screen.getByText("Free → A$30")).toBeTruthy();
    const reads = mockApi.calls.length;
    await fireEvent.press(screen.getByRole("button", { name: "Show events, Free to A$30" }));
    expect(screen.queryByRole("header", { name: "Price" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Price, Free to A$30" })).toBeTruthy();
    // The chip and the line under the heading.
    expect(screen.getAllByText("Free – A$30")).toHaveLength(2);
    // Checked on the phone: no pricing param, the checked page size, and A$42.90 is out.
    const query = queryOf(mockApi.calls[reads]?.path ?? "");
    expect(query.pricing).toBeUndefined();
    expect(query.limit).toBe("50");
    expect(screen.getByRole("link", { name: /^Event 1, / })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Big Night, / })).toBeNull();

    // Reset puts the draft back to any price; closing without applying keeps what was applied.
    await fireEvent.press(screen.getByRole("button", { name: "Price, Free to A$30" }));
    expect(screen.getByText("Free → A$30")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Reset price" }));
    expect(screen.getByText("Any price")).toBeTruthy();
    expect(screen.getByRole("adjustable", { name: "Maximum price" }).props.accessibilityValue).toEqual({ text: "A$100+" });
    // VoiceOver's escape (the scrim and Android's back close it the same way).
    await fireEvent(screen.getByTestId("sheet-panel"), "accessibilityEscape");
    expect(screen.getByRole("button", { name: "Price, Free to A$30" })).toBeTruthy();
    expect(mockApi.calls.length).toBe(reads + 1);

    // Above Free: the API is asked for paid events only.
    await fireEvent.press(screen.getByRole("button", { name: "Price, Free to A$30" }));
    expect(screen.getByText("Free → A$30")).toBeTruthy();
    await slide("Minimum price", "increment", 2);
    await fireEvent.press(screen.getByRole("button", { name: "Show events, A$10 to A$30" }));
    expect(await screen.findByRole("button", { name: "Price, A$10 to A$30" })).toBeTruthy();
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
    expect(screen.getByRole("button", { name: "Buy tickets · From A$24.88" })).toBeTruthy();
    // ...and reads it again (alongside the page's going count and view beacon).
    expect(mockApi.calls.map((call) => call.path)).toContain("/events/slug/here-and-now");
  });
});
