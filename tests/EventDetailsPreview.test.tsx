// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftToPreviewEvent, type PreviewDraft } from "@/components/dashboard/editor/preview-event";
import EventDetailsView from "@/components/EventDetailsView";
import { sampleEvents } from "@/lib/sample-events";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The event editor's live preview mode (docs/design/event-editor.md §5.10): EventDetailsView's `preview` prop is the
 * page with none of its live behaviour, and a muted stand-in for what the draft doesn't have yet.
 */
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const recordOutboundClick = vi.fn();
const recordEventView = vi.fn();
vi.mock("@/lib/api/analytics", () => ({
  recordOutboundClick: (...a: unknown[]) => recordOutboundClick(...a),
  recordEventView: (...a: unknown[]) => recordEventView(...a),
}));
const going = { getGoingSummary: vi.fn(), getMyGoingStatus: vi.fn(), listGoingAttendees: vi.fn() };
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: (...a: unknown[]) => going.getGoingSummary(...a),
  getMyGoingStatus: (...a: unknown[]) => going.getMyGoingStatus(...a),
  listGoingAttendees: (...a: unknown[]) => going.listGoingAttendees(...a),
  setGoing: vi.fn(),
  unsetGoing: vi.fn(),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
  recordOutboundClick.mockReset();
  recordEventView.mockReset();
  for (const fn of Object.values(going)) fn.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DRAFT: PreviewDraft = {
  title: "Neon Static",
  description: "Four bands.",
  category: "live-music",
  suburb: "Collingwood",
  state: "VIC",
  timeZone: "Australia/Melbourne",
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  pin: { lat: -37.8, lng: 144.98 },
  start: { date: "2026-10-10", time: "20:00" },
  end: { date: "2026-10-10", time: "23:00" },
  organiserName: "Static Collective",
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 50 }],
  ticketingMode: "sheltuh",
  externalFree: false,
  refundPolicy: "no_change_of_mind",
  refundDays: Number.NaN,
};

function previewOf(draft: PreviewDraft) {
  const { event, missing } = draftToPreviewEvent(draft);
  return render(<EventDetailsView event={event} demo={false} preview={{ missing }} />);
}

describe("draftToPreviewEvent", () => {
  it("maps the draft in the event page's shape: instants in the event's zone, all-inclusive tickets, no seating", () => {
    const { event, missing } = draftToPreviewEvent(DRAFT);
    expect(event.startsAt).toBe("2026-10-10T09:00:00.000Z"); // 8:00 pm AEDT
    expect(event.endsAt).toBe("2026-10-10T12:00:00.000Z");
    expect(event.coordinates).toEqual({ lat: -37.8, lng: 144.98 });
    expect(event.ticketTypes).toEqual([
      { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 50 },
    ]);
    expect(event.seating).toBeUndefined();
    expect(missing).toEqual({ title: false, description: false, when: false, where: false });
  });

  it("flags what's missing, and a half-typed date isn't a date", () => {
    const { missing } = draftToPreviewEvent({
      ...DRAFT,
      title: " ",
      description: "",
      venueName: "",
      venueAddress: "",
      start: { date: "2026-10-10", time: "" },
    });
    expect(missing).toEqual({ title: true, description: true, when: true, where: true });
  });

  it("carries a ticket's description (trimmed), and leaves it out when blank", () => {
    const { event } = draftToPreviewEvent({
      ...DRAFT,
      ticketTypes: [
        { id: "a", name: "A", description: "  Includes a drink  ", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 5 },
        { id: "b", name: "B", description: "   ", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 5 },
      ],
    });
    expect(event.ticketTypes[0].description).toBe("Includes a drink");
    expect("description" in event.ticketTypes[1]).toBe(false);
  });

  it("a ticket set to open after the one above previews as waiting (not the first, not a seated one)", () => {
    const tier = (id: string, name: string, extra: Partial<PreviewDraft["ticketTypes"][number]> = {}) => ({
      id,
      name,
      priceCents: 3000,
      feePolicy: "buyer-pays" as const,
      quantityAvailable: 5,
      ...extra,
    });
    const { event } = draftToPreviewEvent({
      ...DRAFT,
      ticketTypes: [
        tier("a", " First ", { opensAfterPrevious: true }),
        tier("b", "Second", { opensAfterPrevious: true }),
        tier("c", "Third", { opensAfterPrevious: true, seated: true }),
        tier("d", "Fourth", { opensAfterPrevious: false }),
      ],
    });
    const [a, b, c, d] = event.ticketTypes;
    expect(a.opensAfter).toBeUndefined();
    expect(b.opensAfter).toEqual({ ticketTypeId: "a", name: "First" });
    expect(c.opensAfter).toBeUndefined();
    expect(d.opensAfter).toBeUndefined();
  });

  it("an external draft has no ticket types, and no refund terms", () => {
    const { event } = draftToPreviewEvent({
      ...DRAFT,
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/x",
    });
    expect(event.ticketTypes).toEqual([]);
    expect(event.refundPolicy).toBeUndefined();
  });
});

