// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LiveEventDetails from "@/components/LiveEventDetails";
import { ApiError } from "@/lib/api/client";
import type { PublicEvent } from "@/lib/api/public-events";
import { sampleEvents } from "@/lib/sample-events";
import type { EventGroupDate } from "@/lib/types";

/**
 * The live event page's own states (docs/design/brand-direction-one.md
 * §6.14): the branded loader, a 404, and an error with "Try again", plus the
 * document title for each.
 */
const getPublicEventBySlug = vi.fn();
vi.mock("@/lib/api/public-events", () => ({
  getPublicEventBySlug: (...args: unknown[]) => getPublicEventBySlug(...args),
}));
const cancelPendingOrder = vi.fn();
vi.mock("@/lib/api/seating", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/seating")>()),
  cancelPendingOrder: (...args: unknown[]) => cancelPendingOrder(...args),
}));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
// The loaded page's own requests (view beacon, Who's Going) aren't what's tested here.
vi.mock("@/lib/api/analytics", () => ({ recordEventView: vi.fn(), recordOutboundClick: vi.fn() }));
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: () => new Promise(() => {}),
  getMyGoingStatus: () => new Promise(() => {}),
  listGoingAttendees: () => new Promise(() => {}),
  setGoing: vi.fn(),
  unsetGoing: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/events/neon-static",
  useSearchParams: () => new URLSearchParams(),
}));

function publicEvent(slug: string): PublicEvent {
  const event = sampleEvents.find((e) => e.slug === slug);
  if (!event) throw new Error(`no sample ${slug}`);
  return {
    organiserId: "org-1",
    eventId: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    category: event.category,
    venueName: event.venueName,
    venueAddress: event.venueAddress,
    suburb: event.suburb,
    startsAt: event.startsAt,
    endsAt: event.endsAt ?? event.startsAt,
    organiserName: event.organiserName,
    imageUrl: event.imageUrl,
    ticketTypes: event.ticketTypes,
    ticketingMode: "sheltuh",
    externalTicketUrl: undefined,
    externalFree: false,
    externalProvider: null,
  };
}

