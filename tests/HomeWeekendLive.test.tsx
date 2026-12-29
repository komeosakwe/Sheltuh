// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import HomeEventSections from "@/components/home/HomeEventSections";
import { HomeEventsProvider } from "@/components/home/HomeEventsProvider";
import type { TrendingItem } from "@/lib/home-sections";
import type { SheltuhEvent } from "@/lib/types";

/**
 * Live This weekend (owner's mockup, 8 Nov 2026): a weekend card's going strip shows the server's
 * thresholded trending count when that event is also trending with one, and nothing otherwise. No
 * faces live (list payloads carry no names).
 */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const loadHomeEvents = vi.fn<(now: Date) => Promise<SheltuhEvent[]>>();
const loadHomeTrending = vi.fn<(now: Date) => Promise<TrendingItem[]>>();
vi.mock("@/lib/home-events", () => ({
  loadHomeFeed: async (now: Date) => ({ events: await loadHomeEvents(now), complete: true }),
  loadHomeTrending: (now: Date) => loadHomeTrending(now),
  loadHomeFollowing: () => Promise.resolve([]),
}));
vi.mock("@/lib/location-loader", () => ({ loadLocation: vi.fn() }));

function event(id: string, startsAt: string): SheltuhEvent {
  return {
    id,
    slug: id,
    title: `Event ${id}`,
    description: "d",
    category: "live-music",
    suburb: "Coburg North",
    venueName: "INTERCONNECT STUDIO",
    venueAddress: "16 Catherine St",
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3 * 3600_000).toISOString(),
    organiserId: "org-1",
    organiserName: "Org",
    poster: { pattern: "rings", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
    ticketTypes: [{ id: `${id}-t`, name: "GA", priceCents: 2400, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  };
}

// Wed 11 Nov 2026, 12:00 AEDT: This weekend is Fri 13 – Sun 15 Nov.
const NOW = "2026-11-11T01:00:00.000Z";
const SAT = event("sat", "2026-11-14T06:00:00.000Z");
const SUN = event("sun", "2026-11-15T08:00:00.000Z");
const LATER = event("later", "2026-11-25T08:00:00.000Z");
// Five trending events later in the month, first in the server's order: the carousel (which claims
// first, five at most) takes them, so This weekend keeps both of its events.
const FEATURED = ["f1", "f2", "f3", "f4", "f5"].map((id, i) => event(id, `2026-11-2${i + 4}T08:00:00.000Z`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  loadHomeEvents.mockReset().mockResolvedValue([SAT, SUN, LATER, ...FEATURED]);
  loadHomeTrending.mockReset().mockResolvedValue([
    ...FEATURED.map((e) => ({ event: e, signal: { kind: "popular" } as const })),
    { event: SAT, signal: { kind: "going", count: 42 } },
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("This weekend, live", () => {
  it("gives a trending weekend event its going count, and the others none, in This weekend and All events alike", async () => {
    render(
      <HomeEventsProvider>
        <HomeEventSections />
      </HomeEventsProvider>,
    );
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    const section = screen.getByRole("region", { name: "This weekend" });
    expect(within(section).getByText("Fri 13 – Sun 15 Nov")).toBeInTheDocument();
    for (const list of [screen.getByRole("list", { name: "This weekend" }), screen.getByRole("list", { name: "All events" })]) {
      const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-event-card]"));
      const sat = cards.find((card) => card.querySelector("h3")?.textContent === "Event sat") as HTMLElement;
      const sun = cards.find((card) => card.querySelector("h3")?.textContent === "Event sun") as HTMLElement;
      expect(sat.querySelector("[data-card-going]")).toHaveTextContent(/^42 going$/);
      // Live list payloads carry no names: no faces (the filler squares instead).
      expect(sat.querySelector("[data-card-face]")).toBeNull();
      expect(sun.querySelector("[data-card-going]")).toBeNull();
      // No count: "Who’s going?", never "0 going".
      expect(sun.querySelector("[data-card-going-empty]")).toHaveTextContent(/^Who’s going\?$/);
      // The card's one link is its title.
      expect(within(sat).getByRole("link", { name: "Event sat" })).toHaveAttribute("href", "/events/sat");
    }
  });
});

describe("the server's events (live)", () => {
  it("are on the page from the first render, against the server's clock, and the browser's load replaces them", async () => {
    let finish!: (events: SheltuhEvent[]) => void;
    loadHomeEvents.mockReset().mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(
      <HomeEventsProvider initial={{ feed: { events: [SAT, LATER], complete: true }, trending: [], renderedAt: Date.parse(NOW) }}>
        <HomeEventSections />
      </HomeEventsProvider>,
    );
    // No loading state: the sections are there before anything has loaded.
    expect(screen.getByRole("region", { name: "This weekend" })).toBeInTheDocument();
    expect(screen.getAllByText("Event sat").length).toBeGreaterThan(0);
    expect(screen.queryByText("Event sun")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading events…")).not.toBeInTheDocument();
    // The browser's own load, as before, replaces the server's copy.
    await act(async () => finish([SAT, SUN, LATER]));
    expect(screen.getAllByText("Event sun").length).toBeGreaterThan(0);
  });

  it("stay if the browser's own load fails: no error over a page that has events", async () => {
    loadHomeEvents.mockReset().mockRejectedValue(new Error("offline"));
    render(
      <HomeEventsProvider initial={{ feed: { events: [SAT, LATER], complete: true }, trending: [], renderedAt: Date.parse(NOW) }}>
        <HomeEventSections />
      </HomeEventsProvider>,
    );
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByText("Event sat").length).toBeGreaterThan(0);
  });
});