describe("EventDetailsView preview", () => {
  it("shows a waiting ticket as waiting, with no stepper, and prices from the tickets on sale", () => {
    previewOf({
      ...DRAFT,
      ticketTypes: [
        { id: "a", name: "First release", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 5 },
        { id: "b", name: "Second release", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 5, opensAfterPrevious: true },
      ],
    });
    expect(screen.getByText("Opens after First release")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Increase quantity for Second release" })).toBeNull();
    expect(screen.getByRole("button", { name: "Increase quantity for First release" })).toBeInTheDocument();
    // The cheaper second ticket isn't on sale yet: the starting price is the one on sale, never A$20's. (The bar says
    // "From" before a choice even for one price, so a starting price never reads as a total.)
    expect(document.querySelector("[data-buy-bar] [data-bar-amount]")).toHaveTextContent(/^From A\$32\.30$/);
    expect(document.querySelector("[data-buy-bar]")).not.toHaveTextContent("A$21");
    expect(screen.queryByText(/From A\$21/)).toBeNull();
    expect(screen.getAllByText(/A\$32\.30/).length).toBeGreaterThan(0);
  });

  it("shows the draft, with the ticket's all-inclusive price and description", () => {
    previewOf({
      ...DRAFT,
      ticketTypes: [{ ...DRAFT.ticketTypes[0], description: "Standing, all bands." }],
    });
    expect(screen.getByRole("heading", { level: 1, name: "Neon Static" })).toBeInTheDocument();
    expect(screen.getByText("Standing, all bands.")).toBeInTheDocument();
    expect(screen.getAllByText(/A\$32\.30/).length).toBeGreaterThan(0);
  });

  it("has none of the live page's behaviour: no view, no Who's Going, no breadcrumb, no report line, no map, no sticky bar", () => {
    const { container } = previewOf(DRAFT);
    expect(recordEventView).not.toHaveBeenCalled();
    expect(going.getGoingSummary).not.toHaveBeenCalled();
    expect(going.getMyGoingStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
    expect(screen.queryByText(/Report this event/)).toBeNull();
    expect(screen.queryByText(/Who.s Going/i)).toBeNull();
    expect(screen.queryByRole("region", { name: "Organiser" })).toBeNull();
    expect(container.querySelector("[data-event-location]")).not.toBeNull();
    expect(container.querySelector("[data-event-map]")).toBeNull();
    const bar = container.querySelector("[data-buy-bar]");
    expect(bar).not.toBeNull();
    expect(bar).toHaveClass("static");
    expect(bar).not.toHaveClass("sticky");
  });

  it("the live page, without the prop, still has them", () => {
    const { container } = render(<EventDetailsView event={sampleEvents[0] as SheltuhEvent} demo />);
    // The breadcrumb twice: above the photo from 640px, at the end of the details on a phone (CSS shows one).
    expect(screen.getAllByRole("navigation", { name: "Breadcrumb" })).toHaveLength(2);
    expect(screen.getByText(/Report this event/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Organiser" })).toBeInTheDocument();
    expect(container.querySelector("[data-buy-bar]")).toHaveClass("sticky");
    expect(container.querySelector("[data-event-map]")).not.toBeNull();
  });

  it("says what's missing in the page's own places, in muted text", () => {
    previewOf({
      ...DRAFT,
      title: "",
      description: "",
      venueName: "",
      venueAddress: "",
      start: { date: "", time: "" },
      end: { date: "", time: "" },
      ticketTypes: [],
    });
    expect(screen.getByRole("heading", { level: 1, name: "Untitled event" })).toBeInTheDocument();
    for (const text of ["Add a description", "Date and time to be added", "Venue to be added"]) {
      expect(screen.getByText(text)).toHaveClass("text-muted");
    }
    expect(screen.getByText("Tickets coming soon.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add to calendar/ })).toBeNull();
  });

  // CodeRabbit (PR 43): a ticketed draft without a date used to show its stand-in start (1 Jan 2099) in the buy bar.
  it("a ticketed draft without a date: the buy bar has its price but no date line; with a date, the date line", () => {
    const { container } = previewOf({ ...DRAFT, start: { date: "", time: "" }, end: { date: "", time: "" } });
    const bar = container.querySelector("[data-buy-bar]");
    expect(bar).not.toBeNull();
    expect(bar).toHaveTextContent("A$32.30");
    expect(bar?.querySelector(".mono-s")).toBeNull();
    expect(bar).not.toHaveTextContent(/2099|Jan/);
    expect(screen.getByText("Date and time to be added")).toBeInTheDocument();
    cleanup();

    const dated = previewOf(DRAFT).container.querySelector("[data-buy-bar]");
    expect(dated?.querySelector(".mono-s")).toHaveTextContent("Sat 10 Oct · 8:00 pm");
  });

  it("an external ticket link counts no click", () => {
    previewOf({ ...DRAFT, ticketingMode: "external", externalTicketUrl: "https://events.humanitix.com/neon-static" });
    const link = screen.getAllByRole("link", { name: /Buy tickets/ })[0];
    fireEvent.click(link);
    fireEvent.mouseUp(link, { button: 1 });
    expect(recordOutboundClick).not.toHaveBeenCalled();
  });
});

describe("the editor's preview: Before you go", () => {
  it("carries the rows as the API will store them (cleaned), and none when they're blank", () => {
    expect(
      draftToPreviewEvent({ ...DRAFT, beforeYouGo: [{ label: " Entry ", value: " Doors  7 pm\n" }, { label: "", value: " " }] }).event
        .beforeYouGo,
    ).toEqual([{ label: "Entry", value: "Doors 7 pm" }]);
    for (const blank of [undefined, [], [{ label: " ", value: "" }]]) {
      expect(draftToPreviewEvent({ ...DRAFT, beforeYouGo: blank }).event).not.toHaveProperty("beforeYouGo");
    }
  });

  it("shows \"The essentials.\" in the preview with the draft's rows, and nothing without them", () => {
    previewOf({ ...DRAFT, beforeYouGo: [{ label: "Entry", value: "5:00 pm – 8:00 pm" }, { label: "Age", value: "18+" }] });
    const section = screen.getByRole("region", { name: "The essentials." });
    expect(section).toHaveTextContent("The essentials.01 / Entry5:00 pm – 8:00 pm02 / Age18+");
    cleanup();

    previewOf(DRAFT);
    expect(screen.queryByRole("region", { name: "The essentials." })).toBeNull();
  });
});

describe("the editor's preview: last entry", () => {
  const at = (time: string) => ({ date: "", time });

  it("is the typed time on the start's date, or the next day when earlier than the start, in the event's zone", () => {
    expect(draftToPreviewEvent({ ...DRAFT, lastEntry: at("22:30") }).event.lastEntryAt).toBe("2026-10-10T11:30:00.000Z");
    const overnight = { ...DRAFT, end: { date: "2026-10-11", time: "03:00" } };
    expect(draftToPreviewEvent({ ...overnight, lastEntry: at("01:00") }).event.lastEntryAt).toBe("2026-10-10T14:00:00.000Z");
    const perth = { ...DRAFT, state: "WA" as const, timeZone: "Australia/Perth" };
    expect(draftToPreviewEvent({ ...perth, lastEntry: at("22:30") }).event.lastEntryAt).toBe("2026-10-10T14:30:00.000Z");
  });

  it("for an event of 24 hours or more, is on the typed date", () => {
    const festival = { ...DRAFT, end: { date: "2026-10-12", time: "23:00" } };
    // Sun 11 Oct, 9:00 pm AEDT.
    expect(draftToPreviewEvent({ ...festival, lastEntry: { date: "2026-10-11", time: "21:00" } }).event.lastEntryAt).toBe("2026-10-11T10:00:00.000Z");
    // No date yet: none shown.
    expect(draftToPreviewEvent({ ...festival, lastEntry: at("21:00") }).event).not.toHaveProperty("lastEntryAt");
  });

  it("is left out while blank, outside the start and end, or with no valid start", () => {
    for (const lastEntry of [undefined, at(""), at("23:00"), at("19:00")]) {
      expect(draftToPreviewEvent({ ...DRAFT, lastEntry }).event).not.toHaveProperty("lastEntryAt");
    }
    expect(draftToPreviewEvent({ ...DRAFT, start: { date: "", time: "" }, lastEntry: at("22:30") }).event).not.toHaveProperty("lastEntryAt");
  });

  it("shows the last entry line in the preview's date facts", () => {
    const { container } = previewOf({ ...DRAFT, lastEntry: { date: "", time: "22:30" } });
    expect(container.querySelector("[data-event-last-entry]")).toHaveTextContent(/^Last entry 10:30 pm$/);
    cleanup();
    const again = previewOf(DRAFT);
    expect(again.container.querySelector("[data-event-last-entry]")).toBeNull();
  });
});
