// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  it("lists every date right after the facts, each a link to its own page, the one on screen marked and a sold-out one tagged", async () => {
    getPublicEventBySlug.mockResolvedValue(withDates(first));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(document.querySelector("[data-event-facts]")?.nextElementSibling).toBe(picker());
    const links = within(picker()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/events/neon-static",
      "/events/neon-static-sydney",
      "/events/neon-static-perth",
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual(["page", null, null]);
    expect(links[0]).toHaveTextContent("This date");
    // When first, then the venue and its place, in the date's own zone.
    expect(links[1]).toHaveTextContent(/^Fri 16 Jan 2099, 8:00 pm Oxford Art Factory, Darlinghurst, NSW/);
    expect(links[1]).not.toHaveTextContent("Sold out");
    expect(links[2]).toHaveTextContent(/^Fri 23 Jan 2099, 5:00 pm Perth time The Bird, Northbridge, WA/);
    expect(links[2]).toHaveTextContent("Sold out");
  });

  it("says an ended date has ended on its own page, not that it's sold out", async () => {
    const past = { startsAt: "2026-01-09T09:00:00.000Z", endsAt: "2026-01-09T12:00:00.000Z" };
    getPublicEventBySlug.mockResolvedValue(withDates({ ...first, ...past }, [dateOf(first, past.startsAt, { ...past, soldOut: true }), ...dates.slice(1)]));
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    const links = within(picker()).getAllByRole("link");
    expect(links[0]).toHaveTextContent(/This date\s*Ended$/);
    expect(links[0]).not.toHaveTextContent("Sold out");
    expect(links[1]).not.toHaveTextContent("Ended");
  });

  it("has no picker for an event with one date", async () => {
    getPublicEventBySlug.mockResolvedValue(first);
    render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("navigation", { name: "Choose a date" })).toBeNull();
  });

  it("puts a long run's later dates behind a control, open when the date on screen is one of them", async () => {
    const run = Array.from({ length: 8 }, (_, i) =>
      dateOf(first, `2099-02-0${i + 1}T09:00:00.000Z`, { eventId: i === 7 ? first.eventId : `evt-${i}`, slug: `d-${i}` }),
    );
    getPublicEventBySlug.mockResolvedValue(withDates(first, run));
    const { unmount } = render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    const summary = within(picker()).getByText("3 more dates");
    expect(summary.closest("details")).toHaveAttribute("open");
    unmount();
    getPublicEventBySlug.mockResolvedValue(withDates({ ...first, eventId: "evt-0" }, run));
    render(<LiveEventDetails slug="d-0" />);
    await screen.findByRole("heading", { level: 1 });
    expect(within(picker()).getByText("3 more dates").closest("details")).not.toHaveAttribute("open");
  });

  it("carries no ticket choice from one date to another", async () => {
    getPublicEventBySlug.mockResolvedValue(withDates(first));
    const { rerender } = render(<LiveEventDetails slug="neon-static" />);
    await screen.findByRole("heading", { level: 1 });
    const chosen = () => screen.getAllByRole("group", { name: /^Quantity for / })[0].textContent;
    const none = chosen();
    fireEvent.click(screen.getAllByRole("button", { name: /^Increase quantity for / })[0]);
    expect(chosen()).not.toBe(none);
    getPublicEventBySlug.mockResolvedValue(withDates(second));
    // Even without the page's own key on the slug.
    rerender(<LiveEventDetails slug="neon-static-sydney" />);
    await waitFor(() => expect(within(picker()).getAllByRole("link")[1]).toHaveAttribute("aria-current", "page"));
    expect(chosen()).toBe(none);
  });
});
