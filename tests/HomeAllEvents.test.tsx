// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HomeAllEvents, { ALL_EVENTS_PAGE, ALL_EVENTS_PAGE_MD, ALL_EVENTS_PAGE_PHONE } from "@/components/home/HomeAllEvents";
import { HOME_GRID } from "@/components/ui/grids";
import { NO_HOME_FILTERS, type HomeFilters } from "@/lib/home-filters";
import type { SheltuhEvent } from "@/lib/types";

/** All events (the proposal, redesign PR 3; Round 2 B2): the home's first page, its filters and See all events. */

// Wed 21 Oct 2026, 12:00 AEDT.
const NOW = new Date("2026-10-21T01:00:00.000Z");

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

const TONIGHT = event("tonight", "2026-10-21T09:00:00.000Z", 1000, "live-music");
const SAT = event("sat", "2026-10-24T08:00:00.000Z", 0, "theatre");
const LATER = Array.from({ length: 14 }, (_, i) => event(`l${i}`, `2026-11-${String(i + 1).padStart(2, "0")}T08:00:00.000Z`, 6000));
const EVENTS = [TONIGHT, SAT, ...LATER];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({
  events = EVENTS,
  complete = true,
  preferredState,
}: {
  events?: SheltuhEvent[];
  complete?: boolean;
  preferredState?: "VIC";
}) {
  const [filters, setFilters] = useState<HomeFilters>(NO_HOME_FILTERS);
  return (
    <HomeAllEvents
      id="home-all-events"
      events={events}
      complete={complete}
      preferredState={preferredState}
      mode="demo"
      now={NOW}
      filters={filters}
      onFiltersChange={setFilters}
    />
  );
}

const seeAll = () => within(screen.getByRole("region", { name: "All events" })).getAllByRole("link", { name: "See all events" });

const titles = () => within(screen.getByRole("list", { name: "All events" })).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const status = () => within(screen.getByRole("region", { name: "All events" })).getByRole("status");
/** The count is set a moment after the status is cleared. */
const announced = () => act(() => new Promise((r) => setTimeout(r, 150)));

