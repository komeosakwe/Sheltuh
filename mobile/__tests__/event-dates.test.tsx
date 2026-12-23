import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import SceneScreen from "~/app/(fan)/(tabs)/index";
import SearchScreen from "~/app/(fan)/(tabs)/search";
import EventScreen from "~/app/(fan)/events/[slug]";
import HostScreen from "~/app/(fan)/organisers/[organiserId]";
import { eventCache } from "~/fan/event-cache";
import { EventCard } from "~/fan/EventCard";
import { EventRow } from "~/fan/EventRow";
import { EventTile } from "~/fan/EventTile";
import { clusterEvents, pinLabel, START_REGION } from "~/fan/map/clusters";
import { createRecentSearches } from "~/fan/recent-searches";
import { eventSuggestionLine, suggestionGroups } from "~/fan/search-groups";
import { DEBOUNCE_MS } from "~/fan/useSearch";
import { adaptPublicEvent, type EventGroupDate, type PublicEvent } from "~/shared";
import { eventId, fakeApi, HOST_ID, publicEvent, queryOf } from "./fan-fixtures";
import { FanProviders } from "./member-harness";

/* One card for the same event on several dates or in several cities, and "Choose a date" on its page. */

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
/** The screens under this one (back-to.ts reads them). */
let mockStack: { name: string; params?: object }[] = [];
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: mockBack, replace: jest.fn(), canGoBack: () => true }),
    useLocalSearchParams: () => mockParams,
    useScrollToTop: jest.fn(),
    useNavigation: () => ({
      getState: () => (mockStack.length ? { index: mockStack.length - 1, routes: mockStack } : undefined),
      isFocused: () => true,
      addListener: () => () => undefined,
    }),
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(() => effect(), [effect]),
  };
});
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));
jest.mock("expo-location", () => ({ getForegroundPermissionsAsync: async () => ({ granted: false, canAskAgain: true }) }));
jest.mock("~/fan/recent-searches-file", () => ({ deviceRecentSearches: () => mockRecent }));

const mockRecent = createRecentSearches({ read: async () => null, write: async () => undefined, remove: async () => undefined });
let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

/** Wed 11 Nov 2026, noon in Melbourne. */
const NOW = Date.parse("2026-11-11T01:00:00.000Z");
const TOUR = "Low Tide Tour";

/** A tour's nth date: its own event, on the nth day from Sat 14 Nov. */
function date(n: number, overrides: Partial<PublicEvent> = {}, group: Partial<NonNullable<PublicEvent["group"]>> = {}): PublicEvent {
  const day = String(13 + n).padStart(2, "0");
  return publicEvent(n, {
    title: `${TOUR} ${n}`,
    startsAt: `2026-11-${day}T08:00:00.000Z`,
    endsAt: `2026-11-${day}T12:00:00.000Z`,
    location: { source: "manual_pin", pin: { lat: -37.7339, lng: 144.9637 } },
    ...overrides,
    group: { id: "tour", moreDates: 2, title: TOUR, cities: 3, ...group },
  });
}
const MELBOURNE = date(1);
const SYDNEY = date(2, { suburb: "Newtown", state: "NSW", timeZone: "Australia/Sydney", venueName: "Harbour Hall", location: { source: "manual_pin", pin: { lat: -33.898, lng: 151.179 } } });
const PERTH = date(3, { suburb: "Northbridge", state: "WA", timeZone: "Australia/Perth", venueName: "Swan Room", location: { source: "manual_pin", pin: { lat: -31.947, lng: 115.858 } } });
const OTHER = publicEvent(9, { title: "Gallery Night", location: { source: "manual_pin", pin: { lat: -37.7997, lng: 144.9784 } } });

const listed = ({ eventId: id, slug, title, startsAt, endsAt, timeZone, state, venueName, suburb, soldOut }: PublicEvent): EventGroupDate =>
  ({ eventId: id, slug, title, startsAt, endsAt, timeZone, state, venueName, suburb, soldOut }) as EventGroupDate;