/** A promise settled from the test. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (err: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  document.title = "Sheltüh";
});
afterEach(() => {
  cleanup();
  getPublicEventBySlug.mockReset();
});

describe("LiveEventDetails", () => {
  it("shows the branded loader as a status while loading, then titles the tab with the event", async () => {
    const load = deferred<PublicEvent>();
    getPublicEventBySlug.mockReturnValue(load.promise);
    render(<LiveEventDetails slug="neon-static" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading event…");
    expect(document.title).toBe("Sheltüh");

    await act(async () => load.resolve(publicEvent("neon-static")));
    expect(screen.getByRole("heading", { level: 1, name: "Neon Static" })).toBeInTheDocument();
    expect(document.title).toBe("Neon Static — Sheltüh");
  });

  it("carries the organiser's website, links and bio from the API into the Host card", async () => {
    getPublicEventBySlug.mockResolvedValue({
      ...publicEvent("neon-static"),
      organiserWebsiteUrl: "https://host.example/",
      organiserSocialLinks: { youtube: "https://www.youtube.com/@host", linkedin: "https://www.linkedin.com/company/host" },
      organiserBio: "We host things.",
    });
    render(<LiveEventDetails slug="neon-static" />);
    const host = await screen.findByRole("region", { name: "Organiser" });
    expect(within(host).getByRole("link", { name: /^Website: host\.example/ })).toBeInTheDocument();
    expect(within(host).getByRole("link", { name: /^YouTube/ })).toHaveAttribute("href", "https://www.youtube.com/@host");
    expect(within(host).getByRole("link", { name: /^LinkedIn/ })).toBeInTheDocument();
    expect(within(host).getByText("We host things.")).toBeInTheDocument();
    expect(within(host).getByRole("link", { name: /^View profile/ })).toHaveAttribute("href", "/organisers/org-1");
  });

  it("titles a missing event 'Event not found'", async () => {
    getPublicEventBySlug.mockRejectedValue(new ApiError(404, "Event not found."));
    render(<LiveEventDetails slug="gone" />);
    // NotFoundMessage owns the wording.
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    // The title is set in an effect after the heading renders.
    await waitFor(() => expect(document.title).toBe("Event not found — Sheltüh"));
  });

  it("on an error: a heading, the reason as an alert, Try again and a way back; titled to match", async () => {
    getPublicEventBySlug.mockRejectedValue(new ApiError(503, "The service is busy."));
    render(<LiveEventDetails slug="neon-static" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Couldn’t load this event" })).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The service is busy.");
    expect(alert).toHaveClass("border-danger");
    expect(screen.getByRole("button", { name: "Try again" })).toHaveClass("btn-outline");
    expect(screen.getByRole("link", { name: "Back to all events" })).toHaveAttribute("href", "/");
    await waitFor(() => expect(document.title).toBe("Couldn’t load event — Sheltüh"));
  });

  it("Try again keeps focus on the button while it works and if it fails again, re-announcing the error", async () => {
    getPublicEventBySlug.mockRejectedValueOnce(new ApiError(503, "The service is busy."));
    render(<LiveEventDetails slug="neon-static" />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    const firstAlert = screen.getByRole("alert");
    retry.focus();

    const second = deferred<PublicEvent>();
    getPublicEventBySlug.mockReturnValueOnce(second.promise);
    fireEvent.click(retry);
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(2);
    // Busy, not disabled: focus stays put, and a press meanwhile does nothing.
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(retry).toHaveFocus();
    expect(screen.getByText("Trying again…", { selector: "[role=status]" })).toBeInTheDocument();
    fireEvent.click(retry);
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(2);

    await act(async () => second.reject(new ApiError(503, "Still busy.")));
    expect(retry).toHaveFocus();
    expect(retry).not.toHaveAttribute("aria-disabled", "true");
    // A new alert element, so it's announced again.
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Still busy.");
    expect(alert).not.toBe(firstAlert);
  });

  it("when Try again gets the event, focus moves to its title", async () => {
    getPublicEventBySlug.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<LiveEventDetails slug="neon-static" />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    retry.focus();
    getPublicEventBySlug.mockResolvedValueOnce(publicEvent("neon-static"));
    await act(async () => fireEvent.click(retry));
    const heading = screen.getByRole("heading", { level: 1, name: "Neon Static" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.title).toBe("Neon Static — Sheltüh");
  });

  it("focus still moves to the title when Try again is pressed before the error view's effects have run", async () => {
    // A fast press (or a slow machine, as in CI): the error view is on screen, but React hasn't yet run
    // its passive effects when the click lands, so they run first, inside the click.
    getPublicEventBySlug.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    getPublicEventBySlug.mockResolvedValueOnce(publicEvent("neon-static"));
    render(<LiveEventDetails slug="neon-static" />);
    // Resolves in the microtask after the error view's DOM is committed: before the scheduler's
    // separate task that runs its effects.
    const retry = await new Promise<HTMLElement>((resolve) => {
      const observer = new MutationObserver(() => {
        const button = screen.queryByRole("button", { name: "Try again" });
        if (!button) return;
        observer.disconnect();
        resolve(button);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    retry.focus();
    await act(async () => fireEvent.click(retry));
    const heading = screen.getByRole("heading", { level: 1, name: "Neon Static" });
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe("LiveEventDetails with the event the server rendered", () => {
  /** A date of its own, well clear of the test run's clock: 8:00 pm to 11:30 pm on 6 Mar 2099 in Melbourne. */
  const served = (): PublicEvent => ({
    ...publicEvent("neon-static"),
    startsAt: "2099-03-06T09:00:00.000Z",
    endsAt: "2099-03-06T12:30:00.000Z",
  });
  const BEFORE_IT = Date.parse("2099-03-01T00:00:00.000Z");
  const AFTER_IT = Date.parse("2099-03-07T00:00:00.000Z");

  it("the event is on the page from the first render, with no loading state", () => {
    getPublicEventBySlug.mockReturnValue(new Promise(() => {}));
    render(<LiveEventDetails slug="neon-static" initial={{ event: served(), renderedAt: BEFORE_IT }} />);
    expect(screen.getByRole("heading", { level: 1, name: "Neon Static" })).toBeInTheDocument();
    expect(screen.queryByText("Loading event…")).toBeNull();
    expect(document.title).toBe("Neon Static — Sheltüh");
  });

  it("keeps the server's page title (one naming its place and date) while the event's title is the same", async () => {
    const pageTitle = "Neon Static, Collingwood · Sat 6 Mar — Sheltüh";
    const load = deferred<PublicEvent>();
    getPublicEventBySlug.mockReturnValue(load.promise);
    render(<LiveEventDetails slug="neon-static" initial={{ event: served(), renderedAt: BEFORE_IT, pageTitle }} />);
    expect(document.title).toBe(pageTitle);
    // The browser's own load, still the same title: the server's page title stays.
    await act(async () => load.resolve(served()));
    expect(document.title).toBe(pageTitle);
  });

  it("an event renamed since the server rendered it: its new title, not the server's page title", async () => {
    getPublicEventBySlug.mockResolvedValue({ ...served(), title: "Neon Static II" });
    render(
      <LiveEventDetails
        slug="neon-static"
        initial={{ event: served(), renderedAt: BEFORE_IT, pageTitle: "Neon Static, Collingwood · Sat 6 Mar — Sheltüh" }}
      />,
    );
    await waitFor(() => expect(document.title).toBe("Neon Static II — Sheltüh"));
  });

  it("is in the server's HTML: the title, when, where, the host and the ticket prices", () => {
    getPublicEventBySlug.mockReturnValue(new Promise(() => {}));
    const html = renderToString(<LiveEventDetails slug="neon-static" initial={{ event: served(), renderedAt: BEFORE_IT }} />);
    for (const text of ["Neon Static", "Fri 6 Mar", "8:00 pm", served().venueName, served().organiserName, "A$32.30"]) {
      expect(html, text).toContain(text);
    }
    expect(html).not.toContain("Loading event");
    // A server render reads nothing in the browser's name.
    expect(getPublicEventBySlug).not.toHaveBeenCalled();
  });

  it("still loads the event in the browser, and that answer replaces the server's copy", async () => {
    const load = deferred<PublicEvent>();
    getPublicEventBySlug.mockReturnValue(load.promise);
    render(<LiveEventDetails slug="neon-static" initial={{ event: served(), renderedAt: BEFORE_IT }} />);
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(1);
    expect(getPublicEventBySlug).toHaveBeenCalledWith("neon-static");
    expect(screen.queryByText("Sold out")).toBeNull();

    // Sold out since the page was rendered: the API's answer is what the page then says.
    const fresh = served();
    await act(async () =>
      load.resolve({ ...fresh, soldOut: true, ticketTypes: fresh.ticketTypes.map((ticket) => ({ ...ticket, soldOut: true, remaining: 0 })) }),
    );
    expect(screen.getAllByText("Sold out").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { level: 1, name: "Neon Static" })).toBeInTheDocument();
  });

  it("a 404 from the API takes the event off the page: it was unpublished since the server rendered it", async () => {
    getPublicEventBySlug.mockRejectedValue(new ApiError(404, "Event not found."));
    render(<LiveEventDetails slug="neon-static" initial={{ event: served(), renderedAt: BEFORE_IT }} />);
    await waitFor(() => expect(document.title).toBe("Event not found — Sheltüh"));
    expect(screen.queryByRole("heading", { level: 1, name: "Neon Static" })).toBeNull();
    expect(screen.queryByText(served().venueName)).toBeNull();
  });

  it("any other failure leaves the server's copy up, with no error in its place", async () => {
    const load = deferred<PublicEvent>();
    getPublicEventBySlug.mockReturnValue(load.promise);
    render(<LiveEventDetails slug="neon-static" initial={{ event: served(), renderedAt: BEFORE_IT }} />);
    await act(async () => load.reject(new ApiError(503, "The service is busy.")));
    expect(screen.getByRole("heading", { level: 1, name: "Neon Static" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Couldn’t load this event" })).toBeNull();
    expect(screen.queryByText("The service is busy.")).toBeNull();
    expect(document.title).toBe("Neon Static — Sheltüh");
  });

  it("takes over HTML rendered before the event ended without a mismatch, then says it has ended", async () => {
    getPublicEventBySlug.mockReturnValue(new Promise(() => {}));
    const initial = { event: served(), renderedAt: BEFORE_IT };
    // The server's render, cached; then a visit after the event is over.
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.innerHTML = renderToString(<LiveEventDetails slug="neon-static" initial={initial} />);
    expect(container.textContent).not.toContain("This event has ended.");
    expect(container.querySelector("[data-buy-bar]")).not.toBeNull();

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AFTER_IT);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const recoverable = vi.fn();
    let root!: ReturnType<typeof hydrateRoot>;
    try {
      await act(async () => {
        root = hydrateRoot(container, <LiveEventDetails slug="neon-static" initial={initial} />, { onRecoverableError: recoverable });
      });
      // Nothing was thrown away and rendered again: the browser's first render agreed with the server's.
      expect(recoverable).not.toHaveBeenCalled();
      expect(consoleError.mock.calls.filter(([message]) => /hydrat|did not match|didn't match/i.test(String(message)))).toEqual([]);
      // Straight after, the real clock: nothing is for sale any more.
      expect(container.textContent).toContain("This event has ended.");
      expect(container.querySelector("[data-buy-bar]")).toBeNull();
    } finally {
      await act(async () => root?.unmount());
      container.remove();
      consoleError.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("LiveEventDetails document title vs streamed metadata", () => {
  it("keeps the event's title when the route's own title lands afterwards", async () => {
    getPublicEventBySlug.mockResolvedValue(publicEvent("neon-static"));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1, name: "Neon Static" });
    await waitFor(() => expect(document.title).toBe("Neon Static — Sheltüh"));
    // As Next does when generateMetadata's result streams in late.
    await act(async () => {
      document.title = "Sheltüh";
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.title).toBe("Neon Static — Sheltüh");
  });
});

describe("LiveEventDetails — an event with several dates", () => {
  const dateOf = (event: PublicEvent, startsAt: string, extra: Partial<EventGroupDate> = {}): EventGroupDate => ({
    eventId: event.eventId,
    slug: event.slug,
    title: event.title,
    startsAt,
    endsAt: startsAt,
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: event.venueName,
    suburb: event.suburb,
    soldOut: false,
    ...extra,
  });
  const first: PublicEvent = { ...publicEvent("neon-static"), startsAt: "2099-01-09T09:00:00.000Z", endsAt: "2099-01-09T12:00:00.000Z" };
  const second: PublicEvent = { ...first, eventId: "evt-sydney", slug: "neon-static-sydney", startsAt: "2099-01-16T09:00:00.000Z", endsAt: "2099-01-16T12:00:00.000Z" };
  const dates = [
    dateOf(first, first.startsAt),
    dateOf(second, second.startsAt, { venueName: "Oxford Art Factory", suburb: "Darlinghurst", state: "NSW", timeZone: "Australia/Sydney" }),
    dateOf(first, "2099-01-23T09:00:00.000Z", { eventId: "evt-perth", slug: "neon-static-perth", venueName: "The Bird", suburb: "Northbridge", state: "WA", timeZone: "Australia/Perth", soldOut: true }),
  ];
  const withDates = (event: PublicEvent, list = dates): PublicEvent => ({ ...event, group: { id: "g", moreDates: list.length - 1, dates: list } });
  const picker = () => screen.getByRole("navigation", { name: "Choose a date" });

  const disclosure = () => picker().querySelector("details") as HTMLDetailsElement;
  const summary = () => picker().querySelector("summary") as HTMLElement;
  /** What a link or the summary says, as one line. */
  const words = (element: HTMLElement) => (element.textContent ?? "").replace(/\s+/g, " ").trim();

  it("shows the date on screen right after the facts, closed, with the others under it, each a link to its own page", async () => {
    getPublicEventBySlug.mockResolvedValue(withDates(first));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(document.querySelector("[data-event-facts]")?.nextElementSibling).toBe(picker());
    expect(disclosure()).not.toHaveAttribute("open");
    // The date on screen: marked, in words too, with how many there are, and not repeated in the list.
    expect(summary()).toHaveAttribute("aria-current", "page");
    expect(words(summary())).toMatch(/^Fri 9 Jan 2099 .+, 8:00 pm This date 3 dates$/);
    const links = within(picker()).getAllByRole("link", { hidden: true });
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/events/neon-static-sydney", "/events/neon-static-perth"]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, null]);
    // The full date first, then the venue, its place and the time, in the date's own zone.
    expect(words(links[0])).toBe("Fri 16 Jan 2099 Oxford Art Factory Darlinghurst, NSW, 8:00 pm");
    expect(words(links[1])).toBe("Fri 23 Jan 2099 The Bird Northbridge, WA, 5:00 pm Perth time Sold out");
  });

  it("opens and closes from the summary, and Escape closes it with focus back there", async () => {
    getPublicEventBySlug.mockResolvedValue(withDates(first));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(summary());
    expect(disclosure()).toHaveAttribute("open");
    const link = within(picker()).getByRole("link", { name: /Oxford Art Factory/ });
    link.focus();
    fireEvent.keyDown(link, { key: "Escape" });
    expect(disclosure()).not.toHaveAttribute("open");
    expect(summary()).toHaveFocus();
  });

  it("starts open when the date on screen is sold out", async () => {
    getPublicEventBySlug.mockResolvedValue(withDates(first, [{ ...dates[0], soldOut: true }, ...dates.slice(1)]));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(disclosure()).toHaveAttribute("open");
    expect(summary()).toHaveTextContent("Sold out");
  });

  it("says an ended date has ended on its own page, not that it's sold out, and starts open", async () => {
    const past = { startsAt: "2026-01-09T09:00:00.000Z", endsAt: "2026-01-09T12:00:00.000Z" };
    getPublicEventBySlug.mockResolvedValue(withDates({ ...first, ...past }, [dateOf(first, past.startsAt, { ...past, soldOut: true }), ...dates.slice(1)]));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(disclosure()).toHaveAttribute("open");
    expect(summary()).toHaveTextContent(/This date\s*Ended/);
    expect(summary()).not.toHaveTextContent("Sold out");
    expect(within(picker()).getAllByRole("link")[0]).not.toHaveTextContent("Ended");
  });

  it("has no picker for an event with one date", async () => {
    getPublicEventBySlug.mockResolvedValue(first);
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("navigation", { name: "Choose a date" })).toBeNull();
  });

  it("lists every other date of a long run, in order, wherever the date on screen falls in it", async () => {
    const run = Array.from({ length: 8 }, (_, i) =>
      dateOf(first, `2099-02-0${i + 1}T09:00:00.000Z`, { eventId: i === 6 ? first.eventId : `evt-${i}`, slug: `d-${i}` }),
    );
    getPublicEventBySlug.mockResolvedValue(withDates(first, run));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(words(summary())).toMatch(/^Sat 7 Feb 2099.* 8 dates$/);
    const links = within(picker()).getAllByRole("link", { hidden: true });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([0, 1, 2, 3, 4, 5, 7].map((i) => `/events/d-${i}`));
  });

  it("carries no ticket choice from one date to another", async () => {
    getPublicEventBySlug.mockResolvedValue(withDates(first));
    const { rerender } = render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    const chosen = () => screen.getAllByRole("group", { name: /^Quantity for / })[0].textContent;
    const none = chosen();
    fireEvent.click(screen.getAllByRole("button", { name: /^Increase quantity for / })[0]);
    expect(chosen()).not.toBe(none);
    fireEvent.click(summary());
    getPublicEventBySlug.mockResolvedValue(withDates(second));
    // Even without the page's own key on the slug.
    rerender(<LiveEventDetails slug="neon-static-sydney" />);
    await waitFor(() => expect(summary()).toHaveTextContent("Oxford Art Factory"));
    expect(chosen()).toBe(none);
    // Nor an open list.
    expect(disclosure()).not.toHaveAttribute("open");
  });
});

describe("LiveEventDetails: back from the payment page", () => {
  const ORDER = `ord_${"c".repeat(32)}`;

  it("once this buyer's held tickets are released, reads the event again past the shared copy, in place", async () => {
    const event = publicEvent("neon-static");
    const left = (remaining: number) => ({
      ...event,
      startsAt: "2099-03-06T09:00:00.000Z",
      endsAt: "2099-03-06T12:30:00.000Z",
      ticketTypes: event.ticketTypes.map((t, i) => (i === 0 ? { ...t, remaining, soldOut: false } : t)),
    });
    window.sessionStorage.setItem(
      "sheltuh:pending-checkout",
      JSON.stringify({ orderId: ORDER, slug: "neon-static", at: Date.now(), held: true }),
    );
    cancelPendingOrder.mockResolvedValue({ status: "released" });
    getPublicEventBySlug.mockResolvedValueOnce(left(0)).mockResolvedValueOnce(left(2));
    render(<LiveEventDetails slug="neon-static" />);

    await waitFor(() => expect(getPublicEventBySlug).toHaveBeenCalledTimes(2));
    expect(getPublicEventBySlug.mock.calls[0]).toEqual(["neon-static"]);
    expect(getPublicEventBySlug.mock.calls[1]).toEqual(["neon-static", { fresh: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(cancelPendingOrder.mock.invocationCallOrder[0]).toBeLessThan(getPublicEventBySlug.mock.invocationCallOrder[1]);
    expect((await screen.findAllByText(/the tickets held for you have been released/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/in other people's baskets/)).toBeNull();
    const more = screen.getAllByRole("button", { name: /^Increase quantity for / })[0];
    expect(more).not.toHaveAttribute("aria-disabled", "true");
  });
});
