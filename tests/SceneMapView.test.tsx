// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SheltuhEvent } from "@/lib/types";

/*
 * Nearby (/map) around the map itself (redesign PR 5): the brand h1 (no
 * eyebrow), the list first and by default on phones and
 * tablets (the rules' Layout board) with ?view=map opening the map, and
 * the orange "Buy tickets" on every list row from lg. Mounts the real
 * SceneMap (demo path), as tests/SceneMap.test.tsx does for the markers.
 */

/** Each address the map writes (history.replaceState). */
const replace = vi.fn();
/** Navigating with the router: the map never does for its own address. */
const navigate = vi.fn();
let params = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigate, push: navigate }),
  usePathname: () => "/map",
  useSearchParams: () => params,
}));

const replaceState = window.history.replaceState.bind(window.history);
beforeEach(() => {
  replaceState(null, "", "/map");
  vi.spyOn(window.history, "replaceState").mockImplementation((state, title, url) => {
    replace(String(url));
    replaceState(state, title, url);
  });
});

let mockEvents: SheltuhEvent[] = [];
// The demo map lists upcoming events only: getEvents (everything) also has one that has ended.
vi.mock("@/lib/data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data")>();
  return {
    ...actual,
    getEvents: async () => [...mockEvents, endedEvent],
    getUpcomingEvents: async () => mockEvents,
  };
});

import SceneMap from "@/components/SceneMap";

const sizes = {
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
};

const event = (id: string, title: string, priceCents: number): SheltuhEvent => ({
  id,
  slug: id,
  title,
  description: "A test event.",
  category: "live-music",
  suburb: "Fitzroy",
  venueName: "The Venue",
  venueAddress: "1 Test St",
  // Far future: a quick buy is only offered before an event ends (lib/quick-buy.ts), and this one has no endsAt.
  startsAt: "2099-11-20T09:00:00.000Z",
  organiserName: "Test Org",
  coordinates: { lat: -37.7986, lng: 144.9784 },
  poster: { pattern: "burst", background: "#000000", primary: "#111111", secondary: "#222222" },
  ticketTypes: [{ id: "ga", name: "GA", priceCents, feePolicy: "buyer-pays", quantityAvailable: 10 }],
});

const endedEvent: SheltuhEvent = {
  ...event("ended-night", "Ended Night", 2000),
  startsAt: "2026-01-10T09:00:00.000Z",
  endsAt: "2026-01-10T12:00:00.000Z",
};

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
});

afterAll(() => {
  for (const [key, descriptor] of Object.entries(sizes)) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
  }
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  replace.mockClear();
  navigate.mockClear();
  params = new URLSearchParams();
});

async function renderMap() {
  mockEvents = [event("paid-night", "Paid Night", 2000), event("free-day", "Free Day", 0)];
  render(<SceneMap />);
  await screen.findByRole("link", { name: "Paid Night" }, { timeout: 30_000 });
}

describe("/map around the map", () => {
  it("has the brand line as its h1, read as 'Sheltuh near you.', with no eyebrow over it", async () => {
    await renderMap();
    // "Map" names the screen, not the goal (the audit); no "Nearby" eyebrow saying what the h1 says (minimalism audit, fan #38).
    expect(screen.queryByText("Nearby", { selector: "header *" })).toBeNull();
    expect(screen.queryByText("Map", { selector: "header *" })).toBeNull();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveAccessibleName("Sheltuh near you.");
    // The brand line is a display headline (display-l: Bootzy in capitals), shown as SHELTÜH NEAR YOÜ.
    expect(h1).toHaveClass("display-l");
    expect(h1.querySelector('[aria-hidden="true"]')).toHaveTextContent("SHELTÜH NEAR YOÜ.");
  }, 40_000);

  it("shows the list first and by default on phones and tablets, then the map", async () => {
    await renderMap();
    const group = screen.getByRole("group", { name: "Show events as" });
    const [first, second] = within(group).getAllByRole("button");
    expect(first).toHaveAccessibleName("List");
    expect(second).toHaveAccessibleName("Map");
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(second).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: /^Show the list/ })).toBeNull();
    fireEvent.click(second);
    expect(second).toHaveAttribute("aria-pressed", "true");
    // The map is written to the URL so it can be shared; the list, the default, isn't.
    await waitFor(() => expect(replace).toHaveBeenLastCalledWith("/map?view=map"));
    // The map view keeps a visible way back to the list below the map.
    fireEvent.click(screen.getByRole("button", { name: "Show the list of 2 events" }));
    expect(first).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(replace).toHaveBeenLastCalledWith("/map"));
  });

  it("opens the map for a shared ?view=map", async () => {
    params = new URLSearchParams("view=map");
    await renderMap();
    expect(screen.getByRole("button", { name: "Map" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Show the list/ })).toBeInTheDocument();
  });

  it("gives every list row its orange quick buy from lg: Buy tickets, or Free tickets", async () => {
    await renderMap();
    const paid = screen.getByRole("link", { name: "Buy tickets for Paid Night" });
    expect(paid).toHaveAttribute("href", "/events/paid-night#tickets");
    expect(paid).toHaveClass("btn-signal");
    // The phone and tablet mocks leave it off (the row opens the event); the row's price stays.
    expect(paid.closest(".hidden")).toHaveClass("lg:block");
    expect(paid.closest("[data-scene-row]")?.querySelector("[data-row-price]")).toHaveTextContent("A$21.70");
    expect(screen.getByRole("link", { name: "Free tickets for Free Day" })).toHaveAttribute(
      "href",
      "/events/free-day#tickets",
    );
    // A sibling of the row's title link and its locate button, never inside them.
    expect(paid.closest("div.grid")).toContainElement(screen.getByRole("link", { name: "Paid Night" }));
    expect(screen.getByRole("button", { name: "Locate Paid Night on the map" })).toBeInTheDocument();
  });
});

