import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ApiError, OFFLINE_MESSAGE, type RequestOptions } from "~/api/client";
import SearchScreen from "~/app/(fan)/(tabs)/search";
import { eventCache } from "~/fan/event-cache";
import { createRecentSearches, type RecentSearches } from "~/fan/recent-searches";
import { onSearchFocusRequest, requestSearchFocus } from "~/fan/search-focus";
import { DEBOUNCE_MS } from "~/fan/useSearch";
import { PaletteScope } from "~/theme/palette";
import { dark } from "~/theme/tokens";
import { fakeApi, publicEvent, queryOf, ticket } from "./fan-fixtures";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useScrollToTop: jest.fn(),
}));

let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The phone's recent searches, in memory: each test starts from its own.
let mockRecent: RecentSearches;
let savedRecent: string | null;
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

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

/** Price's Any, in the Filters sheet (after When's). */
const priceAny = () => screen.getAllByRole("radio", { name: "Any" })[1];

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

/** Events by path: Coming up (no q) gets `comingUp`; a search gets `search(q, query)`. */
function route({ comingUp = [publicEvent(9, { title: "Coming soon" })], search }: { comingUp?: unknown[]; search: (q: string, query: Record<string, string>, options: RequestOptions) => unknown }) {
  return (path: string, options: RequestOptions) => {
    const query = queryOf(path);
    if (query.q === undefined && query.limit === "3") return { items: comingUp };
    return search(query.q ?? "", query, options);
  };
}

