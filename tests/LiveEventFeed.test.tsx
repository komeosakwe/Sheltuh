// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LiveEventFeed from "@/components/LiveEventFeed";
import type { PublicEvent } from "@/lib/api/public-events";
import { EVENT_CATEGORIES } from "@/lib/types";

const listPublicEvents = vi.fn();
vi.mock("@/lib/api/public-events", () => ({
  listPublicEvents: (...args: unknown[]) => listPublicEvents(...args),
}));

afterEach(cleanup);
beforeEach(() => {
  listPublicEvents.mockReset();
});

function makeEvent(id: string, overrides: Partial<PublicEvent> = {}): PublicEvent {
  return {
    organiserId: `org-${id}`,
    eventId: id,
    slug: id,
    title: `Event ${id}`,
    description: "d",
    category: "live-music",
    venueName: "v",
    venueAddress: "a",
    suburb: "s",
    startsAt: "2026-12-01T09:00:00.000Z",
    endsAt: "2026-12-01T12:00:00.000Z",
    organiserName: "Org",
    ticketTypes: [{ id: "t1", name: "GA", priceCents: 1000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    ...overrides,
  };
}

describe("LiveEventFeed — pagination against the public API", () => {
  it("loads more than one page via 'Load more' and shows every item across pages", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("a"), makeEvent("b")], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({ items: [makeEvent("c")], nextCursor: undefined });

    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);

    await waitFor(() => expect(screen.getByText("Event a")).toBeInTheDocument());
    expect(screen.getByText("Event b")).toBeInTheDocument();
    expect(screen.queryByText("Event c")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => expect(screen.getByText("Event c")).toBeInTheDocument());
    // First page's items are still there — load more appends, it doesn't replace.
    expect(screen.getByText("Event a")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    expect(listPublicEvents).toHaveBeenCalledTimes(2);
    expect(listPublicEvents.mock.calls[1][0]).toMatchObject({ cursor: "cursor-1" });
    // Ended events are listed only for the last 2 weeks, after the upcoming ones: every page asks for upcoming + recent.
    for (const [params] of listPublicEvents.mock.calls) expect(params).toMatchObject({ upcoming: true, recent: true });
  });

  it("skips past an empty filtered page that still carries a cursor, to reach a later page with matches", async () => {
    listPublicEvents
      // First page under this filter has no matches, but isn't the end of the result set.
      .mockResolvedValueOnce({ items: [], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({ items: [makeEvent("late-match")], nextCursor: undefined });

    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);

    await waitFor(() => expect(screen.getByText("Event late-match")).toBeInTheDocument());
    expect(screen.queryByText(/no events match/i)).not.toBeInTheDocument();
    expect(listPublicEvents).toHaveBeenCalledTimes(2);
  });

  it("discards a stale response from a superseded filter change", async () => {
    let resolveFirst!: (value: { items: PublicEvent[]; nextCursor?: string }) => void;
    const firstRequest = new Promise<{ items: PublicEvent[]; nextCursor?: string }>((resolve) => {
      resolveFirst = resolve;
    });
    listPublicEvents
      .mockImplementationOnce(() => firstRequest)
      .mockResolvedValueOnce({ items: [makeEvent("second-filter-result")], nextCursor: undefined });

    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);

    // Change the filter before the first (slow) request resolves.
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("On or after"), { target: { value: "2026-01-01" } });
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalledTimes(2));

    // Now let the first (superseded) request resolve late.
    resolveFirst({ items: [makeEvent("stale-result")], nextCursor: undefined });

    await waitFor(() => expect(screen.getByText("Event second-filter-result")).toBeInTheDocument());
    expect(screen.queryByText("Event stale-result")).not.toBeInTheDocument();
  });

  it("de-duplicates an item that appears again across adjacent pages", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("a"), makeEvent("b")], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({ items: [makeEvent("b"), makeEvent("c")], nextCursor: undefined });

    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    await waitFor(() => expect(screen.getByText("Event a")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Event c")).toBeInTheDocument());

    expect(screen.getAllByText("Event b")).toHaveLength(1);
  });

  it("never claims the loaded count is the total database count", async () => {
    listPublicEvents.mockResolvedValueOnce({ items: [makeEvent("a")], nextCursor: "cursor-1" });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    await waitFor(() => expect(screen.getByText("Event a")).toBeInTheDocument());
    expect(screen.queryByText(/of \d+ events/i)).not.toBeInTheDocument();
  });
});