/** `event` as its own page reads it: its group with every date. */
const page = (event: PublicEvent, dates: PublicEvent[]): PublicEvent => ({ ...event, group: { ...event.group!, dates: dates.map(listed) } });

const answers = (events: PublicEvent[], detail?: PublicEvent) => (path: string) => {
  if (path.startsWith("/events?")) return { items: events };
  if (path.startsWith("/events/slug/")) return detail;
  if (path.endsWith("/profile")) {
    return { organiserId: HOST_ID, displayName: "Here & Now Collective", description: "", categories: [], socialLinks: {}, memberSince: "2026-03", followerCount: null, eventCount: events.length, upcomingEvents: events, recentEvents: [] };
  }
  if (path.endsWith("/going")) return { count: 0, closed: false, countHidden: false };
  return undefined;
};
const show = (element: React.ReactElement) => render(<FanProviders>{element}</FanProviders>);

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
  eventCache.clear();
  mockPush.mockClear();
  mockBack.mockClear();
  mockStack = [];
  mockParams = {};
});
afterEach(() => jest.useRealTimers());

describe("one card for an event with several dates", () => {
  it("shows once in the map's feed, labelled 3 cities, with a pin in each place", async () => {
    mockApi = fakeApi(answers([MELBOURNE, SYDNEY, PERTH, OTHER]));
    await show(<SceneScreen />);
    expect(await screen.findByText("2 events coming up · swipe up for all")).toBeTruthy();
    expect(screen.getAllByTestId("card-dates")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /^Low Tide Tour, .*3 cities/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^Low Tide Tour \d/ })).toBeNull();
    // Each pin is its own place's date, by its own name.
    const map = within(screen.getByTestId("event-map"));
    for (const name of ["Low Tide Tour 1", "Low Tide Tour 2", "Low Tide Tour 3", "Gallery Night"]) expect(map.getByRole("button", { name })).toBeTruthy();
  });

  it("puts the tapped place's date first, as the event's only card", async () => {
    mockApi = fakeApi(answers([MELBOURNE, SYDNEY, PERTH, OTHER]));
    await show(<SceneScreen />);
    const pin = await within(await screen.findByTestId("event-map")).findByRole("button", { name: "Low Tide Tour 2" });
    await fireEvent.press(pin);
    const cards = screen.getAllByRole("link", { name: /^Low Tide Tour, / });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.props.accessibilityLabel).toContain("Newtown");
  });

  it("keeps the tapped place first when more of the feed gives its pin an open date", async () => {
    const soldOut = { ...SYDNEY, soldOut: true };
    const open = date(4, { suburb: SYDNEY.suburb, state: SYDNEY.state, timeZone: SYDNEY.timeZone, venueName: SYDNEY.venueName, location: SYDNEY.location });
    mockApi = fakeApi((path) =>
      path.startsWith("/events?") ? (queryOf(path).cursor ? { items: [open] } : { items: [MELBOURNE, OTHER, soldOut], nextCursor: "3" }) : answers([])(path),
    );
    await show(<SceneScreen />);
    const map = () => within(screen.getByTestId("event-map"));
    await screen.findByTestId("event-map");
    await fireEvent.press(await map().findByRole("button", { name: "Low Tide Tour 2" }));
    expect(screen.getByRole("header", { name: "Low Tide Tour 2" })).toBeTruthy();
    await fireEvent(screen.getByTestId("scene-feed"), "endReached", { distanceFromEnd: 0 });
    expect(await map().findByRole("button", { name: "Low Tide Tour 4" })).toBeTruthy();
    // Still Sydney's, by its open date, and still the event's only card.
    expect(screen.getByRole("header", { name: "Low Tide Tour 4" })).toBeTruthy();
    const cards = screen.getAllByRole("link", { name: /^(Low Tide Tour|Gallery Night), / });
    expect(cards).toHaveLength(2);
    expect(cards[0]?.props.accessibilityLabel).toMatch(/^Low Tide Tour, .*Newtown/);
  });

  it("keeps one pin for two dates at one place, and counts an event once in a stack", () => {
    const twice = [MELBOURNE, date(2), { ...OTHER, location: MELBOURNE.location }].map(adaptPublicEvent);
    // The feed's places: one for both dates.
    const [stack, ...rest] = clusterEvents(twice, START_REGION, new Date(NOW));
    expect(rest).toEqual([]);
    expect(stack?.events.map((event) => event.id)).toEqual([eventId(1), eventId(9)]);
    expect(pinLabel(stack!)).toBe("Low Tide Tour 1 and 1 more event");
  });

  it("shows once in Search, and once in its suggestions", async () => {
    mockApi = fakeApi(answers([MELBOURNE, SYDNEY, PERTH, OTHER]));
    await show(<SearchScreen />);
    await fireEvent(screen.getByLabelText("Search events"), "focus");
    await fireEvent.changeText(screen.getByLabelText("Search events"), "low tide");
    await act(async () => void jest.advanceTimersByTime(DEBOUNCE_MS));
    expect(await screen.findAllByLabelText(/^Low Tide Tour, .*3 cities$/)).toHaveLength(1);
    await fireEvent(screen.getByLabelText("Search events"), "submitEditing", { nativeEvent: { text: "low tide" } });
    await act(async () => void jest.advanceTimersByTime(DEBOUNCE_MS));
    expect(await screen.findAllByRole("link", { name: /^Low Tide Tour, .*3 cities$/ })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: /^Gallery Night, / })).toHaveLength(1);
  });

  it("leaves room in the suggestions for other events, and still suggests every date's host", () => {
    const tour = Array.from({ length: 5 }, (_, at) => date(at + 1, { organiserId: eventId(50 + at), organiserName: `Low host ${at}` }));
    const groups = suggestionGroups("low", [...tour, OTHER].map(adaptPublicEvent), [], new Date(NOW));
    expect(groups.events.map((event) => event.id)).toEqual([eventId(1), eventId(9)]);
    expect(groups.hosts.length).toBeGreaterThan(1);
    expect(eventSuggestionLine(adaptPublicEvent(MELBOURNE), new Date(NOW))).toMatch(/Coburg North · 3 cities$/);
  });

  it("shows once on the host's page, counted once", async () => {
    mockParams = { organiserId: HOST_ID };
    mockApi = fakeApi(answers([MELBOURNE, date(2), OTHER].map((event) => (event === OTHER ? event : { ...event, group: { id: "tour", moreDates: 1, title: TOUR } }))));
    await show(<HostScreen />);
    expect(await screen.findAllByRole("link", { name: /^Low Tide Tour, .*2 dates$/ })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Upcoming.*2/ })).toBeTruthy();
  });

  it("names the group on a card and a row; a saved tile keeps its own date's name; one date alone is as before", async () => {
    const now = new Date(NOW);
    const event = adaptPublicEvent({ ...MELBOURNE, group: { id: "tour", moreDates: 4, title: TOUR } });
    const alone = adaptPublicEvent(OTHER);
    await show(
      <>
        <EventCard event={event} imageUri={undefined} now={now} onPress={jest.fn()} />
        <EventRow event={event} imageUri={undefined} now={now} onPress={jest.fn()} />
      </>,
    );
    expect(screen.getAllByText(TOUR)).toHaveLength(2);
    expect(screen.getAllByText("5 dates", { includeHiddenElements: true })).toHaveLength(2);
    await screen.unmount();
    await show(
      <>
        <EventCard event={alone} imageUri={undefined} now={now} onPress={jest.fn()} />
        <EventRow event={alone} imageUri={undefined} now={now} onPress={jest.fn()} />
      </>,
    );
    expect(screen.queryByTestId("card-dates")).toBeNull();
    expect(screen.queryByText(/dates|cities/, { includeHiddenElements: true })).toBeNull();
    await screen.unmount();
    await show(<EventTile event={event} imageUri={undefined} logoUri={undefined} now={now} onPress={jest.fn()} />);
    expect(screen.getByText("Low Tide Tour 1")).toBeTruthy();
    expect(screen.queryByText("5 dates", { includeHiddenElements: true })).toBeNull();
  });
});