describe("Search", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
    eventCache.clear();
    mockPush.mockClear();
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
  afterEach(() => jest.useRealTimers());

  it("starts with recent searches, the scenes and what's coming up, and clears the recent ones", async () => {
    savedRecent = JSON.stringify(["Zine fair", "Northcote tonight"]);
    mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
    await show();
    expect(await screen.findByRole("button", { name: "Search again: Zine fair" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Recent" })).toBeTruthy();
    expect(screen.getAllByRole("radio").map((radio) => radio.props.accessibilityLabel)).toEqual([
      "Live music",
      "Art",
      "Workshop",
      "Pop-up",
      "Theatre",
    ]);
    expect(screen.getByRole("header", { name: "Coming up" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Coming soon, Sat 14 Nov · 5pm, .*, A\$24\.88$/ })).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", limit: "3" });
    // Nothing searched yet.
    expect(searches()).toHaveLength(0);

    await fireEvent.press(screen.getByRole("button", { name: "Clear recent searches" }));
    expect(screen.queryByRole("header", { name: "Recent" })).toBeNull();
    expect(await mockRecent.list()).toEqual([]);
    expect(savedRecent).toBeNull();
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
    expect(screen.getAllByRole("header").map((header) => header.props.children)).toEqual(["Recent", "Scenes", "Hosts", "Events"]);
    expect(screen.getByRole("button", { name: "Search again: art fair" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Search again: jazz" })).toBeNull();
    // One row per host whose name has the words; Studio Nine's event matched on its description only.
    expect(screen.getAllByRole("button", { name: /^Host: / }).map((row) => row.props.accessibilityLabel)).toEqual(["Host: Smart Art House"]);
    expect(screen.getAllByRole("link")).toHaveLength(3);

    await fireEvent.press(screen.getByRole("button", { name: "Scene: Art" }));
    expect(await screen.findByRole("link", { name: /^Gallery night, / })).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", category: "art", limit: "20" });
    expect(field().props.value).toBe("");
    expect(screen.getByRole("button", { name: "Remove filter: Art" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "1 set" });
  });

  it("shows results after Search on the keyboard, remembers the words, and says when nothing matches", async () => {
    mockApi = fakeApi(route({ search: (q) => (q === "zine" ? { items: [publicEvent(1, { title: "Zine fair" })] } : { items: [] }) }));
    await show();
    await type("zine");
    await submit();
    expect(await screen.findByRole("link", { name: /^Zine fair, Sat 14 Nov · 5pm, .*, A\$24\.88$/ })).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", q: "zine", limit: "20" });
    expect(screen.getByTestId("search-results")).toBeTruthy();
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

  it("applies the filter sheet's draft on Show events, drops it on close, and resets it", async () => {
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

    // Closed without Show events: nothing applied.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    expect(screen.getByRole("header", { name: "Filters" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Free" }));
    // The scrim (outside the modal panel, so hidden from queries that respect it).
    await fireEvent.press(screen.getByRole("button", { name: "Close", includeHiddenElements: true }));
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "none" });

    // Applied: Free and Tonight, results without words.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    expect(priceAny().props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("radio", { name: "Free" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Saturday, 14 November" }));
    expect(screen.getByRole("radio", { name: "Tonight" }).props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(screen.getByRole("radio", { name: "Tonight" }));
    await fireEvent.press(screen.getByRole("button", { name: "Show events" }));
    expect(screen.queryByRole("header", { name: "Filters" })).toBeNull();
    expect(lastQuery()).toEqual({ upcoming: "1", pricing: "free", limit: "50" });
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "2 set" });
    expect(screen.getByRole("button", { name: "Remove filter: Tonight" })).toBeTruthy();

    // Removing a chip reads again without it.
    await fireEvent.press(screen.getByRole("button", { name: "Remove filter: Tonight" }));
    expect(await screen.findByRole("link", { name: /^Free zine swap, / })).toBeTruthy();
    expect(lastQuery()).toEqual({ upcoming: "1", pricing: "free", limit: "20" });

    // Reset clears the draft; Show events with nothing set leaves results.
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await fireEvent.press(screen.getByRole("button", { name: "Reset filters" }));
    expect(priceAny().props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("button", { name: "Show events" }));
    expect(screen.queryByTestId("search-results")).toBeNull();
    expect(screen.getByRole("header", { name: "Coming up" })).toBeTruthy();
  });

  it("says when nothing matches the filters, and clears them", async () => {
    mockApi = fakeApi(route({ search: () => ({ items: [] }) }));
    await show();
    await fireEvent.press(screen.getByRole("button", { name: "Filters" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Free" }));
    await fireEvent.press(screen.getByRole("button", { name: "Show events" }));
    expect(await screen.findByRole("header", { name: "Nothing matches these filters" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByTestId("search-results")).toBeNull();
    expect(screen.getByRole("button", { name: "Filters" }).props.accessibilityValue).toEqual({ text: "none" });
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

  it("says when suggestions couldn't load, keeping the phone's own groups", async () => {
    savedRecent = JSON.stringify(["live gigs"]);
    mockApi = fakeApi(
      route({
        search: () => {
          throw new ApiError(0, OFFLINE_MESSAGE);
        },
      }),
    );
    await show();
    await type("live");
    await pause();
    expect(await screen.findByText(`Couldn’t search. ${OFFLINE_MESSAGE}`)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search again: live gigs" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scene: Live music" })).toBeTruthy();
  });

  it("says when what's coming up couldn't load, and Try again loads it", async () => {
    let fail = true;
    mockApi = fakeApi(() => {
      if (fail) throw new ApiError(0, OFFLINE_MESSAGE);
      return { items: [publicEvent(9, { title: "Coming soon" })] };
    });
    await show();
    expect(await screen.findByText(`Couldn’t load what’s coming up. ${OFFLINE_MESSAGE}`)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try loading what’s coming up again" }));
    expect(await screen.findByRole("link", { name: /^Coming soon, / })).toBeTruthy();
  });
});

describe("Scene's search entry", () => {
  it("focuses Search's field: at once when Search listens, or as soon as it does", () => {
    const focus = jest.fn();
    requestSearchFocus();
    const stop = onSearchFocusRequest(focus);
    expect(focus).toHaveBeenCalledTimes(1);
    requestSearchFocus();
    expect(focus).toHaveBeenCalledTimes(2);
    stop();
    requestSearchFocus();
    expect(focus).toHaveBeenCalledTimes(2);
    // The request made while nobody listened is kept for the next listener, once.
    const later = jest.fn();
    const stopLater = onSearchFocusRequest(later);
    expect(later).toHaveBeenCalledTimes(1);
    stopLater();
    onSearchFocusRequest(later)();
    expect(later).toHaveBeenCalledTimes(1);
  });
});