describe("HomeAllEvents", () => {
  it("is a section with the dotted head, its whole count when complete, See all events, the three filters and the grid", () => {
    render(<Harness />);
    const section = screen.getByRole("region", { name: "All events" });
    expect(section).toHaveAttribute("id", "home-all-events");
    expect(within(section).getByText(`${EVENTS.length} upcoming · Across Australia`)).toBeInTheDocument();
    // The head's link, and the bottom one (more match than the first page shows).
    for (const link of seeAll()) expect(link).toHaveAttribute("href", "/events");
    const form = within(section).getByRole("form", { name: "Filter events" });
    // Price, Category and Date only: Distance, Accessibility and Sort are deferred (no data behind them).
    expect(within(form).getAllByRole("combobox")).toHaveLength(3);
    expect(within(form).getByRole("combobox", { name: "Price" })).toHaveValue("all");
    expect(within(form).getByRole("combobox", { name: "Category" })).toHaveValue("all");
    expect(within(form).getByRole("combobox", { name: "Date" })).toHaveValue("all");
    expect(screen.queryByRole("combobox", { name: /Sort|Distance|Accessibility/ })).toBeNull();
    // One column below 768px (Round 2 §1.2), two from 768px, three from 1024px, four from 1280px: never narrower than the card's one-line foot.
    expect(HOME_GRID).toBe("grid grid-cols-1 gap-x-4 gap-y-8 md:grid-cols-2 md:gap-x-6 lg:grid-cols-3 lg:gap-x-8 xl:grid-cols-4");
    expect(screen.getByRole("list", { name: "All events" })).toHaveClass(...HOME_GRID.split(" "));
    // Nothing is announced until a filter changes.
    expect(status()).toHaveTextContent("");
  });

  it("never states a count it can't vouch for: 'Across Australia' alone when the load wasn't complete", () => {
    render(<Harness complete={false} />);
    expect(screen.getByRole("region", { name: "All events" }).querySelector("[data-section-note]")).toHaveTextContent(/^Across Australia$/);
  });

  it("drops 'Across Australia' when a state is saved: the count alone, or no note at all", () => {
    render(<Harness preferredState="VIC" />);
    const note = () => screen.getByRole("region", { name: "All events" }).querySelector("[data-section-note]");
    expect(note()).toHaveTextContent(new RegExp(`^${EVENTS.length} upcoming$`));
    cleanup();
    render(<Harness preferredState="VIC" complete={false} />);
    expect(note()).toBeNull();
  });

  it("has no Show more: See all events sits at the bottom, where it was, when more match than are shown", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
    const links = seeAll();
    expect(links).toHaveLength(2);
    expect(links[1]).toHaveAttribute("href", "/events");
    expect(links[1]).toHaveAttribute("data-all-events-more");
  });

  it("the bottom link: also when the home didn't load every event, and not when everything there is is shown", () => {
    const few = EVENTS.slice(0, ALL_EVENTS_PAGE);
    render(<Harness events={few} complete={false} />);
    expect(seeAll()).toHaveLength(2);
    cleanup();
    render(<Harness events={few} />);
    expect(seeAll()).toHaveLength(1);
  });

  it("puts the filters in one sideways row on phones, wrapping from 640px", () => {
    render(<Harness />);
    expect(screen.getByRole("form", { name: "Filter events" })).toHaveClass("flex-nowrap", "overflow-x-auto", "sm:flex-wrap", "sm:overflow-visible");
  });

  it(`shows the first ${ALL_EVENTS_PAGE} cards only`, () => {
    render(<Harness />);
    expect(titles()).toEqual(EVENTS.slice(0, ALL_EVENTS_PAGE).map((e) => e.title));
  });

  /** A viewport `width` px wide: each max-width query matches when the width is at most its rem. */
  function stubWidth(width: number) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => {
        const max = /max-width:\s*([\d.]+)rem/.exec(query);
        return {
          matches: max ? width <= Number(max[1]) * 16 : false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        };
      }),
    );
  }

  it(`on a phone, the first ${ALL_EVENTS_PAGE_PHONE}`, () => {
    stubWidth(390);
    render(<Harness />);
    expect(titles()).toHaveLength(ALL_EVENTS_PAGE_PHONE);
    expect(seeAll()).toHaveLength(2);
  });

  // Whole rows of HOME_GRID: one column below 768px, two from 768px, three from 1024px, four from 1280px.
  it.each([
    [320, ALL_EVENTS_PAGE_PHONE],
    [700, ALL_EVENTS_PAGE_PHONE],
    [768, ALL_EVENTS_PAGE_MD],
    [1024, ALL_EVENTS_PAGE_MD],
    [1279, ALL_EVENTS_PAGE_MD],
    [1280, ALL_EVENTS_PAGE],
    [1440, ALL_EVENTS_PAGE],
  ])("at %ipx, %i cards: whole rows", (width, cards) => {
    stubWidth(width);
    render(<Harness />);
    expect(titles()).toHaveLength(cards);
    const columns = width >= 1280 ? 4 : width >= 1024 ? 3 : width >= 768 ? 2 : 1;
    expect(cards % columns).toBe(0);
  });

  it("See all events carries the Category and Free filters /events reads, and names the category at the bottom", () => {
    render(<Harness />);
    const section = screen.getByRole("region", { name: "All events" });
    const head = () => within(section).getAllByRole("link", { name: "See all events" })[0];
    const bottom = () => section.querySelector("[data-all-events-more]");
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "art" } });
    expect(head()).toHaveAttribute("href", "/events?category=art");
    expect(bottom()).toHaveAttribute("href", "/events?category=art");
    expect(bottom()).toHaveAccessibleName("See all art events");
    // Under A$25 and the dates have no /events equivalent: left out.
    fireEvent.change(screen.getByRole("combobox", { name: "Price" }), { target: { value: "under25" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Date" }), { target: { value: "weekend" } });
    expect(head()).toHaveAttribute("href", "/events?category=art");
    fireEvent.change(screen.getByRole("combobox", { name: "Date" }), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Price" }), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "live-music" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Price" }), { target: { value: "free" } });
    expect(head()).toHaveAttribute("href", "/events?category=live-music&pricing=free");
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "all" } });
    expect(head()).toHaveAttribute("href", "/events?pricing=free");
  });

  it("filters by price (Free, Under A$25 all-inclusive), category and date (Tonight, This weekend), announces the count, and resets", async () => {
    render(<Harness />);
    const price = screen.getByRole("combobox", { name: "Price" });
    expect(within(price).getAllByRole("option").map((o) => o.textContent)).toEqual(["Any price", "Free", "Under A$25"]);
    fireEvent.change(price, { target: { value: "free" } });
    expect(titles()).toEqual(["Event sat"]);
    await announced();
    expect(status()).toHaveTextContent(/^1 event matches$/);
    expect(price.closest("[data-filter-dropdown]")?.querySelector("select")).toHaveAttribute("data-active");
    fireEvent.change(price, { target: { value: "under25" } });
    // A$10 plus the booking fee is still under A$25; the free one is too; A$60 isn't.
    expect(titles()).toEqual(["Event tonight", "Event sat"]);
    // Cleared first, then set: the same words twice in a row are still read out.
    expect(status()).toHaveTextContent(/^$/);
    await announced();
    expect(status()).toHaveTextContent(/^2 events match$/);

    fireEvent.change(price, { target: { value: "all" } });
    const date = screen.getByRole("combobox", { name: "Date" });
    expect(within(date).getAllByRole("option").map((o) => o.textContent)).toEqual(["Any date", "Tonight", "This weekend"]);
    fireEvent.change(date, { target: { value: "tonight" } });
    expect(titles()).toEqual(["Event tonight"]);
    fireEvent.change(date, { target: { value: "weekend" } });
    expect(titles()).toEqual(["Event sat"]);

    fireEvent.change(date, { target: { value: "all" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "live-music" } });
    expect(titles()).toEqual(["Event tonight"]);
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(titles()).toHaveLength(ALL_EVENTS_PAGE);
    // The button has gone: focus moves to the section's heading.
    expect(screen.getByRole("heading", { level: 2, name: "All events" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull();
  });

  it("with no match: the empty state and Reset filters (focus to the heading after), and no bottom link", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "pop-up" } });
    expect(screen.getByText("No events match your filters")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "All events" })).toBeNull();
    expect(seeAll()).toHaveLength(1);
    await announced();
    expect(status()).toHaveTextContent(/^0 events match$/);
    const resets = screen.getAllByRole("button", { name: "Reset filters" });
    fireEvent.click(resets[resets.length - 1]);
    expect(titles()).toHaveLength(ALL_EVENTS_PAGE);
    expect(screen.getByRole("heading", { level: 2, name: "All events" })).toHaveFocus();
  });

  // CodeRabbit (PR 43): the home loads up to its own limit, so on an incomplete load an event
  // that matches may be on a page it didn't read. Neither the status nor the empty state says otherwise.
  it("on an incomplete load, counts only the loaded events and its empty state says so, with the full list's link", async () => {
    render(<Harness complete={false} />);
    const section = screen.getByRole("region", { name: "All events" });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "theatre" } });
    await announced();
    expect(status()).toHaveTextContent(/^1 of the loaded events matches$/);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "art" } });
    await announced();
    expect(status()).toHaveTextContent(new RegExp(`^${LATER.length} of the loaded events match$`));

    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "pop-up" } });
    expect(screen.queryByText("No events match your filters")).toBeNull();
    expect(within(section).getByText("None of the events loaded here match your filters")).toBeInTheDocument();
    expect(within(section).getByText("The full list has more events, and some of them may match.")).toBeInTheDocument();
    await announced();
    expect(status()).toHaveTextContent(/^0 of the loaded events match$/);
    // The full list, with the category on, from the empty state (and the head's): one beside Reset filters, no second at the bottom.
    const links = within(section).getAllByRole("link", { name: /^See all (?:pop-up )?events$/ });
    expect(links.map((link) => link.textContent)).toEqual(["See all", "See all pop-up events"].map((t) => expect.stringContaining(t)));
    for (const link of links) expect(link).toHaveAttribute("href", "/events?category=pop-up");
    expect(within(section).getAllByRole("button", { name: "Reset filters" })).toHaveLength(2);
  });

  it("shows the first page of the matches when a filter changes, with the bottom link only while more match", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "art" } });
    expect(titles()).toEqual(LATER.slice(0, ALL_EVENTS_PAGE).map((e) => e.title));
    const bottom = () => screen.getByRole("region", { name: "All events" }).querySelector("[data-all-events-more]");
    expect(bottom()).toHaveAccessibleName("See all art events");
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "theatre" } });
    expect(titles()).toEqual([SAT.title]);
    expect(bottom()).toBeNull();
    expect(seeAll()).toHaveLength(1);
  });

  it("prices on the cards are all-inclusive A$ labels, never controls", () => {
    const { container } = render(<Harness />);
    const prices = Array.from(container.querySelectorAll("[data-price-tag='signal']"));
    expect(prices.length).toBeGreaterThan(0);
    for (const price of prices) {
      expect(price).toHaveTextContent(/^(?:From )?A\$[\d.]+$|^Free$/);
      expect(price.closest("button")).toBeNull();
    }
  });
});

describe("HomeAllEvents — one card for the dates of the same event", () => {
  const grouped = (e: SheltuhEvent): SheltuhEvent => ({ ...e, group: { id: "g", moreDates: 1 } });

  it("counts it once, and shows the date that matches the filters", async () => {
    // Tonight's date is paid; Saturday's is free.
    render(<Harness events={[grouped(TONIGHT), grouped(SAT), LATER[0]]} />);
    expect(screen.getByText("2 upcoming · Across Australia")).toBeInTheDocument();
    expect(titles()).toEqual(["Event tonight", "Event l0"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Price" }), { target: { value: "free" } });
    expect(titles()).toEqual(["Event sat"]);
    await announced();
    expect(status()).toHaveTextContent("1 event matches");
  });
});