describe("Choose a date", () => {
  async function open(event: PublicEvent) {
    mockParams = { slug: event.slug };
    mockStack = [...mockStack, { name: "events/[slug]", params: { slug: event.slug } }];
    mockApi = fakeApi(answers([], event));
    await show(<EventScreen />);
    await screen.findAllByRole("header");
  }

  it("lists every date, marks this one and what's sold out, and opens another date's own screen", async () => {
    await open(page(MELBOURNE, [MELBOURNE, { ...SYDNEY, soldOut: true }, PERTH]));
    expect(await screen.findByRole("header", { name: "Choose a date" })).toBeTruthy();
    const list = within(screen.getByTestId("event-dates"));
    expect(list.getAllByRole("link")).toHaveLength(2);
    expect(list.getByLabelText(/^Sat 14 Nov, .*, Interconnect Studio, Coburg North, VIC, This date$/).props.accessibilityState).toMatchObject({ selected: true });
    expect(list.getByRole("link", { name: /^Sun 15 Nov, .*Harbour Hall, Newtown, NSW, Sold out$/ })).toBeTruthy();
    await fireEvent.press(list.getByRole("link", { name: /^Mon 16 Nov, .*Perth time, Swan Room, Northbridge, WA$/ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/events/[slug]", params: { slug: "event-3" } });
  });

  it("goes back to a date it was opened from, rather than opening it twice", async () => {
    mockStack = [{ name: "events/[slug]", params: { slug: "event-1" } }];
    await open(page(SYDNEY, [MELBOURNE, SYDNEY, PERTH]));
    await fireEvent.press(await screen.findByRole("link", { name: /^Sat 14 Nov, / }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows 5 dates, the rest behind a button, unless this date is one of them", async () => {
    const eight = Array.from({ length: 8 }, (_, at) => date(at + 1));
    await open(page(eight[0]!, eight));
    const list = () => within(screen.getByTestId("event-dates"));
    await screen.findByTestId("event-dates");
    expect(list().getAllByRole("link")).toHaveLength(4);
    await fireEvent.press(list().getByRole("button", { name: "3 more dates" }));
    expect(list().getAllByRole("link")).toHaveLength(7);
    expect(list().getByRole("button", { name: "Fewer dates" }).props.accessibilityState).toMatchObject({ expanded: true });
    await screen.unmount();
    eventCache.clear();
    await open(page(eight[7]!, eight));
    await screen.findByTestId("event-dates");
    expect(list().getAllByRole("link")).toHaveLength(7);
    expect(list().queryByRole("button")).toBeNull();
  });

  it("isn't there for an event with no other dates", async () => {
    await open(OTHER);
    expect(await screen.findByRole("header", { name: "Gallery Night" })).toBeTruthy();
    expect(screen.queryByText("Choose a date")).toBeNull();
  });

  it("stays when a list's copy, which has no dates, replaces the page's", () => {
    eventCache.setDetail(adaptPublicEvent(page(MELBOURNE, [MELBOURNE, SYDNEY])), 1);
    // Twice: the second list replaces the first's copy.
    for (const at of [2, 3]) {
      eventCache.seedFromList([adaptPublicEvent(MELBOURNE)], at);
      expect(eventCache.get("event-1")?.event.group?.dates).toHaveLength(2);
    }
    // No longer in the group: no dates either.
    eventCache.seedFromList([adaptPublicEvent({ ...MELBOURNE, group: undefined })], 4);
    expect(eventCache.get("event-1")?.event.group).toBeUndefined();
  });
});