describe("LiveEventFeed — announcing results and keeping focus (WCAG 4.1.3, 2.4.3)", () => {
  const statusWith = (text: string) => screen.getAllByRole("status").find((el) => el.textContent === text);

  it("says the result in its persistent status, after the first page and after each Load more", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("a"), makeEvent("b")], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({ items: [makeEvent("c")], nextCursor: "cursor-2" });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    // The same status that said "Loading events…" (always mounted), not a new region.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading events…");
    await waitFor(() => expect(status).toHaveTextContent("Showing 2 events"));
    expect(statusWith("Showing 2 events")).toBe(status);
    // The visible count is plain text: it mounts with its sentence already in it.
    const visible = screen.getByText("Showing 2 events", { selector: "p:not([role='status'])" });
    expect(visible).not.toHaveAttribute("aria-live");

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(status).toHaveTextContent("Showing 3 events"));
  });

  it("Load more is busy while it loads, not disabled, so it keeps focus", async () => {
    let resolveMore!: (value: { items: PublicEvent[]; nextCursor?: string }) => void;
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("a")], nextCursor: "cursor-1" })
      .mockImplementationOnce(() => new Promise((resolve) => (resolveMore = resolve)));
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    const more = await screen.findByRole("button", { name: "Load more" });
    more.focus();
    fireEvent.click(more);

    const busy = await screen.findByRole("button", { name: "Loading…" });
    expect(busy).toBe(more);
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(busy);
    // A second press while busy doesn't ask again.
    fireEvent.click(busy);
    expect(listPublicEvents).toHaveBeenCalledTimes(2);

    resolveMore({ items: [makeEvent("b")], nextCursor: "cursor-2" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Load more" })).toBe(more));
    expect(document.activeElement).toBe(more);
  });

  it("when the last page takes Load more away, focus goes to the first new event, not the page", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("a"), makeEvent("b")], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({ items: [makeEvent("c"), makeEvent("d")], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    const more = await screen.findByRole("button", { name: "Load more" });
    more.focus();
    fireEvent.click(more);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Load more|Loading/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toHaveAttribute("href", "/events/c"), { timeout: 3000 });
  });

  it("still moves focus when Load more is pressed before the previous render's effects have run", async () => {
    // React runs a non-urgent render's effects in a later task once the render has used up its
    // ~5ms slice (a busy CI machine, a slow phone), so a press can land between the first page
    // appearing and its effects running. Every clock read here costs 10ms, so React always yields
    // there, and the press is made the moment the button is in the page, before those effects run.
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("a"), makeEvent("b")], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({ items: [makeEvent("c"), makeEvent("d")], nextCursor: undefined });
    const { container } = render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    // Only from the first page's fetch to the press: the rest of the test runs on the real clock.
    const now = performance.now.bind(performance);
    let skew = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + (skew += 10));
    try {
      const pressed = new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          const more = screen.queryByRole("button", { name: "Load more" });
          if (!more) return;
          observer.disconnect();
          more.focus();
          fireEvent.click(more);
          clock.mockRestore();
          resolve();
        });
        observer.observe(container, { childList: true, subtree: true });
      });
      await pressed;
    } finally {
      clock.mockRestore();
    }
    await waitFor(() => expect(screen.getByText("Event d")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Load more|Loading/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toHaveAttribute("href", "/events/c"));
  });

  it("puts a visually hidden h2 above the results, so the tiles' h3 titles sit under it", async () => {
    listPublicEvents.mockResolvedValueOnce({ items: [makeEvent("a")], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Events" })).toHaveClass("sr-only");
  });
});