/** Phones (no matchMedia match) or desktop (the lg query matches). Undone after each test. */
const originalMatchMedia = window.matchMedia;
function stubViewport(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop && query.includes("min-width: 64rem"),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

/** jsdom has no CSS: treat an element under a `hidden` class (the phone's inactive pane) as not shown. */
function stubVisibility() {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "checkVisibility");
  Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
    configurable: true,
    value(this: HTMLElement) {
      return !this.closest(".hidden");
    },
  });
  return () => {
    if (original) Object.defineProperty(HTMLElement.prototype, "checkVisibility", original);
    else Reflect.deleteProperty(HTMLElement.prototype, "checkVisibility");
  };
}

// Two spots far enough apart that they never cluster.
async function renderTwoSpots() {
  mockEvents = [
    event("paid-night", "Paid Night", 2000),
    { ...event("free-day", "Free Day", 0), suburb: "St Kilda", coordinates: { lat: -37.8677, lng: 144.9811 } },
  ];
  render(<SceneMap />);
  await screen.findByRole("link", { name: "Paid Night" }, { timeout: 30_000 });
  await screen.findByRole("button", { name: /^Paid Night\./ }, { timeout: 30_000 });
}

const sheet = () => document.querySelector<HTMLElement>("[data-map-sheet]");

describe("/map focus and layout on phones (WCAG 2.4.3, 2.4.11)", () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("'Show the list' moves focus to the list, which is part of the page on phones (no scroll box inside it)", async () => {
    stubViewport(false);
    params = new URLSearchParams("view=map");
    await renderMap();
    fireEvent.click(screen.getByRole("button", { name: "Show the list of 2 events" }));
    const list = screen.getByRole("region", { name: "Events list" });
    await waitFor(() => expect(document.activeElement).toBe(list));
    expect(list).toHaveAttribute("tabindex", "-1");
    // No nested scroll below lg; it scrolls beside the map from lg. The map keeps its 60svh cap.
    expect(list).toHaveClass("h-auto", "overflow-visible", "lg:h-[min(60rem,calc(100svh-6rem))]", "lg:overflow-y-auto");
    expect(list.className).not.toMatch(/(^|\s)overflow-y-auto/);
    expect(list.className).not.toMatch(/(^|\s)h-\[min/);
    expect(document.querySelector(".leaflet-container")?.closest(".relative.h-\\[min\\(26\\.25rem\\,60svh\\)\\]")).not.toBeNull();
  });

  it("Locate on a phone focuses the selected event's sheet; Dismiss returns focus to the event's marker", async () => {
    stubViewport(false);
    const restore = stubVisibility();
    try {
      params = new URLSearchParams("view=list");
      await renderTwoSpots();
      fireEvent.click(screen.getByRole("button", { name: "Locate Paid Night on the map" }));

      await waitFor(() => expect(document.activeElement).toBe(sheet()));
      const card = sheet() as HTMLElement;
      expect(card).toHaveAttribute("tabindex", "-1");
      expect(card).toHaveAccessibleName("Selected event");
      expect(card).toHaveTextContent("Paid Night");
      // While it's open the page knows how much of the screen it covers (globals.css pads by it).
      expect(document.documentElement.style.getPropertyValue("--map-sheet-h")).toMatch(/^\d+px$/);

      // The Locate button is in the hidden list now, so focus goes to the event's own marker.
      fireEvent.click(within(card).getByRole("button", { name: "Dismiss selected event" }));
      const marker = await screen.findByRole("button", { name: /^Paid Night\./ });
      expect(document.activeElement).toBe(marker);
      await waitFor(() => expect(sheet()).toBeNull());
      expect(document.documentElement.style.getPropertyValue("--map-sheet-h")).toBe("");
    } finally {
      restore();
    }
  }, 40_000);

  it("Dismiss after choosing a marker returns focus to that marker", async () => {
    stubViewport(false);
    params = new URLSearchParams("view=map");
    await renderTwoSpots();
    const marker = await screen.findByRole("button", { name: /^Free Day\./ });
    act(() => marker.focus());
    fireEvent.click(marker);
    const card = await waitFor(() => {
      const found = sheet();
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    fireEvent.click(within(card).getByRole("button", { name: "Dismiss selected event" }));
    expect(document.activeElement).toBe(await screen.findByRole("button", { name: /^Free Day\./ }));
  }, 40_000);

  // Each event chosen is a new sheet (keyed, so it grows out of its pin): the room kept clear of it follows the new
  // sheet, measured by its layout box, not the one that went with the first event.
  it("choosing a second marker measures the new sheet, not the one it replaced", async () => {
    stubViewport(false);
    params = new URLSearchParams("view=map");
    const sizes = new WeakMap<HTMLElement, number>();
    let next = 200;
    const sized = (el: HTMLElement) => {
      if (!el.hasAttribute("data-map-sheet")) return 0;
      if (!sizes.has(el)) {
        sizes.set(el, next);
        next += 100;
      }
      return sizes.get(el) ?? 0;
    };
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return sized(this);
    });
    const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return window.innerHeight - 12 - sized(this);
    });
    try {
      await renderTwoSpots();
      fireEvent.click(await screen.findByRole("button", { name: /^Free Day\./ }));
      await waitFor(() => expect(sheet()).toHaveTextContent("Free Day"));
      await waitFor(() => expect(document.documentElement.style.getPropertyValue("--map-sheet-h")).toBe("212px"));
      // The first choice moves the map, so the second comes from the list's Locate (as on a phone after "List").
      fireEvent.click(screen.getByRole("button", { name: "Locate Paid Night on the map" }));
      await waitFor(() => expect(sheet()).toHaveTextContent("Paid Night"));
      await waitFor(() => expect(document.documentElement.style.getPropertyValue("--map-sheet-h")).toBe("312px"));
    } finally {
      height.mockRestore();
      top.mockRestore();
    }
  }, 40_000);

  it("on desktop, Locate keeps focus on the row, and Dismiss on the map's card returns it there", async () => {
    stubViewport(true);
    await renderTwoSpots();
    const locate = screen.getByRole("button", { name: "Locate Free Day on the map" });
    act(() => locate.focus());
    fireEvent.click(locate);
    await waitFor(() => expect(screen.getAllByRole("region", { name: "Selected event" }).length).toBeGreaterThan(0));
    expect(document.activeElement).toBe(locate);
    const overlay = screen.getAllByRole("region", { name: "Selected event" }).find((el) => !el.hasAttribute("data-map-sheet"));
    fireEvent.click(within(overlay as HTMLElement).getByRole("button", { name: "Dismiss selected event" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Locate Free Day on the map" }));
  }, 40_000);
});

describe("/map results and controls", () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("announces the count in its persistent status; the visible count isn't a second live region", async () => {
    await renderMap();
    const status = screen.getAllByRole("status").find((el) => el.textContent === "2 upcoming events");
    expect(status).toBeDefined();
    // Shown as the proposal: the number (black, bold: never orange text on white) and the words.
    const visible = document.querySelector("[data-map-count]");
    expect(visible).toHaveTextContent(/^2 upcoming events$/);
    expect(visible).not.toHaveAttribute("aria-live");
    expect(visible).not.toHaveAttribute("role");
    expect(visible?.querySelector("span")).toHaveTextContent(/^2$/);
    expect(visible?.querySelector("span")).toHaveClass("font-semibold");
    expect(visible?.querySelector("span")?.className).not.toMatch(/signal/);
  });

  it("the visible count stays short with filters on; the announced one says they're applied", async () => {
    params = new URLSearchParams("price=free");
    mockEvents = [event("paid-night", "Paid Night", 2000), event("free-day", "Free Day", 0)];
    render(<SceneMap />);
    await screen.findByRole("link", { name: "Free Day" }, { timeout: 30_000 });
    expect(document.querySelector("[data-map-count]")).toHaveTextContent(/^1 upcoming event$/);
    expect(screen.getAllByRole("status").some((el) => el.textContent === "1 upcoming event matching your filters")).toBe(true);
  });

  it("the List | Map switch sits beside the Filters button (the 390 and 768 mocks), 48px, the chosen half black, words only", async () => {
    await renderMap();
    const group = screen.getByRole("group", { name: "Show events as" });
    expect(group.parentElement).toContainElement(screen.getByRole("button", { name: /^Filters/ }));
    expect(group).toHaveClass("h-12", "lg:hidden");
    const list = within(group).getByRole("button", { name: "List" });
    expect(list).toHaveClass("bg-foreground", "text-background");
    expect(list.querySelector("svg")).toBeNull();
    expect(group).not.toHaveClass("p-1");
    expect(within(group).getByRole("button", { name: "Map" })).not.toHaveClass("bg-foreground");
  });

  it("has no single-option Sort control (it's always soonest first)", async () => {
    await renderMap();
    expect(screen.queryByLabelText(/Sort/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: /Sort/ })).toBeNull();
  });

  // The owner's mockup (8 Nov 2026): no label above the field; the placeholder says it, and the label is for assistive tech.
  it("labels the search field (from lg), with the proposal's placeholder", async () => {
    stubViewport(true);
    await renderMap();
    const search = screen.getByRole("searchbox", { name: "Search events, venues or suburbs" });
    expect(search).toHaveAttribute("placeholder", "Search events, venues or suburbs");
    // Each letter updates the address, never a navigation (a request to the server each time).
    for (const value of ["p", "pa", "paid"]) fireEvent.change(search, { target: { value } });
    await waitFor(() => expect(window.location.search).toBe("?q=paid"));
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: "" } });
    expect(document.querySelector('label[for="scene-search"]')).toHaveClass("sr-only");
  });

  it("the time and scene chips show their own choice, so only other filters get a removable chip", async () => {
    stubViewport(true);
    params = new URLSearchParams("time=tonight&cat=art&q=night");
    mockEvents = [event("paid-night", "Paid Night", 2000), event("free-day", "Free Day", 0)];
    render(<SceneMap />);
    await screen.findByRole("button", { name: "Clear all" }, { timeout: 30_000 });
    expect(screen.getByRole("button", { name: "Tonight" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /^Tonight.*Remove filter/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Art.*Remove filter/ })).toBeNull();
    expect(screen.getByRole("button", { name: /"night".*Remove filter/ })).toBeInTheDocument();
    // Clear all still resets every filter, the chips' included.
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.getByRole("button", { name: "Tonight" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("all");
  });

  // Refinement (22 Oct 2026): the page's one sample-data disclosure is the layout's DemoBanner, so the map
  // no longer repeats its own; each event page's ticket panel still says nothing can be booked.
  it("demo: lists upcoming events only, with no second demo notice of its own", async () => {
    await renderMap();
    expect(screen.queryByRole("link", { name: "Ended Night" })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  describe("an event with several dates", () => {
    const group = { id: "g", moreDates: 2, title: "Fest" };
    const dates: SheltuhEvent[] = [
      { ...event("fest-first", "Fest Melbourne", 2000), group },
      { ...event("fest-second", "Fest Melbourne", 2000), startsAt: "2099-11-21T09:00:00.000Z", group },
      {
        ...event("fest-brisbane", "Fest Brisbane", 2000),
        startsAt: "2099-11-22T09:00:00.000Z",
        venueName: "The Triffid",
        suburb: "Newstead",
        state: "QLD",
        coordinates: { lat: -27.4537, lng: 153.0426 },
        group,
      },
      event("other", "Other", 0),
    ];
    async function rowsAt(query: string) {
      params = new URLSearchParams(query);
      mockEvents = dates;
      render(<SceneMap />);
      const list = await screen.findByRole("region", { name: "Events list" }, { timeout: 30_000 });
      return [...list.querySelectorAll<HTMLElement>("[data-scene-row]")];
    }

    it("is one row, with a pin for each of its places", async () => {
      const rows = await rowsAt("within=all");
      expect(rows.map((row) => row.querySelector("h3")?.textContent)).toEqual(["Fest", "Other"]);
      expect(rows[0]).toHaveTextContent("3 dates");
      expect(rows[0].querySelector("a")).toHaveAttribute("href", "/events/fest-first");
      expect(document.querySelector("[data-map-count]")).toHaveTextContent("2 upcoming events");
      await waitFor(() => {
        const pins = [...document.querySelectorAll("[data-event-id], [data-event-ids]")].flatMap((el) =>
          (el.getAttribute("data-event-id") ?? el.getAttribute("data-event-ids") ?? "").split(" "),
        );
        expect([...new Set(pins)].sort()).toEqual(["fest-brisbane", "fest-first", "other"]);
      });
    });

    it("opens an address that names a date now folded away at the one shown for it", async () => {
      const rows = await rowsAt("within=all&sel=fest-second");
      expect(rows[0]).toHaveTextContent("Selected");
    });

    it("marks the shared row when another of its places is the one picked", async () => {
      const rows = await rowsAt("within=all&sel=fest-brisbane");
      expect(rows[0].querySelector("a")).toHaveAttribute("href", "/events/fest-first");
      expect(rows[0]).toHaveTextContent("Selected");
      expect(rows[1]).not.toHaveTextContent("Selected");
    });
  });
});
