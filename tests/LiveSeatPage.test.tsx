// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LiveSeatPage from "@/components/seating/LiveSeatPage";
import { ApiError } from "@/lib/api/client";
import type { PublicEvent } from "@/lib/api/public-events";
import { SAMPLE_SEAT_MAPS } from "@/lib/sample-seat-maps";
import { sampleEvents } from "@/lib/sample-events";
import { encodeAvailability } from "@/lib/seating/availability";
import { getTrackingRef } from "@/lib/tracking-ref";
import type { SheltuhEvent } from "@/lib/types";
import { typeName } from "./test-utils/buyerName";

const { getPublicEventBySlug, getSeatMap, getSeatAvailability, createSeatedCheckout } = vi.hoisted(() => ({
  getPublicEventBySlug: vi.fn(),
  getSeatMap: vi.fn(),
  getSeatAvailability: vi.fn(),
  createSeatedCheckout: vi.fn(),
}));
vi.mock("@/lib/api/public-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/public-events")>()),
  getPublicEventBySlug,
}));
vi.mock("@/lib/api/seating", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/seating")>()),
  getSeatMap,
  getSeatAvailability,
  createSeatedCheckout,
}));

const event = sampleEvents.find((e) => e.id === "evt-off-kilter") as SheltuhEvent;
const sample = SAMPLE_SEAT_MAPS["evt-off-kilter"];

function asPublic(title: string, version: number): PublicEvent {
  return {
    organiserId: "org-1",
    eventId: event.id,
    slug: event.slug,
    title,
    description: event.description,
    category: event.category,
    venueName: event.venueName,
    venueAddress: event.venueAddress,
    suburb: event.suburb,
    startsAt: "2026-11-01T09:00:00.000Z",
    endsAt: "2026-11-01T11:00:00.000Z",
    organiserName: event.organiserName,
    imageUrl: event.imageUrl,
    ticketTypes: event.ticketTypes,
    soldOut: false,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
    seating: { version },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-21T00:00:00.000Z"));
  window.sessionStorage.clear();
  window.sessionStorage.setItem("sheltuh:seat-tab", "list");
  for (const fn of [getPublicEventBySlug, getSeatMap, getSeatAvailability, createSeatedCheckout]) fn.mockReset();
  getSeatMap.mockImplementation(async (_id: string, version?: number) => ({
    eventId: event.id,
    version: version ?? 2,
    seatCount: sample.seatCount,
    template: sample.template,
  }));
  getSeatAvailability.mockResolvedValue({
    eventId: event.id,
    version: 1,
    seatCount: sample.seatCount,
    unavailable: encodeAvailability(sample.seatCount, sample.unavailable),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("live seat page: a map replaced while open (docs/design/seating.md §5.2)", () => {
  it("reloads the event by slug as well as the map, in place, keeping the buyer's seats", async () => {
    getPublicEventBySlug.mockResolvedValueOnce(asPublic("Off-Kilter", 1)).mockResolvedValueOnce(asPublic("Off-Kilter (new run)", 2));
    createSeatedCheckout.mockRejectedValue(
      new ApiError(409, "The seat map has changed.", { seats: "Changed." }, { code: "seat_map_changed" }),
    );
    render(<LiveSeatPage slug={event.slug} />);
    const rowA = await screen.findByRole("group", { name: "North, Row A" });
    fireEvent.click(within(rowA).getByRole("checkbox", { name: /^Seat 1, / }));
    // On a phone the name is asked for in the sheet: the first press opens it, the second books.
    fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    typeName();
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    });
    await waitFor(() => expect(getPublicEventBySlug).toHaveBeenCalledTimes(2));
    // The first load is the plain URL; the reload is keyed by the map version the availability
    // names (here still 1: the checkout's 409 doesn't say), so the CDN's older copy isn't reused.
    expect(getPublicEventBySlug).toHaveBeenNthCalledWith(1, event.slug);
    expect(getPublicEventBySlug).toHaveBeenLastCalledWith(event.slug, { seatMapVersion: 1 });
    await waitFor(() => expect(document.title).toBe("Choose seats — Off-Kilter (new run) — Sheltüh"));
    // No remount: the seat chosen before is still chosen.
    expect(within(screen.getByRole("group", { name: "North, Row A" })).getByRole("checkbox", { name: /^Seat 1, / })).toBeChecked();
  });

  it("after the poll sees a new map version, reloads the event under a URL keyed by that version", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-10-21T00:00:00.000Z"));
    const availability = (version: number) => ({
      eventId: event.id,
      version,
      seatCount: sample.seatCount,
      unavailable: encodeAvailability(sample.seatCount, sample.unavailable),
    });
    getSeatAvailability.mockReset();
    getSeatAvailability.mockResolvedValueOnce(availability(1)).mockResolvedValue(availability(2));
    getPublicEventBySlug.mockResolvedValueOnce(asPublic("Off-Kilter", 1)).mockResolvedValueOnce(asPublic("Off-Kilter (new run)", 2));
    render(<LiveSeatPage slug={event.slug} />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("group", { name: "North, Row A" })).toBeTruthy();
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(1);

    // The next poll names version 2: the event is fetched again, keyed by it.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(2);
    expect(getPublicEventBySlug).toHaveBeenLastCalledWith(event.slug, { seatMapVersion: 2 });
    expect(document.title).toBe("Choose seats — Off-Kilter (new run) — Sheltüh");
  });
});

describe("live seat page: standing tickets beside the seats", () => {
  const standing = (first: Partial<PublicEvent["ticketTypes"][number]>, version = 1): PublicEvent => ({
    ...asPublic("Off-Kilter", version),
    ticketTypes: [
      ...event.ticketTypes,
      { id: "standing", name: "Standing", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 50, soldOut: false, ...first },
    ],
  });

  /** A seat and two standing tickets, and Checkout. */
  async function askForSeatAndTwo() {
    render(<LiveSeatPage slug={event.slug} />);
    const rowA = await screen.findByRole("group", { name: "North, Row A" });
    fireEvent.click(within(rowA).getByRole("checkbox", { name: /^Seat 1, / }));
    fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    typeName();
    const more = screen.getByRole("button", { name: "Increase quantity for Standing" });
    fireEvent.click(more);
    fireEvent.click(more);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    });
  }

  it.each([
    ["tickets_held", 'Only 1 of "Standing" left right now.', { remaining: 1 }, "Only 1 left."],
    ["ticket_locked", '"Standing" opens after "Early" sells out.', { opensAfter: { ticketTypeId: "early", name: "Early" } }, "Opens after Early"],
  ])("%s: the event is read again past the shared copy, in place; the message and the seat stay", async (code, message, now, words) => {
    getPublicEventBySlug.mockResolvedValueOnce(standing({ remaining: 5 })).mockResolvedValueOnce(standing(now));
    createSeatedCheckout.mockRejectedValue(new ApiError(409, message, undefined, { code }));
    await askForSeatAndTwo();
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(2);
    expect(getPublicEventBySlug).toHaveBeenLastCalledWith(event.slug, { fresh: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getAllByText(words, { exact: false }).length).toBeGreaterThan(0);
    // The map isn't loaded again, and the seat chosen is still chosen.
    expect(getSeatMap).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole("group", { name: "North, Row A" })).getByRole("checkbox", { name: /^Seat 1, / })).toBeChecked();

    // Not stuck: the locked one has left the order; the other goes down to what's left.
    if (code === "tickets_held") fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for Standing" }));
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    });
    expect(createSeatedCheckout).toHaveBeenCalledTimes(2);
    expect(createSeatedCheckout.mock.calls[1][1].lineItems).toEqual(code === "tickets_held" ? [{ ticketTypeId: "standing", quantity: 1 }] : []);
  });

  it("a map replaced meanwhile is left to the availability poll, which reloads both together", async () => {
    getPublicEventBySlug.mockResolvedValueOnce(standing({ remaining: 5 })).mockResolvedValueOnce(standing({ remaining: 1 }, 2));
    createSeatedCheckout.mockRejectedValue(new ApiError(409, "Only 1 left.", undefined, { code: "tickets_held" }));
    await askForSeatAndTwo();
    expect(getPublicEventBySlug).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Only 5 left.", { exact: false })).toBeInTheDocument();
  });
});

