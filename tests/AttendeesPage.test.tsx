// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AttendeesContent from "@/components/dashboard/attendees/AttendeesContent";
import type { OrganiserEventCounts, OrganiserEventSummary, OrganiserRecord } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { SHOW_YEAR } from "./test-utils/show-year";

// The organiser's Attendees page (/dashboard/attendees): who's coming to each event, as counts only.

const getOrganiserEventsSummary = vi.fn();
vi.mock("@/lib/api/organiser-summary", () => ({
  getOrganiserEventsSummary: (...args: unknown[]) => getOrganiserEventsSummary(...args),
}));
const organiser: Pick<OrganiserRecord, "organiserId" | "status" | "displayName" | "payoutsEnabled"> = {
  organiserId: "org-1",
  status: "approved",
  displayName: "Here & Now",
  payoutsEnabled: true,
};
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser, error: null, refetch: vi.fn() }),
}));

const COUNTS: OrganiserEventCounts = {
  all: 2,
  live: 2,
  drafts: 0,
  past: 0,
  byStage: { live: 2, sold_out: 0, ended: 0, draft: 0, in_review: 0, changes_needed: 0, unpublished: 0 },
};

function event(id: string, title: string, overrides: Partial<OrganiserEventSummary> = {}): OrganiserEventSummary {
  return {
    eventId: id,
    title,
    slug: id,
    stage: "live",
    startsAt: `${SHOW_YEAR}-11-21T06:00:00.000Z`,
    endsAt: `${SHOW_YEAR}-11-21T10:00:00.000Z`,
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "",
    suburb: "Brunswick",
    ticketingMode: "sheltuh",
    free: false,
    ticketsSold: 64,
    capacity: 120,
    grossCents: 0,
    netCents: 0,
    ...overrides,
  };
}

function renderPage() {
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <AttendeesContent />
    </FakeAuthProvider>,
  );
}

beforeEach(() => getOrganiserEventsSummary.mockReset());
afterEach(cleanup);

describe("Attendees", () => {
  it("shows each upcoming event's tickets, check-ins and passes-on, with its Orders and Check-in", async () => {
    getOrganiserEventsSummary.mockResolvedValue({
      items: [
        event("evt-here", "Here & Now", { attendance: { tickets: 64, checkedIn: 12, transfers: 3 } }),
        event("evt-ext", "Elsewhere", { ticketingMode: "external" }),
      ],
      counts: COUNTS,
    });
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Attendees" })).toBeInTheDocument();
    const card = within(await screen.findByRole("article", { name: "Here & Now" }));
    expect(card.getAllByRole("term").map((t) => t.textContent)).toEqual(["Tickets", "Checked in", "Passed on"]);
    expect(card.getAllByRole("definition").map((d) => d.textContent)).toEqual(["64", "12", "3"]);
    expect(card.getByRole("link", { name: /^Orders\s*for Here & Now$/ })).toHaveAttribute("href", "/dashboard/events/evt-here/orders");
    expect(card.getByRole("link", { name: /^Check-in\s*for Here & Now$/ })).toHaveAttribute("href", "/dashboard/evt-here/check-in");
    const external = within(screen.getByRole("article", { name: "Elsewhere" }));
    expect(external.getByText("Tickets are sold on another site, so there’s no list here.")).toBeInTheDocument();
    expect(external.queryByRole("link")).toBeNull();
    expect(getOrganiserEventsSummary).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ filter: "live" }));
  });

  it("Past lists ended events without Check-in; no events is said", async () => {
    getOrganiserEventsSummary.mockResolvedValueOnce({ items: [], counts: COUNTS });
    renderPage();
    expect(await screen.findByRole("heading", { name: "No one to show yet" })).toBeInTheDocument();
    // The chip says Upcoming, so does the empty state.
    expect(screen.getByText(/No upcoming events right now\./)).toBeInTheDocument();
    getOrganiserEventsSummary.mockResolvedValueOnce({
      items: [event("evt-old", "Summer Sessions", { stage: "ended", attendance: { tickets: 96, checkedIn: 90, transfers: 0 } })],
      counts: COUNTS,
    });
    fireEvent.click(screen.getByRole("button", { name: "Past" }));
    const card = within(await screen.findByRole("article", { name: "Summer Sessions" }));
    expect(card.queryByRole("link", { name: /Check-in/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Past" })).toHaveAttribute("aria-pressed", "true");
  });

  it("an ended event nobody scanned says Not scanned, never 0; one on today keeps its 0; one days away hides them", async () => {
    getOrganiserEventsSummary.mockResolvedValue({
      items: [
        event("evt-old", "Summer Sessions", {
          stage: "ended",
          endsAt: new Date(Date.now() - 86_400_000).toISOString(),
          attendance: { tickets: 140, checkedIn: 0, transfers: 0 },
        }),
        event("evt-on", "Here & Now", {
          startsAt: new Date(Date.now() + 3_600_000).toISOString(),
          attendance: { tickets: 64, checkedIn: 0, transfers: 0 },
        }),
        event("evt-later", "Later On", { attendance: { tickets: 12, checkedIn: 0, transfers: 0 } }),
      ],
      counts: COUNTS,
    });
    renderPage();
    const values = async (name: string) =>
      within(await screen.findByRole("article", { name })).getAllByRole("definition").map((d) => d.textContent);
    expect(await values("Summer Sessions")).toEqual(["140", "Not scanned", "0"]);
    expect(await values("Here & Now")).toEqual(["64", "0", "0"]);
    expect(await values("Later On")).toEqual(["12"]);
  });

  it("says when the events couldn't load, and Try again loads them", async () => {
    getOrganiserEventsSummary.mockRejectedValueOnce(new Error("Network down"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your events couldn’t load.");
    let answer: (page: unknown) => void = () => {};
    getOrganiserEventsSummary.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // Loading while it tries again (not the old error).
    expect(screen.getByRole("progressbar", { name: "Loading your events" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    answer({ items: [event("evt-here", "Here & Now")], counts: COUNTS });
    await waitFor(() => expect(screen.getByRole("article", { name: "Here & Now" })).toBeInTheDocument());
    // No attendance sent (an older server): a dash, never a made-up 0.
    expect(within(screen.getByRole("article", { name: "Here & Now" })).getAllByRole("definition").map((d) => d.textContent)).toEqual(["–", "–", "–"]);
  });

  it("a failed Load more doesn't follow to the other list", async () => {
    getOrganiserEventsSummary.mockResolvedValueOnce({ items: [event("evt-here", "Here & Now")], nextCursor: "c1", counts: COUNTS });
    renderPage();
    const loadMore = await screen.findByRole("button", { name: "Load more" });
    getOrganiserEventsSummary.mockRejectedValueOnce(new Error("Couldn’t load more events."));
    fireEvent.click(loadMore);
    await screen.findByText("Couldn’t load more events.");
    getOrganiserEventsSummary.mockResolvedValueOnce({ items: [event("evt-old", "Summer Sessions", { stage: "ended" })], nextCursor: "c2", counts: COUNTS });
    fireEvent.click(screen.getByRole("button", { name: "Past" }));
    await screen.findByRole("article", { name: "Summer Sessions" });
    expect(screen.queryByText("Couldn’t load more events.")).toBeNull();
    expect(screen.getByRole("button", { name: "Load more" })).not.toHaveAttribute("aria-disabled", "true");
  });
});
