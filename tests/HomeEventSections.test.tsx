// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomeEventSections from "@/components/home/HomeEventSections";
import { HomeEventsProvider } from "@/components/home/HomeEventsProvider";
import type { TrendingItem } from "@/lib/home-sections";
import { getSampleGoing } from "@/lib/sample-going";
import type { SheltuhEvent } from "@/lib/types";

const loadHomeEvents = vi.fn<(now: Date) => Promise<SheltuhEvent[]>>();
const loadHomeTrending = vi.fn<(now: Date) => Promise<TrendingItem[]>>();
let complete = true;
vi.mock("@/lib/home-events", () => ({
  loadHomeFeed: async (now: Date) => ({ events: await loadHomeEvents(now), complete }),
  loadHomeTrending: (now: Date) => loadHomeTrending(now),
  loadHomeFollowing: () => Promise.resolve([]),
}));
vi.mock("@/lib/api/going", () => ({ getGoingSummary: vi.fn(() => new Promise(() => {})) }));
// The suburb table: the home never loads it (the saved suburb's state is stored with it), so any call is a bug.
const loadLocation = vi.fn();
vi.mock("@/lib/location-loader", () => ({ loadLocation: () => loadLocation() }));

function event(id: string, startsAt: string, priceCents = 3000, category: SheltuhEvent["category"] = "art"): SheltuhEvent {
  return {
    id,
    slug: id,
    title: `Event ${id}`,
    description: "d",
    category,
    suburb: "Fitzroy",
    venueName: "Venue",
    venueAddress: "1 St",
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3 * 3600_000).toISOString(),
    organiserName: "Org",
    poster: { pattern: "rings", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
    ticketTypes: [{ id: `${id}-t`, name: "GA", priceCents, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  };
}

// Now: Wed 21 Oct 2026, 12:00 AEDT. This weekend is Fri 23 – Sun 25 Oct.
const NOW = "2026-10-21T01:00:00.000Z";
const NEXT = event("next", "2026-10-22T08:00:00.000Z");
const SAT = event("sat", "2026-10-24T08:00:00.000Z", 3000, "live-music");
const SUN = event("sun", "2026-10-25T02:00:00.000Z", 0);
const COMING = Array.from({ length: 7 }, (_, i) => event(`c${i}`, `2026-11-0${i + 1}T08:00:00.000Z`));
const T = Array.from({ length: 3 }, (_, i) => event(`t${i}`, `2026-11-2${i}T08:00:00.000Z`));
const ENDED = event("ended", "2026-10-01T08:00:00.000Z", 0);
const EVENTS = [ENDED, NEXT, SAT, SUN, ...COMING, ...T];
const UPCOMING = EVENTS.length - 1;
const trend = (e: SheltuhEvent): TrendingItem => ({ event: e, signal: { kind: "going", count: 15 } });
// Trending lists a weekend event too: the carousel claims first, so This weekend doesn't repeat it.
const TRENDING: TrendingItem[] = [NEXT, SAT, ...T].map(trend);
// Trending well after the weekend only: the carousel takes these, This weekend keeps both of its.
const TRENDING_LATER: TrendingItem[] = T.map(trend);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  complete = true;
  loadHomeEvents.mockReset();
  loadHomeTrending.mockReset().mockResolvedValue([]);
  loadLocation.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const flush = () => act(() => Promise.resolve());

function renderHome() {
  return render(
    <HomeEventsProvider>
      <HomeEventSections />
    </HomeEventsProvider>,
  );
}

/** The page's own load status (All events has its own, for filter changes). */
const pageStatus = () => screen.getAllByRole("status")[0];
const carousel = () => document.querySelector<HTMLElement>("[data-featured-carousel]");
/** The carousel's events, in slide order (each event slide's title; the For organisers slide, always last, isn't one). */
const slideTitles = () =>
  Array.from(carousel()?.querySelectorAll("[data-slide] h3 [data-banner-link]") ?? []).map((h) => h.textContent);
/** Every slide's title, the For organisers slide's included. */
const allSlideTitles = () => Array.from(carousel()?.querySelectorAll("[data-slide] h3") ?? []).map((h) => h.textContent);
const ORGANISERS = "Your event. The right crowd.";
/** A listing's card titles, in order. */
const titlesIn = (name: string) =>
  within(screen.getByRole("list", { name })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("the home's event sections (redesign PR 3)", () => {
  it("while loading: announces it, holds the banner (black under the slogan) and a grid's placeholder, and already shows the chips", () => {
    loadHomeEvents.mockReturnValue(new Promise(() => {}));
    const { container } = renderHome();
    expect(pageStatus()).toHaveTextContent("Loading events…");
    const banner = container.querySelector("[data-home-banner]") as HTMLElement;
    expect(banner.querySelector("[data-home-loading][aria-hidden='true']")).not.toBeNull();
    // The banner keeps its height while it loads (600 / 520 / 480 / 480 / 560px), the slogan and its h1 already on it.
    expect(banner).toHaveClass("min-h-140", "md:min-h-120", "xl:min-h-130", "min-[90rem]:min-h-150", "bg-ink");
    expect(within(banner).getByRole("heading", { level: 1 })).toHaveAccessibleName("Find your next thing.");
    expect(carousel()).toBeNull();
    const grid = container.querySelector("[data-home-grid-loading][aria-hidden='true']");
    // The card's 2:1 image box (Round 2 §1.5); one placeholder below 768px, where the grid is one column.
    expect(grid?.querySelectorAll(".aspect-\\[2\\/1\\]")).toHaveLength(4);
    expect(Array.from(grid?.querySelectorAll("[aria-hidden='true'].w-full") ?? []).filter((el) => el.classList.contains("max-md:hidden"))).toHaveLength(3);
    expect(screen.getByRole("group", { name: "Browse by category" })).toBeInTheDocument();
    expect(container.querySelectorAll("[data-card-link]")).toHaveLength(0);
    expect(container.querySelectorAll("section[data-home-section]")).toHaveLength(0);
  });

  it("when loaded: the carousel (Popular right now), the chips, This weekend, then All events, in order", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    loadHomeTrending.mockResolvedValue(TRENDING);
    renderHome();
    await flush();

    expect(pageStatus()).toHaveTextContent("");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Popular right now",
      "This weekend",
      "All events",
    ]);
    // The carousel is named by a visually hidden h2; its slides are the trending events, in the
    // server's order: it claims first.
    expect(screen.getByRole("heading", { level: 2, name: "Popular right now" })).toHaveClass("sr-only");
    expect(slideTitles()).toEqual(["Event next", "Event sat", "Event t0"]);
    expect(allSlideTitles()).toEqual(["Event next", "Event sat", "Event t0", ORGANISERS]);
    // The banner is full bleed, outside the page's container; the chips are in it, 16px under the banner.
    const banner = document.querySelector("[data-home-banner]") as HTMLElement;
    expect(banner.contains(carousel())).toBe(true);
    expect(banner.closest(".page-container")).toBeNull();
    // Flush under the phone header; 16px under the desktop header (lg).
    expect(banner).not.toHaveClass("mt-4");
    expect(banner).toHaveClass("lg:mt-4");
    const chips = screen.getByRole("group", { name: "Browse by category" });
    expect((carousel()?.compareDocumentPosition(chips) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chips.closest(".page-container")).not.toBeNull();
    expect(chips).toHaveClass("mt-4");
    const weekend = screen.getByRole("region", { name: "This weekend" });
    expect(chips.compareDocumentPosition(weekend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // This weekend: the one EventCard (the old WeekendCard is gone), the dates as its note, and a
    // link to the one listing with a weekend filter (Nearby's).
    // Saturday's is in the carousel too: the banner picks its events without taking them from This weekend.
    expect(titlesIn("This weekend")).toEqual(["Event sat", "Event sun"]);
    expect(weekend.querySelectorAll("[data-event-card]").length).toBeGreaterThan(0);
    // The home's event names are in Bootzy (owner, 19 Dec 2026): every card's title here, and All events' too.
    for (const card of document.querySelectorAll("[data-event-card]")) {
      expect(card.querySelector("h3")).toHaveClass("event-title-display");
    }
    expect(document.querySelector("[data-banner-link]")?.closest("h3")).toHaveClass("banner-title-display");
    expect(within(weekend).getByText("Fri 23 – Sun 25 Oct")).toBeInTheDocument();
    expect(within(weekend).getByRole("link", { name: "See all this weekend" })).toHaveAttribute("href", "/map?time=weekend&within=all");
    // Round 2 §1.2: a swipe row below 1024px (bleeding to the page's edges: 16px, 32px from 768px), two
    // cards per view from 768px; the grid of three from 1024px and four from 1280px.
    const row = screen.getByRole("list", { name: "This weekend" });
    expect(row).toHaveClass("flex", "overflow-x-auto", "snap-x", "-mx-4", "px-4", "md:-mx-8", "md:px-8", "md:scroll-px-8", "lg:mx-0", "lg:grid", "lg:grid-cols-3", "lg:overflow-visible", "lg:px-0", "xl:grid-cols-4");
    expect(row.className).not.toMatch(/(?:^|\s)sm:/);
    for (const item of row.children) expect(item).toHaveClass("w-72", "shrink-0", "snap-start", "md:w-[calc((100%-1.5rem)/2)]", "lg:w-auto");
    // The owner's spacing fix (21 Dec 2026): 40 / 32 / 24 between sections.
    expect(weekend).toHaveClass("mt-6", "md:mt-8", "lg:mt-10");
    expect(screen.getByRole("region", { name: "All events" })).toHaveClass("mt-6", "md:mt-8", "lg:mt-10");

    // All events: every upcoming event, soonest first with This weekend's last (so its first page
    // doesn't repeat them), the first eight, and its count (the load was complete).
    const all = screen.getByRole("region", { name: "All events" });
    expect(within(all).getByText(`${UPCOMING} upcoming · Across Australia`)).toBeInTheDocument();
    // This weekend's events go last, so the first page is everything else, soonest first.
    expect(titlesIn("All events")).toEqual([NEXT, ...COMING].map((e) => e.title));
    // Round 2 B2: no Show more; See all events at the bottom, once (none in the head: minimalism audit, fan #36).
    expect(within(all).queryByRole("button", { name: /Show more/ })).toBeNull();
    const seeAll = within(all).getAllByRole("link", { name: "See all events" });
    expect(seeAll).toHaveLength(1);
    for (const link of seeAll) expect(link).toHaveAttribute("href", "/events");
    expect(screen.queryByText("Event ended")).not.toBeInTheDocument();
    // No rails, marquee, What else? or Recently on.
    for (const name of ["Recently on", "What else?", "Coming up"]) expect(screen.queryByRole("heading", { name })).toBeNull();
    expect(document.querySelector("[data-rail-clone], [data-rail-layout]")).toBeNull();
  });

  it("an event can be in both the carousel and This weekend; All events' first page never repeats This weekend's", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    loadHomeTrending.mockResolvedValue(TRENDING);
    renderHome();
    await flush();
    expect(slideTitles()).toContain("Event sat");
    expect(titlesIn("This weekend")).toContain("Event sat");
    // This weekend itself never repeats an event.
    expect(new Set(titlesIn("This weekend")).size).toBe(titlesIn("This weekend").length);
    const all = titlesIn("All events");
    expect(all).toHaveLength(8);
    expect(new Set(all).size).toBe(all.length);
    for (const title of titlesIn("This weekend")) expect(all).not.toContain(title);
    // The count is still every upcoming event's.
    expect(screen.getByRole("region", { name: "All events" }).querySelector("[data-section-note]")).toHaveTextContent(
      new RegExp(`^${UPCOMING} upcoming`),
    );
  });

  it("gives cards the real going counts the page has: the trending ones, live or demo alike", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    loadHomeTrending.mockResolvedValue(TRENDING);
    renderHome();
    await flush();
    // Demo (this suite has no API): every card shows its labelled sample's count, as before.
    const all = screen.getByRole("list", { name: "All events" });
    expect(all).toHaveTextContent(`${getSampleGoing("next").count} going`);
  });

  it("titles the carousel Coming up when trending data is missing or thin, silently, and never calls those events popular", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    loadHomeTrending.mockRejectedValue(new Error("no such endpoint"));
    const { container } = renderHome();
    await flush();
    expect(screen.queryByRole("heading", { name: "Popular right now" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Coming up" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // At most three event slides, then For organisers.
    expect(slideTitles()).toHaveLength(3);
    expect(allSlideTitles().at(-1)).toBe(ORGANISERS);
    expect(container).not.toHaveTextContent(/Popular this week|Just announced|Featured/);
  });

  it("with few events, the carousel's Coming up (the soonest three) doesn't empty This weekend", async () => {
    loadHomeEvents.mockResolvedValue([SAT, COMING[0]]);
    const { container } = renderHome();
    await flush();
    expect(slideTitles()).toEqual(["Event sat", "Event c0"]);
    expect(titlesIn("This weekend")).toEqual(["Event sat"]);
    expect(container.querySelectorAll("section[data-home-section]")).toHaveLength(3);
  });

  it("a section with no cards renders nothing: no weekend events, no This weekend", async () => {
    loadHomeEvents.mockResolvedValue([COMING[0], COMING[1]]);
    const { container } = renderHome();
    await flush();
    expect(slideTitles()).toEqual(["Event c0", "Event c1"]);
    expect(screen.queryByRole("region", { name: "This weekend" })).toBeNull();
    expect(container.querySelectorAll("section[data-home-section]")).toHaveLength(2);
    for (const list of screen.getAllByRole("list")) expect(within(list).queryAllByRole("listitem").length).toBeGreaterThan(0);
  });

  it("a lone event: its slide, then For organisers", async () => {
    loadHomeEvents.mockResolvedValue([COMING[0]]);
    renderHome();
    await flush();
    expect(allSlideTitles()).toEqual(["Event c0", ORGANISERS]);
    expect(screen.queryByRole("button", { name: "Next slide" })).toBeNull();
  });

  it("nothing this weekend but events later: no dead end, the next ones are in the carousel and All events", async () => {
    loadHomeEvents.mockResolvedValue([COMING[0]]);
    renderHome();
    await flush();
    expect(screen.queryByRole("heading", { name: "This weekend" })).not.toBeInTheDocument();
    expect(screen.queryByText("No events yet.")).not.toBeInTheDocument();
    expect(slideTitles()).toEqual(["Event c0"]);
    expect(titlesIn("All events")).toEqual(["Event c0"]);
  });

  it("a saved state with none of its events upcoming: Coming up across Australia, never empty", async () => {
    localStorage.setItem("sheltuh:near:v1", JSON.stringify({ suburb: "Perth", state: "WA" }));
    try {
      loadHomeEvents.mockResolvedValue([COMING[0]]);
      renderHome();
      await flush();
      expect(screen.getByRole("heading", { level: 2, name: "Coming up across Australia" })).toBeInTheDocument();
      expect(slideTitles()).toHaveLength(1);
    } finally {
      localStorage.clear();
    }
  });

  it("the chips narrow This weekend and All events (not the carousel); a section left empty hides, All events says so", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    loadHomeTrending.mockResolvedValue(TRENDING_LATER);
    renderHome();
    await flush();
    const slides = slideTitles();

    fireEvent.click(screen.getByRole("button", { name: "Music" }));
    expect(titlesIn("This weekend")).toEqual(["Event sat"]);
    expect(titlesIn("All events")).toEqual(["Event sat"]);
    expect(screen.getByRole("region", { name: "All events" })).toHaveTextContent("1 upcoming · Across Australia");
    // The change is announced (a moment later), and the chip is the one Category control.
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(within(screen.getByRole("region", { name: "All events" })).getByRole("status")).toHaveTextContent("1 event matches");
    expect(screen.getByRole("button", { name: "Music" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("combobox", { name: "Category" })).toBeNull();
    expect(slideTitles()).toEqual(slides);

    fireEvent.click(screen.getByRole("button", { name: "Third Spaces" }));
    expect(screen.queryByRole("region", { name: "This weekend" })).toBeNull();
    const all = screen.getByRole("region", { name: "All events" });
    expect(within(all).getByText("No events match your filters")).toBeInTheDocument();
    fireEvent.click(within(all).getAllByRole("button", { name: "Reset filters" }).at(-1) as HTMLElement);
    expect(screen.getByRole("button", { name: "All events" })).toHaveAttribute("aria-pressed", "true");
    expect(titlesIn("This weekend")).toEqual(["Event sat", "Event sun"]);
    // The button it was on has gone: focus is on the section's heading.
    expect(screen.getByRole("heading", { level: 2, name: "All events" })).toHaveFocus();
  });

  it("each category chip links to its own page (for search engines and new tabs), and a plain press, Enter or Space still filters here", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    loadHomeTrending.mockResolvedValue(TRENDING_LATER);
    renderHome();
    await flush();
    const chips = screen.getByRole("group", { name: "Browse by category" });
    const hrefs = Object.fromEntries(
      within(chips)
        .getAllByRole("button")
        .map((chip) => [chip.textContent, chip.getAttribute("href")]),
    );
    expect(hrefs).toEqual({
      "All events": null,
      Fashion: "/whats-on/fashion",
      Art: "/whats-on/art",
      Music: "/whats-on/music",
      "Pop Ups": "/whats-on/pop-ups",
      "Third Spaces": "/whats-on/third-spaces",
      Free: null,
    });
    const music = within(chips).getByRole("button", { name: "Music" });
    expect(music.tagName).toBe("A");

    // A plain click is the toggle, not a page load.
    expect(fireEvent.click(music)).toBe(false);
    expect(music).toHaveAttribute("aria-pressed", "true");
    expect(titlesIn("All events")).toEqual(["Event sat"]);
    // A modified click (a new tab) is left to the browser: the filter doesn't change. (The listener records that
    // the chip left it alone, then stops jsdom's own navigation.)
    const leftToBrowser: boolean[] = [];
    const record = (event: Event) => {
      leftToBrowser.push(!event.defaultPrevented);
      event.preventDefault();
    };
    window.addEventListener("click", record);
    try {
      fireEvent.click(music, { metaKey: true });
      fireEvent.click(music, { ctrlKey: true });
    } finally {
      window.removeEventListener("click", record);
    }
    expect(leftToBrowser).toEqual([true, true]);
    expect(music).toHaveAttribute("aria-pressed", "true");
    // Space, as a button's: pressed again, back to all.
    expect(fireEvent.keyDown(music, { key: " " })).toBe(false);
    expect(music).toHaveAttribute("aria-pressed", "false");
    expect(within(chips).getByRole("button", { name: "All events" })).toHaveAttribute("aria-pressed", "true");
  });

  it("on error: the banner shows For organisers alone, an alert with Try again in the first section's place loads again; the event sections and chips are hidden", async () => {
    loadHomeEvents.mockRejectedValueOnce(new Error("down"));
    renderHome();
    await flush();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t load events. Check your connection and try again.");
    // The only h2 is the banner's (visually hidden), naming its one slide.
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["For organisers"]);
    expect(allSlideTitles()).toEqual([ORGANISERS]);
    expect((carousel()?.compareDocumentPosition(alert) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Browse by category" })).toBeNull();

    loadHomeEvents.mockResolvedValueOnce(EVENTS);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(pageStatus()).toHaveTextContent("Loading events…");
    await flush();
    expect(loadHomeEvents).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Coming up" })).toBeInTheDocument();
  });

  it("Try again keeps the error box and its focused button (busy) while loading, then moves focus to the first section", async () => {
    loadHomeEvents.mockRejectedValueOnce(new Error("down"));
    renderHome();
    await flush();

    let resolve: (events: SheltuhEvent[]) => void = () => {};
    loadHomeEvents.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const button = screen.getByRole("button", { name: "Try again" });
    button.focus();
    fireEvent.click(button);

    expect(button).toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveTextContent("Trying again…");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(pageStatus()).toHaveTextContent("Loading events…");
    fireEvent.click(button);
    expect(loadHomeEvents).toHaveBeenCalledTimes(2);

    await act(async () => resolve(EVENTS));
    // The first section is the carousel: it takes focus (tabIndex -1), outlined as a whole.
    const first = carousel();
    expect(first).toHaveAttribute("tabindex", "-1");
    expect(first).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Try again that finds nothing upcoming moves focus to the empty note, not the banner's For organisers slide", async () => {
    loadHomeEvents.mockRejectedValueOnce(new Error("down"));
    renderHome();
    await flush();
    loadHomeEvents.mockResolvedValueOnce([ENDED]);
    const button = screen.getByRole("button", { name: "Try again" });
    button.focus();
    fireEvent.click(button);
    await flush();
    expect(document.querySelector("[data-home-empty]")).toHaveFocus();
  });

  it("a failed Try again keeps focus on the button, ends busy, and re-announces the alert", async () => {
    loadHomeEvents.mockRejectedValueOnce(new Error("down"));
    renderHome();
    await flush();
    const firstAlert = screen.getByRole("alert");

    loadHomeEvents.mockRejectedValueOnce(new Error("still down"));
    const button = screen.getByRole("button", { name: "Try again" });
    button.focus();
    fireEvent.click(button);
    await flush();

    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).toHaveTextContent("Try again");
    const alert = screen.getByRole("alert");
    expect(alert).not.toBe(firstAlert);
    expect(alert).toHaveTextContent("Couldn’t load events. Check your connection and try again.");
  });

  it("doesn't move focus on load when there was no retry", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    renderHome();
    await flush();
    expect(document.activeElement).toBe(document.body);
  });

  it("when nothing is upcoming: the banner shows For organisers alone; says so in the first section's place and hides every event section and the chips", async () => {
    loadHomeEvents.mockResolvedValue([ENDED]);
    const { container } = renderHome();
    await flush();
    expect(screen.getByText("No events yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All events" })).toHaveAttribute("href", "/events");
    // The banner's carousel is the one section left.
    expect(Array.from(container.querySelectorAll("section[data-home-section]"))).toEqual([carousel()]);
    expect(allSlideTitles()).toEqual([ORGANISERS]);
    expect(screen.queryByRole("group", { name: "Browse by category" })).toBeNull();
  });

  it("says 'Across Australia' without a count when the home didn't load every upcoming event", async () => {
    complete = false;
    loadHomeEvents.mockResolvedValue(EVENTS);
    renderHome();
    await flush();
    const all = screen.getByRole("region", { name: "All events" });
    expect(all.querySelector("[data-section-note]")).toHaveTextContent(/^Across Australia$/);
  });

  it("passes one `now` to both loaders", async () => {
    loadHomeEvents.mockResolvedValue(EVENTS);
    renderHome();
    await flush();
    expect(loadHomeEvents.mock.calls[0][0]).toBe(loadHomeTrending.mock.calls[0][0]);
    expect(loadHomeEvents.mock.calls[0][0].toISOString()).toBe(NOW);
  });
});

describe("the home with a saved suburb (owner decision D5, browser-only)", () => {
  const PERTH_SAT = { ...event("perth-sat", "2026-10-24T11:00:00.000Z"), state: "WA" as const, timeZone: "Australia/Perth" as const };

  // Trending far later, so the carousel takes those and This weekend keeps the weekend's three.
  const FAR = Array.from({ length: 3 }, (_, i) => event(`far${i}`, `2026-12-1${i}T08:00:00.000Z`));
  beforeEach(() => loadHomeTrending.mockResolvedValue(FAR.map(trend)));
  afterEach(() => localStorage.clear());
  /** All events less the carousel's far-off ones: This weekend's, last, in their order. */
  const allButFar = () => titlesIn("All events").filter((t) => !t.startsWith("Event far"));

  it("shows only the saved suburb's state in This weekend (Round 2 B1), read from storage without the suburb table", async () => {
    localStorage.setItem("sheltuh:near:v1", JSON.stringify({ suburb: "Perth", state: "WA" }));
    loadHomeEvents.mockResolvedValue([SAT, SUN, PERTH_SAT, ...FAR]);
    renderHome();
    await flush();
    expect(titlesIn("This weekend")).toEqual(["Event perth-sat"]);
    // All events: every upcoming event, This weekend's last; with a state saved, not "Across Australia".
    expect(allButFar()).toEqual(["Event sat", "Event sun", "Event perth-sat"]);
    expect(screen.getByRole("region", { name: "All events" }).querySelector("[data-section-note]")).toHaveTextContent(/^6 upcoming$/);
    // Nothing waits on the ~15k-row table: it isn't loaded at all.
    expect(loadLocation).not.toHaveBeenCalled();
    // The suburb isn't sent with the events' requests.
    expect(loadHomeEvents).toHaveBeenCalledWith(expect.any(Date));
  });

  it("an entry saved before the state was: the state code its name ends with", async () => {
    localStorage.setItem("sheltuh:near:v1", JSON.stringify({ suburb: "Kensington WA" }));
    loadHomeEvents.mockResolvedValue([SAT, SUN, PERTH_SAT, ...FAR]);
    renderHome();
    await flush();
    expect(titlesIn("This weekend")[0]).toBe("Event perth-sat");
    expect(loadLocation).not.toHaveBeenCalled();
  });

  it("without one: soonest first, Australia-wide, and the suburb table isn't loaded", async () => {
    loadHomeEvents.mockResolvedValue([SAT, SUN, PERTH_SAT, ...FAR]);
    renderHome();
    await flush();
    expect(titlesIn("This weekend")).toEqual(["Event sat", "Event perth-sat", "Event sun"]);
    expect(allButFar()).toEqual(["Event sat", "Event perth-sat", "Event sun"]);
    expect(loadLocation).not.toHaveBeenCalled();
  });

  it("a bare name saved without a state: the usual order, at once, with no table load and no error", async () => {
    localStorage.setItem("sheltuh:near:v1", JSON.stringify({ suburb: "Perth" }));
    loadLocation.mockReturnValue(new Promise(() => {}));
    loadHomeEvents.mockResolvedValue([SAT, SUN, PERTH_SAT, ...FAR]);
    renderHome();
    await flush();
    expect(titlesIn("This weekend")[0]).toBe("Event sat");
    expect(loadLocation).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the home's filters and an event with several dates", () => {
  it("This weekend shows the date that matches, not only the one it showed before filtering", async () => {
    const group = { id: "g", moreDates: 1 };
    // Saturday's date is paid, Sunday's is free.
    loadHomeEvents.mockResolvedValue([{ ...SAT, group }, { ...SUN, group }]);
    renderHome();
    await flush();
    expect(titlesIn("This weekend")).toEqual(["Event sat"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Price" }), { target: { value: "free" } });
    expect(titlesIn("This weekend")).toEqual(["Event sun"]);
  });
});