describe("live seat page: a tracking link's ?ref= (the app and quick buy open this page directly)", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  async function checkOutOneSeat() {
    getPublicEventBySlug.mockResolvedValue(asPublic("Off-Kilter", 1));
    createSeatedCheckout.mockRejectedValue(new ApiError(500, "Something went wrong."));
    render(<LiveSeatPage slug={event.slug} />);
    const rowA = await screen.findByRole("group", { name: "North, Row A" });
    fireEvent.click(within(rowA).getByRole("checkbox", { name: /^Seat 1, / }));
    fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    typeName();
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Checkout" })[0]);
    });
    await waitFor(() => expect(createSeatedCheckout).toHaveBeenCalledTimes(1));
    return createSeatedCheckout.mock.calls[0]?.[1] as { trackingCode?: string };
  }

  it("keeps a well-formed code for this event and sends it with the seated checkout", async () => {
    window.history.replaceState(null, "", `/events/${event.slug}/seats?ref=AB3DEF7H`);
    const body = await checkOutOneSeat();
    expect(getTrackingRef(event.id)).toBe("ab3def7h");
    expect(body.trackingCode).toBe("ab3def7h");
  });

  it("ignores a malformed code", async () => {
    window.history.replaceState(null, "", `/events/${event.slug}/seats?ref=abc0efgh`);
    const body = await checkOutOneSeat();
    expect(getTrackingRef(event.id)).toBeUndefined();
    expect(body.trackingCode).toBeUndefined();
  });
});
