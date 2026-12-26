import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { AccessibilityInfo, TextInput } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import SearchScreen from "~/app/(fan)/(tabs)/search";
import { eventCache } from "~/fan/event-cache";
import { createRecentSearches, type RecentSearches } from "~/fan/recent-searches";
import { PRICE_OPEN_STOP } from "~/fan/filters";
import { requestSearchFocus, requestSearchScene } from "~/fan/search-focus";
import { DEBOUNCE_MS } from "~/fan/useSearch";
import { PaletteScope } from "~/theme/palette";
import { brand, dark, figma, radius, strokeControl } from "~/theme/tokens";
import { fakeApi, publicEvent, queryOf, ticket } from "./fan-fixtures";

const mockPush = jest.fn();
type FocusEffect = () => void | (() => void);
/** Each mounted screen's focus effect, run again by `refocus()` (the tab coming back into view). */
const mockRefocus = new Set<() => void>();
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
    useScrollToTop: jest.fn(),
    // As expo-router's: runs when the screen comes into view (here: on mount, and on each refocus()).
    useFocusEffect: (effect: FocusEffect) =>
      useEffect(() => {
        let cleanup = effect();
        const again = () => {
          if (typeof cleanup === "function") cleanup();
          cleanup = effect();
        };
        mockRefocus.add(again);
        return () => {
          mockRefocus.delete(again);
          if (typeof cleanup === "function") cleanup();
        };
      }, [effect]),
  };
});

/** The tab goes out of view and comes back. */
async function refocus() {
  await act(async () => {
    for (const again of [...mockRefocus]) again();
  });
}

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The phone's recent searches, in memory: each test starts from its own.
let mockRecent: RecentSearches;
let savedRecent: string | null;
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

// The phone's text size: large (at or past LARGE_TEXT_SCALE) when set.
let mockLargeText = false;
jest.mock("~/fan/large-text", () => ({ ...jest.requireActual<typeof import("~/fan/large-text")>("~/fan/large-text"), useLargeText: () => mockLargeText }));

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");

async function show() {
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } }}>
      <PaletteScope palette={dark}>
        <SearchScreen />
      </PaletteScope>
    </SafeAreaProvider>,
  );
}

const field = () => screen.getByLabelText("Search events");
/** The calls that searched (with `q`), as query objects. */
const searches = () => mockApi.calls.filter((call) => queryOf(call.path).q !== undefined);
const lastQuery = () => queryOf(mockApi.calls.at(-1)?.path ?? "");

/** The Filters sheet's price thumbs' values, minimum then maximum: ["Free", "A$100+"] for any price. */
const priceThumbs = () =>
  (["Minimum price", "Maximum price"] as const).map((name) => screen.getByRole("adjustable", { name }).props.accessibilityValue?.text);
const ANY_PRICE_THUMBS = ["Free", "A$100+"];

/** Moves a price thumb `times` stops, as a screen reader's swipes do. */
async function slide(name: "Minimum price" | "Maximum price", actionName: "increment" | "decrement", times: number) {
  for (let step = 0; step < times; step += 1) {
    await fireEvent(screen.getByRole("adjustable", { name }), "accessibilityAction", { nativeEvent: { actionName } });
  }
}

/** In the open Filters sheet: the price's maximum all the way down to Free (free events only). */
const pickFreeOnly = () => slide("Maximum price", "decrement", PRICE_OPEN_STOP);

/** The Filters sheet's scrim: outside the modal panel, so hidden from queries that respect it; the first "Close". */
const scrim = () => screen.getAllByRole("button", { name: "Close", includeHiddenElements: true })[0];

/** A row's leading mark (a host's logo, an event's image): the row's first child. */
type Element = ReturnType<typeof screen.getByRole>;
function leading(row: Element): Element {
  const first = row.children[0];
  if (first === undefined || typeof first === "string") throw new Error("The row has no leading mark");
  return first;
}

/** The brand guide's selected mark inside `element`, the two dots: App v8's orange selections carry none. */
const dotsIn = (element: Element) => within(element).queryAllByTestId("dots", { includeHiddenElements: true });

/** The Filters sheet's Done. */
const showEvents = () => fireEvent.press(screen.getByRole("button", { name: "Done, show events" }));