describe("LiveEventFeed — one card for the dates of the same event", () => {
  const DAY = 86_400_000;
  /** A date of `group`, `day` days from now. */
  const date = (id: string, day: number, group: string, overrides: Partial<PublicEvent> = {}) =>
    makeEvent(id, {
      startsAt: new Date(Date.now() + day * DAY).toISOString(),
      endsAt: new Date(Date.now() + (day + 0.1) * DAY).toISOString(),
      group: { id: group, moreDates: 2 },
      ...overrides,
    });
  const plain = (id: string, day: number) => ({ ...date(id, day, "none"), group: undefined });
  const titles = () => screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);

  it("shows one card with its tag, and counts it once", async () => {
    listPublicEvents.mockResolvedValueOnce({ items: [date("a1", 1, "a"), plain("x", 2), date("a2", 3, "a")], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    await screen.findByText("Event a1");
    expect(titles()).toEqual(["Event a1", "Event x"]);
    expect(screen.getAllByText("3 dates")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 2 events");
  });

  it("Load more reads past a page with only other dates of what's shown, to one with a new card", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [date("a1", 1, "a")], nextCursor: "c1" })
      .mockResolvedValueOnce({ items: [date("a2", 2, "a")], nextCursor: "c2" })
      .mockResolvedValueOnce({ items: [plain("x", 3)], nextCursor: "c3" });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText("Event x");
    expect(titles()).toEqual(["Event a1", "Event x"]);
    expect(listPublicEvents).toHaveBeenCalledTimes(3);
    expect(listPublicEvents.mock.calls[2][0]).toMatchObject({ cursor: "c2" });
  });

  it("stops after 10 pages without a new card, keeping Load more", async () => {
    let page = 0;
    listPublicEvents.mockImplementation(async () => {
      page += 1;
      return { items: [date(`a${page}`, page, "a")], nextCursor: `c${page}` };
    });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalledTimes(11));
    expect(await screen.findByRole("button", { name: "Load more" })).toBeInTheDocument();
    expect(titles()).toEqual(["Event a1"]);
  });

  it("a sold-out card gives way to a date a later page brings, and focus still goes to the first new card", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [date("a1", 1, "a", { soldOut: true }), plain("x", 2)], nextCursor: "c1" })
      .mockResolvedValueOnce({ items: [date("a2", 3, "a"), plain("y", 4)], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    const more = await screen.findByRole("button", { name: "Load more" });
    expect(titles()).toEqual(["Event a1", "Event x"]);
    more.focus();
    fireEvent.click(more);
    await screen.findByText("Event y");
    expect(titles()).toEqual(["Event x", "Event a2", "Event y"]);
    await waitFor(() => expect(document.activeElement).toHaveAttribute("href", "/events/a2"));
  });

  it("when the last page held only other dates, focus goes to the last card, not the page", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [date("a1", 1, "a"), plain("x", 2)], nextCursor: "c1" })
      .mockResolvedValueOnce({ items: [date("a2", 3, "a")], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} />);
    const more = await screen.findByRole("button", { name: "Load more" });
    more.focus();
    fireEvent.click(more);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Load more|Loading/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toHaveAttribute("href", "/events/x"));
  });
});

describe("LiveEventFeed — the first page from the page's server render (/events)", () => {
  // Read a minute ago: within the feed's CDN window (FEED_MAX_AGE_MS), so it's current.
  const initialPage = (items: PublicEvent[], nextCursor?: string, readAt = Date.now() - 60_000) =>
    ({ mode: "live", items, nextCursor, readAt }) as const;
  const iso = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString();

  it("shows the server's copy at once, with no loading state and no request of its own", async () => {
    render(<LiveEventFeed categories={EVENT_CATEGORIES} initialPage={initialPage([makeEvent("a"), makeEvent("b")])} />);
    // In the first render: nothing to wait for.
    expect(screen.getByText("Event a")).toBeInTheDocument();
    expect(screen.getByText("Event b")).toBeInTheDocument();
    expect(screen.getByText("Showing 2 events", { selector: "p:not([role='status'])" })).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-event-card]")).toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listPublicEvents).not.toHaveBeenCalled();
  });

  it("draws its cards against the clock it was read with, so the browser's first render matches the HTML", () => {
    // Ended after the read, before this render: still upcoming on the server's copy.
    const event = makeEvent("a", { startsAt: iso(-3 * 3_600_000), endsAt: iso(-30_000) });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} initialPage={initialPage([event])} />);
    expect(document.querySelector("[data-event-card]")).not.toHaveAttribute("data-card-state", "ended");
  });

  it("'Load more' continues from the server's cursor", async () => {
    listPublicEvents.mockResolvedValueOnce({ items: [makeEvent("c")], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} initialPage={initialPage([makeEvent("a")], "cursor-1")} />);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Event c")).toBeInTheDocument());
    expect(screen.getByText("Event a")).toBeInTheDocument();
    expect(listPublicEvents).toHaveBeenCalledTimes(1);
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ cursor: "cursor-1", upcoming: true, recent: true });
  });

  it("a filter change loads from the API, and so does going back to the starting filters", async () => {
    listPublicEvents
      .mockResolvedValueOnce({ items: [makeEvent("dated")], nextCursor: undefined })
      .mockResolvedValueOnce({ items: [makeEvent("again")], nextCursor: undefined });
    render(<LiveEventFeed categories={EVENT_CATEGORIES} initialPage={initialPage([makeEvent("a")])} />);
    fireEvent.change(screen.getByLabelText("On or after"), { target: { value: "2026-01-01" } });
    await waitFor(() => expect(screen.getByText("Event dated")).toBeInTheDocument());
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ onOrAfter: "2026-01-01" });
    fireEvent.change(screen.getByLabelText("On or after"), { target: { value: "" } });
    await waitFor(() => expect(screen.getByText("Event again")).toBeInTheDocument());
    expect(listPublicEvents).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Event a")).not.toBeInTheDocument();
  });

  it("keeps the page's starting category when another filter changes", async () => {
    listPublicEvents.mockResolvedValueOnce({ items: [makeEvent("free-art", { category: "art" })], nextCursor: undefined });
    render(
      <LiveEventFeed
        categories={EVENT_CATEGORIES}
        initialCategory="art"
        initialPage={initialPage([makeEvent("art", { category: "art" })])}
      />,
    );
    expect(screen.getByText("Event art")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Free" }));
    await waitFor(() => expect(screen.getByText("Event free-art")).toBeInTheDocument());
    expect(listPublicEvents).toHaveBeenCalledTimes(1);
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ category: "art", pricing: "free" });
  });

  it("an old copy (handed back on Back/Forward) is refreshed quietly: its cards stay until the new ones arrive", async () => {
    let answer!: (value: { items: PublicEvent[]; nextCursor?: string }) => void;
    listPublicEvents
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      .mockResolvedValueOnce({ items: [makeEvent("later")], nextCursor: undefined });
    render(
      <LiveEventFeed
        categories={EVENT_CATEGORIES}
        initialPage={initialPage([makeEvent("old")], "old-cursor", Date.now() - 10 * 60_000)}
      />,
    );
    await waitFor(() => expect(listPublicEvents).toHaveBeenCalledTimes(1));
    expect(listPublicEvents.mock.calls[0][0]).toMatchObject({ cursor: undefined, upcoming: true, recent: true });
    // No loading state meanwhile: the old cards stay.
    expect(screen.getByText("Event old")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    answer({ items: [makeEvent("new")], nextCursor: "new-cursor" });
    await waitFor(() => expect(screen.getByText("Event new")).toBeInTheDocument());
    expect(screen.queryByText("Event old")).not.toBeInTheDocument();
    // "Load more" continues from the fresh page, not the old one.
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("Event later")).toBeInTheDocument());
    expect(listPublicEvents.mock.calls[1][0]).toMatchObject({ cursor: "new-cursor" });
  });

  it("an old copy whose refresh fails stays on screen, and the failure is logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    listPublicEvents.mockRejectedValueOnce(new Error("offline"));
    render(<LiveEventFeed categories={EVENT_CATEGORIES} initialPage={initialPage([makeEvent("old")], undefined, 0)} />);
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(screen.getByText("Event old")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    error.mockRestore();
  });
});