async function type(text: string) {
  await fireEvent(field(), "focus");
  await fireEvent.changeText(field(), text);
}

async function pause(ms = DEBOUNCE_MS) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

async function submit() {
  await fireEvent(field(), "submitEditing");
  await fireEvent(field(), "blur");
}

/** Events by path: each search gets `search(q, query)`. */
function route({ search }: { search: (q: string, query: Record<string, string>, options: RequestOptions) => unknown }) {
  return (path: string, options: RequestOptions) => {
    const query = queryOf(path);
    return search(query.q ?? "", query, options);
  };
}

describe("Search", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockPush.mockClear();
    mockLargeText = false;
    savedRecent = null;
    mockRecent = createRecentSearches({
      read: async () => savedRecent,
      write: async (text) => {
        savedRecent = text;
      },
      remove: async () => {
        savedRecent = null;
      },
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("starts with recent searches and Browse by type, asks the API nothing, and removes one recent search", async () => {
    savedRecent = JSON.stringify(["Zine fair", "Northcote tonight"]);
    mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
    await show();
    expect(await screen.findByRole("button", { name: "Search again: Zine fair" })).toBeTruthy();
    expect(screen.getAllByRole("header").map((header) => header.props.children)).toEqual(["Search", "Recent searches", "Browse by type"]);
    // Each type goes to results: buttons, not radios.
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    for (const scene of ["Live music", "Art", "Workshop", "Pop-up", "Theatre"]) expect(screen.getByRole("button", { name: scene })).toBeTruthy();
    // App v8 has no Coming up here: nothing is read until there's something to search for.
    expect(mockApi.calls).toHaveLength(0);

    // Remove, muted and underlined, takes that one search off the phone's list.
    expect(screen.getAllByText("Remove")[0]).toHaveStyle({ color: dark.muted, textDecorationLine: "underline" });
    await fireEvent.press(screen.getByRole("button", { name: "Remove Zine fair from recent searches" }));
    expect(screen.queryByRole("button", { name: "Search again: Zine fair" })).toBeNull();
    expect(screen.getByRole("button", { name: "Search again: Northcote tonight" })).toBeTruthy();
    expect(await mockRecent.list()).toEqual(["Northcote tonight"]);
    expect(savedRecent).toBe(JSON.stringify(["Northcote tonight"]));

    // The last one gone: no Recent searches heading.
    await fireEvent.press(screen.getByRole("button", { name: "Remove Northcote tonight from recent searches" }));
    expect(screen.queryByRole("header", { name: "Recent searches" })).toBeNull();
    expect(await mockRecent.list()).toEqual([]);
  });

  it("asks nothing under 2 characters, and asks once typing has paused for 300 ms", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1, { title: "Late Jazz" })] }) }));
    await show();
    await type("j");
    await pause(1000);
    expect(searches()).toHaveLength(0);

    await fireEvent.changeText(field(), "ja");
    await pause(DEBOUNCE_MS - 1);
    await fireEvent.changeText(field(), "jaz");
    await pause(DEBOUNCE_MS - 1);
    expect(searches()).toHaveLength(0);
    await pause(1);
    expect(searches()).toHaveLength(1);
    expect(queryOf(searches()[0]?.path ?? "")).toEqual({ upcoming: "1", q: "jaz", limit: "20" });
    expect(searches()[0]?.options.auth).toBe(false);
    expect(await screen.findByRole("link", { name: "Late Jazz, Sat 14 Nov · Coburg North" })).toBeTruthy();
  });

  it("cancels the request still out when the words change, and never shows its late answer", async () => {
    let answerOld: (value: unknown) => void = () => undefined;
    mockApi = fakeApi(
      route({
        search: (q) => (q === "jaz" ? new Promise((resolve) => (answerOld = resolve)) : { items: [publicEvent(2, { title: "New answer" })] }),
      }),
    );
    await show();
    await type("jaz");
    await pause();
    expect(screen.getByTestId("search-suggestions").props.accessibilityState).toMatchObject({ busy: true });
    await fireEvent.changeText(field(), "jazz");
    expect(searches()[0]?.options.signal?.aborted).toBe(true);
    await pause();
    expect(await screen.findByRole("link", { name: /^New answer, / })).toBeTruthy();
    expect(screen.getByTestId("search-suggestions").props.accessibilityState).toMatchObject({ busy: false });
    await act(async () => answerOld({ items: [publicEvent(1, { title: "Old answer" })] }));
    expect(screen.queryByRole("link", { name: /^Old answer, / })).toBeNull();
    expect(screen.getByRole("link", { name: /^New answer, / })).toBeTruthy();
  });

  it("groups suggestions as Recent, Scenes, Hosts and Events; a scene shows its results", async () => {
    savedRecent = JSON.stringify(["art fair", "jazz"]);
    mockApi = fakeApi(
      route({
        search: (q, query) =>
          q === "art"
            ? {
                items: [
                  publicEvent(1, { title: "Art after dark", organiserName: "Smart Art House", organiserId: "22222222-2222-4222-8222-222222222222" }),
                  publicEvent(2, { title: "Art walk", organiserName: "Smart Art House", organiserId: "22222222-2222-4222-8222-222222222222" }),
                  publicEvent(3, { title: "Paint and sip", description: "art", organiserName: "Studio Nine" }),
                ],
              }
            : query.category === "art"
              ? { items: [publicEvent(4, { title: "Gallery night", category: "art" })] }
              : { items: [] },
      }),
    );
    await show();
    await type("art");
    await pause();
    await screen.findByRole("link", { name: /^Art after dark, / });
    expect(screen.getAllByRole("header").map((header) => header.props.children)).toEqual(["Search", "Recent", "Scenes", "Hosts", "Events"]);
    expect(screen.getByRole("button", { name: "Search again: art fair" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Search again: jazz" })).toBeNull();
    // One row per host whose name has the words; Studio Nine's event matched on its description only.
    expect(screen.getAllByRole("button", { name: /^Host: / }).map((row) => row.props.accessibilityLabel)).toEqual(["Host: Smart Art House"]);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    // G1: square host logos (40) and event thumbnails (48), radius 8 (App v8's thumbShape "control").
    expect(leading(screen.getByRole("button", { name: "Host: Smart Art House" }))).toHaveStyle({ width: 40, borderRadius: radius.control });
    expect(leading(screen.getByRole("link", { name: /^Art after dark, / }))).toHaveStyle({ width: 48, borderRadius: radius.control });

    await fireEvent.press(screen.getByRole("button", { name: "Scene: Art" }));
    expect(await screen.findByRole("link", { name: /^Gallery night, / })).toBeTruthy();
    // G3: result rows keep radius 8 images, and their dates orange (App v8's factTone "signal").
    expect(leading(screen.getByRole("link", { name: /^Gallery night, / }))).toHaveStyle({ width: 80, borderRadius: radius.control });
    expect(screen.getByText("Sat 14 Nov · 5pm")).toHaveStyle({ color: brand.signal });
    expect(lastQuery()).toEqual({ upcoming: "1", category: "art", limit: "20" });
    expect(field().props.value).toBe("");
    // The type counts on the filter button, and the top bar offers Clear.
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "1 set" });
    expect(screen.getByRole("button", { name: "Clear all filters" })).toBeTruthy();
  });

  it("a host's suggestion opens their page, and remembers the words typed", async () => {
    const organiserId = "22222222-2222-4222-8222-222222222222";
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1, { organiserName: "Smart Art House", organiserId })] }) }));
    await show();
    await type("smart");
    await pause();
    const searches = mockApi.calls.length;
    await fireEvent.press(await screen.findByRole("button", { name: "Host: Smart Art House" }));
    expect(mockPush.mock.calls).toEqual([[{ pathname: "/organisers/[organiserId]", params: { organiserId } }]]);
    expect(mockApi.calls).toHaveLength(searches);
    expect(await mockRecent.list()).toEqual(["smart"]);
  });

  it("shows results after Search on the keyboard, remembers the words, and says when nothing matches", async () => {
    mockApi = fakeApi(route({ search: (q) => (q === "zine" ? { items: [publicEvent(1, { title: "Zine fair" })] } : { items: [] }) }));
    await show();
    await type("zine");
    await submit();
    expect(await screen.findByRole("link", { name: /^Zine fair, Sat 14 Nov · 5pm, .*, A\$24\.88$/ })).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", q: "zine", limit: "20" });
    expect(screen.getByTestId("search-results")).toBeTruthy();
    expect(screen.getByTestId("going-line", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText("That’s everything for now.")).toBeTruthy();
    expect(await mockRecent.list()).toEqual(["zine"]);
    // Submitted before the pause was over: no suggestions request as well.
    await pause(1000);
    expect(searches()).toHaveLength(1);

    await type("zzz");
    await pause();
    expect(await screen.findByText("Nothing matches “zzz”. Try another word.")).toBeTruthy();
    await submit();
    expect(await screen.findByRole("header", { name: "Nothing matches “zzz”" })).toBeTruthy();
    expect(screen.getByText("Try another word or fewer filters.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(await mockRecent.list()).toEqual(["zzz", "zine"]);
  });

  it("opens an event from a suggestion, and searches again from a recent search", async () => {
    savedRecent = JSON.stringify(["zine"]);
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1, { slug: "here-and-now", title: "Here & Now" })] }) }));
    await show();
    await type("here");
    await pause();
    await fireEvent.press(await screen.findByRole("link", { name: /^Here & Now, / }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "here-and-now" } });
    expect(await mockRecent.list()).toEqual(["here", "zine"]);

    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(field().props.value).toBe("");
    await fireEvent.press(await screen.findByRole("button", { name: "Search again: zine" }));
    expect(await screen.findByTestId("search-results")).toBeTruthy();
    expect(lastQuery()).toMatchObject({ q: "zine" });
  });

  it("applies the filter sheet's draft on Done or on close, and resets it", async () => {
    mockApi = fakeApi(
      route({
        search: (q, query) => ({
          items:
            query.pricing === "free"
              ? [publicEvent(2, { title: "Free zine swap", ticketTypes: [ticket({ priceCents: 0 })] })]
              : [publicEvent(1, { title: "Tonight's gig", startsAt: "2026-11-11T09:00:00.000Z", endsAt: "2026-11-11T12:00:00.000Z" }), publicEvent(3)],
        }),
      }),
    );
    await show();
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "none" });

    // Closed with nothing changed: nothing applied, no results.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByRole("header", { name: "Filters" })).toBeTruthy();
    // The scrim (outside the modal panel, so hidden from queries that respect it).
    await fireEvent.press(scrim());
    expect(screen.queryByRole("header", { name: "Filters" })).toBeNull();
    expect(screen.queryByTestId("search-results")).toBeNull();

    // Closed without Done: the draft is applied all the same, as the feed's sheets apply at once.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await pickFreeOnly();
    await fireEvent.press(scrim());
    expect(screen.queryByRole("header", { name: "Filters" })).toBeNull();
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "1 set" });
    expect(screen.getByTestId("search-results")).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", pricing: "free", limit: "20" });

    // Applied: Free and Tonight, results without words.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    expect(priceThumbs()).toEqual(["Free", "Free"]);
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    await fireEvent.press(screen.getByRole("button", { name: "Pick dates" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Saturday, 14 November" }));
    expect(screen.getByRole("radio", { name: "Tonight" }).props.accessibilityState).toMatchObject({ checked: false });
    // App v8's selected day: orange, radius 8, no dots.
    const day = screen.getByRole("radio", { name: "Saturday, 14 November" });
    expect(day).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
    expect(dotsIn(day)).toHaveLength(0);
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    // App v8's selected chip: orange, radius 8, a black label, no dots.
    const tonight = screen.getByRole("radio", { name: "Tonight" });
    expect(tonight).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
    expect(within(tonight).getByText("Tonight")).toHaveStyle({ color: brand.signalForeground });
    expect(dotsIn(tonight)).toHaveLength(0);
    await showEvents();
    expect(screen.queryByRole("header", { name: "Filters" })).toBeNull();
    expect(lastQuery()).toEqual({ upcoming: "1", pricing: "free", limit: "50" });
    const filtersButton = screen.getByRole("button", { name: "Filters" });
    expect(filtersButton.props.accessibilityValue).toEqual({ text: "2 set" });
    // The filter button, once set: orange, no dots.
    expect(filtersButton).toHaveStyle({ backgroundColor: brand.signal });
    expect(dotsIn(filtersButton)).toHaveLength(0);
    // The top bar's chips say what's set, orange.
    expect(screen.getByRole("button", { name: "Date, Tonight" })).toHaveStyle({ backgroundColor: brand.signal, borderRadius: radius.control });
    expect(screen.getByRole("button", { name: "Price, Free" })).toBeTruthy();

    // Taking Tonight off from its chip reads again without it.
    await fireEvent.press(screen.getByRole("button", { name: "Date, Tonight" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    expect(await screen.findByRole("link", { name: /^Free zine swap, / })).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", pricing: "free", limit: "20" });

    // Reset clears the draft, and says so; Done with nothing set leaves results.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Reset filters" }));
    expect(announce).toHaveBeenCalledWith("Filters reset");
    announce.mockRestore();
    expect(priceThumbs()).toEqual(ANY_PRICE_THUMBS);
    await showEvents();
    expect(screen.queryByTestId("search-results")).toBeNull();
    expect(screen.getByRole("header", { name: "Browse by type" })).toBeTruthy();
  });

  it("says when nothing matches the filters, and clears them", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await pickFreeOnly();
    await showEvents();
    expect(await screen.findByRole("header", { name: "Nothing matches these filters" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByTestId("search-results")).toBeNull();
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "none" });
  });

  it("shows a scene's events when an event page's See all asks for them, in place of the last search", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1, { title: "Zine fair" })] }) }));
    await show();
    await fireEvent.changeText(field(), "zine");
    await fireEvent(field(), "submitEditing");
    await screen.findByText("Zine fair");
    requestSearchScene("live-music");
    await refocus();
    expect(lastQuery()).toEqual({ upcoming: "1", category: "live-music", limit: "20" });
    expect(field().props.value).toBe("");
    // Once: coming back later leaves what's there.
    const calls = mockApi.calls.length;
    await refocus();
    expect(mockApi.calls).toHaveLength(calls);
  });

  it("strokes the field 1.5pt white at rest (App v8's hairline fails WCAG 1.4.11), and 2pt orange while it's focused", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
    await show();
    const box = () => screen.getByTestId("search-field");
    expect(box()).toHaveStyle({ backgroundColor: figma.glass, borderColor: dark.foreground, borderWidth: strokeControl, paddingLeft: 14.5, minHeight: 40 });
    await fireEvent(field(), "focus");
    // The text stays put: the padding gives back what the stroke takes.
    expect(box()).toHaveStyle({ borderColor: brand.signal, borderWidth: 2, paddingLeft: 14 });
    await fireEvent(field(), "blur");
    expect(box()).toHaveStyle({ borderColor: dark.foreground, borderWidth: strokeControl, paddingLeft: 14.5 });
  });

  it("is App v8's raised sheet: Reset in the header over one Done, Reset only clearing the choices", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1)] }) }));
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    // The raised dark panel with its grabber.
    expect(screen.getByTestId("sheet-panel")).toHaveStyle({ backgroundColor: figma.raised });
    expect(screen.getByTestId("sheet-grabber")).toHaveStyle({ backgroundColor: figma.handle });
    // Reset in the header, no Clear pair.
    expect(screen.queryByRole("button", { name: "Clear all filters" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reset filters" })).toBeTruthy();
    // One orange Done, with no count on it (the API gives none).
    expect(screen.getByRole("button", { name: "Done, show events" })).toHaveStyle({ backgroundColor: brand.signal });

    await pickFreeOnly();
    await showEvents();
    expect(screen.queryByRole("header", { name: "Filters" })).toBeNull();
    expect(lastQuery()).toEqual({ upcoming: "1", pricing: "free", limit: "20" });
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "1 set" });

    // Reset empties the choices and says so, but the sheet stays open and nothing is read again.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    const calls = mockApi.calls.length;
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Reset filters" }));
    expect(announce).toHaveBeenCalledWith("Filters reset");
    announce.mockRestore();
    expect(screen.getByRole("header", { name: "Filters" })).toBeTruthy();
    expect(priceThumbs()).toEqual(ANY_PRICE_THUMBS);
    expect(mockApi.calls).toHaveLength(calls);

    // Closing with the scrim applies the choices, as every other close does.
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    await fireEvent.press(scrim());
    expect(screen.queryByRole("header", { name: "Filters" })).toBeNull();
    expect(lastQuery()).toEqual({ upcoming: "1", limit: "50" });
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "1 set" });
    expect(screen.getByRole("button", { name: "Date, Tonight" })).toBeTruthy();
  });

  it("says why results couldn't load, and Try again loads them", async () => {
    let fail = true;
    mockApi = fakeApi(
      route({
        search: () => {
          if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
          return { items: [publicEvent(1)] };
        },
      }),
    );
    await show();
    await type("zine");
    await submit();
    expect(await screen.findByRole("header", { name: "Couldn’t search" })).toBeTruthy();
    expect(screen.getByText(OFFLINE_MESSAGE)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Event 1, / })).toBeTruthy();
  });

  it("says when suggestions couldn't load, keeping the phone's own groups, and Try again asks again", async () => {
    savedRecent = JSON.stringify(["live gigs"]);
    let fail = true;
    mockApi = fakeApi(
      route({
        search: () => {
          if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
          return { items: [publicEvent(1, { title: "Live at the Tote" })] };
        },
      }),
    );
    await show();
    await type("live");
    await pause();
    expect(await screen.findByText(`Couldn’t search. ${OFFLINE_MESSAGE}`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search again: live gigs" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scene: Live music" })).toBeTruthy();

    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try searching again" }));
    expect(screen.queryByText(`Couldn’t search. ${OFFLINE_MESSAGE}`)).toBeNull();
    await pause();
    expect(await screen.findByRole("link", { name: /^Live at the Tote, / })).toBeTruthy();
    expect(searches()).toHaveLength(2);
    expect(queryOf(searches()[1]?.path ?? "")).toEqual({ upcoming: "1", q: "live", limit: "20" });
  });

  it("keeps the results while the field is focused with the words searched for, and suggests once they change", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1, { title: "Zine fair" })] }) }));
    await show();
    await type("zine");
    await submit();
    await screen.findByRole("link", { name: /^Zine fair, / });
    const asked = mockApi.calls.length;

    // Focused, and blurred again, with the same words: the same results, nothing asked again.
    await fireEvent(field(), "focus");
    expect(screen.getByTestId("search-results")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Zine fair, / })).toBeTruthy();
    await pause(1000);
    await fireEvent(field(), "blur");
    await pause(1000);
    expect(screen.getByTestId("search-results")).toBeTruthy();
    expect(mockApi.calls).toHaveLength(asked);

    // New words: suggestions for them.
    await fireEvent(field(), "focus");
    await fireEvent.changeText(field(), "zines");
    expect(screen.queryByTestId("search-results")).toBeNull();
    expect(screen.getByTestId("search-suggestions")).toBeTruthy();
  });

  it("drops the earlier words' events when the suggestions for new ones fail", async () => {
    savedRecent = JSON.stringify(["live music late"]);
    mockApi = fakeApi(
      route({
        search: (q) => {
          if (q === "live") return { items: [publicEvent(1, { title: "Live at the Tote", organiserName: "Live Music Co" })] };
          throw new ApiError(0, OFFLINE_MESSAGE);
        },
      }),
    );
    await show();
    await type("live");
    await pause();
    expect(await screen.findByRole("link", { name: /^Live at the Tote, / })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Host: Live Music Co" })).toBeTruthy();

    await fireEvent.changeText(field(), "live music");
    await pause();
    expect(await screen.findByText(`Couldn’t search. ${OFFLINE_MESSAGE}`)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Live at the Tote, / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Host: Live Music Co" })).toBeNull();
    // The phone's own groups stay.
    expect(screen.getByRole("button", { name: "Search again: live music late" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scene: Live music" })).toBeTruthy();
  });

  it("says each status with VoiceOver too", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    try {
      mockApi = fakeApi((path) => {
        if (queryOf(path).q === "zzz") return { items: [] };
        throw new ApiError(0, OFFLINE_MESSAGE);
      });
      await show();

      await type("zzz");
      await pause();
      await screen.findByText("Nothing matches “zzz”. Try another word.");
      expect(announce).toHaveBeenCalledWith("Nothing matches “zzz”. Try another word.");

      await fireEvent.changeText(field(), "jazz");
      await pause();
      await screen.findByText(`Couldn’t search. ${OFFLINE_MESSAGE}`);
      expect(announce).toHaveBeenCalledWith(`Couldn’t search. ${OFFLINE_MESSAGE}`);
    } finally {
      announce.mockRestore();
    }
  });

  it("doesn't read the results again when the same filters are applied", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(2, { title: "Free zine swap", ticketTypes: [ticket({ priceCents: 0 })] })] }) }));
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await pickFreeOnly();
    await showEvents();
    await screen.findByRole("link", { name: /^Free zine swap, / });
    const asked = mockApi.calls.length;

    // The same filters again (a new draft: any price, then Free only once more).
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await slide("Maximum price", "increment", PRICE_OPEN_STOP);
    await pickFreeOnly();
    await showEvents();
    await pause(1000);
    expect(mockApi.calls).toHaveLength(asked);
    expect(screen.getByRole("link", { name: /^Free zine swap, / })).toBeTruthy();
  });

  it("remembers words searched with the filter sheet", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
    await show();
    await type("zine");
    await fireEvent(field(), "blur");
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await pickFreeOnly();
    await showEvents();
    expect(lastQuery()).toEqual({ upcoming: "1", q: "zine", pricing: "free", limit: "20" });
    expect(await mockRecent.list()).toEqual(["zine"]);
  });

  it("says the results once each search settles, and when nothing matches (with filters or not)", async () => {
    // React Native's Jest setup makes this a mock already, so spying returns the same one: its calls are cleared here.
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined).mockClear();
    const said = (message: string) => announce.mock.calls.filter(([text]) => text === message).length;
    try {
      mockApi = fakeApi(
        route({
          search: (q, query) =>
            q === "zine" && !query.pricing
              ? { items: [publicEvent(1, { title: "Zine fair" })] }
              : !q && query.pricing === "free"
                ? { items: [publicEvent(2, { title: "Free zine swap", ticketTypes: [ticket({ priceCents: 0 })] })] }
                : { items: [] },
        }),
      );
      await show();
      await type("zine");
      await submit();
      await screen.findByRole("link", { name: /^Zine fair, / });
      expect(said("Showing results for “zine”")).toBe(1);
      // Focused and left again with the same words: the same search, not said again.
      await fireEvent(field(), "focus");
      await fireEvent(field(), "blur");
      await pause(1000);
      expect(said("Showing results for “zine”")).toBe(1);

      await type("zzz");
      await submit();
      expect(await screen.findByRole("header", { name: "Nothing matches “zzz”" })).toBeTruthy();
      expect(said("Nothing matches “zzz”.")).toBe(1);

      // The same words with a filter: a new search.
      await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
      await pickFreeOnly();
      await showEvents();
      expect(await screen.findByRole("header", { name: "Nothing matches “zzz” with these filters" })).toBeTruthy();
      expect(said("Nothing matches “zzz” with these filters.")).toBe(1);

      // The filter alone (the words cancelled).
      await fireEvent(field(), "focus");
      await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
      await screen.findByRole("link", { name: /^Free zine swap, / });
      expect(said("Showing events for these filters")).toBe(1);
    } finally {
      announce.mockRestore();
    }
  });

  describe("VoiceOver's focus, when the control it was on goes", () => {
    let sent: jest.SpyInstance;
    beforeEach(() => {
      sent = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined).mockClear();
    });
    afterEach(() => sent.mockRestore());

    /** The element focus was last sent to, a frame on: its label (or its text, for a heading). */
    async function focused(): Promise<string | undefined> {
      await pause(20);
      const target: unknown = sent.mock.calls.at(-1)?.[0];
      if (!target || typeof target !== "object" || !("props" in target)) return undefined;
      const props = target.props as { accessibilityLabel?: string; children?: unknown };
      return props.accessibilityLabel ?? (typeof props.children === "string" ? props.children : undefined);
    }

    it("moves from Cancel to the Filters button", async () => {
      mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
      await show();
      await type("zine");
      await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
      expect(await focused()).toBe("Filters");
    });

    it("moves from Clear filters in the results to the Filters button", async () => {
      mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
      await show();
      await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
      await pickFreeOnly();
      await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
      await showEvents();
      await screen.findByRole("header", { name: "Nothing matches these filters" });
      sent.mockClear();
      await fireEvent.press(screen.getByRole("button", { name: "Clear filters" }));
      expect(screen.queryByTestId("search-results")).toBeNull();
      expect(await focused()).toBe("Filters");
    });


    it("moves from the last recent search's Remove to the Browse by type heading", async () => {
      savedRecent = JSON.stringify(["jazz"]);
      mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
      await show();
      await fireEvent.press(await screen.findByRole("button", { name: "Remove jazz from recent searches" }));
      expect(await focused()).toBe("Browse by type");
    });
  });

  it("asks for suggestions with the filters set, once per pause, and says the filters while typing", async () => {
    mockApi = fakeApi(
      route({
        search: () => ({
          items: [
            publicEvent(1, { title: "Free gig tonight", startsAt: "2026-11-11T09:00:00.000Z", endsAt: "2026-11-11T12:00:00.000Z", ticketTypes: [ticket({ priceCents: 0 })] }),
            publicEvent(2, { title: "Free gig Saturday", ticketTypes: [ticket({ priceCents: 0 })] }),
          ],
        }),
      }),
    );
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await pickFreeOnly();
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    await showEvents();
    await screen.findByRole("link", { name: /^Free gig tonight, / });

    await type("gig");
    expect(screen.getByText("Filters: Tonight · Free")).toBeTruthy();
    await pause();
    expect(await screen.findByRole("link", { name: /^Free gig tonight, / })).toBeTruthy();
    // Tonight is checked on the phone, on the one page asked for.
    expect(screen.queryByRole("link", { name: /^Free gig Saturday, / })).toBeNull();
    expect(searches()).toHaveLength(1);
    expect(queryOf(searches()[0]?.path ?? "")).toEqual({ upcoming: "1", q: "gig", pricing: "free", limit: "20" });
  });

  it("lets a suggestion's title and line wrap to 3 lines at large text", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [publicEvent(1, { title: "Late Jazz" })] }) }));
    await show();
    await type("jazz");
    await pause();
    await screen.findByRole("link", { name: /^Late Jazz, / });
    expect(screen.getByText("Late Jazz").props.numberOfLines).toBe(1);
    expect(screen.getByText("Sat 14 Nov · Coburg North").props.numberOfLines).toBe(1);

    mockLargeText = true;
    await fireEvent.changeText(field(), "jazz ");
    expect(screen.getByText("Late Jazz").props.numberOfLines).toBe(3);
    expect(screen.getByText("Sat 14 Nov · Coburg North").props.numberOfLines).toBe(3);
  });

});

describe("Scene's search entry", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    mockRecent = createRecentSearches({ read: async () => null, write: async () => undefined, remove: async () => undefined });
    mockApi = fakeApi(() => ({ items: [] }));
  });
  afterEach(() => jest.useRealTimers());

  it("focuses Search's field when Search comes into view, once per request", async () => {
    const focus = jest.spyOn(TextInput.prototype, "focus").mockClear();
    try {
      await show();
      await pause(100);
      expect(focus).not.toHaveBeenCalled();

      // Asked from Scene: nothing until Search is in view.
      requestSearchFocus();
      await pause(100);
      expect(focus).not.toHaveBeenCalled();
      await refocus();
      await pause(100);
      expect(focus).toHaveBeenCalledTimes(1);

      // A later visit: the request was used up.
      await refocus();
      await pause(100);
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      focus.mockRestore();
    }
  });

  it("focuses the field when Search opens for the first time from Scene", async () => {
    const focus = jest.spyOn(TextInput.prototype, "focus").mockClear();
    try {
      requestSearchFocus();
      await show();
      await pause(100);
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      focus.mockRestore();
    }
  });
});

