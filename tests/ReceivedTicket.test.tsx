// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ReceivedTicket from "@/components/tickets/ReceivedTicket";
import { sampleEvents } from "@/lib/sample-events";
import { ApiError } from "@/lib/api/client";
import type { ReceivedTicket as ReceivedTicketRecord } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { FakeAuthProvider, fakeAuthValue } from "./test-utils/fakeAuth";
import { ticketLine } from "./test-utils/ticketLines";

const getReceivedTicket = vi.fn();
vi.mock("@/lib/api/ticket-transfers", () => ({ getReceivedTicket: (...args: unknown[]) => getReceivedTicket(...args) }));
const { publicEvent } = vi.hoisted(() => ({ publicEvent: vi.fn() }));
vi.mock("@/lib/api/public-events", () => ({ getPublicEventBySlug: (...args: unknown[]) => publicEvent(...args) }));
const { api } = vi.hoisted(() => ({ api: { configured: true } }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return api.configured;
  },
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

const ID = "0b5c2f8e-7d6a-4c1b-9e3f-2a1d4c5b6e7f";
const RECEIVED: ReceivedTicketRecord = {
  transferId: ID,
  reference: "#0B5C2F8E",
  fromName: "Alex Chen",
  holderName: "Sam Lee",
  acceptedAt: "2027-11-01T00:00:00.000Z",
  status: "valid",
  eventTitle: "Here & Now",
  eventListed: true,
  eventSlug: "here-and-now",
  eventStartsAt: "2027-11-13T06:00:00.000Z",
  eventEndsAt: "2027-11-13T10:00:00.000Z",
  eventTimeZone: "Australia/Melbourne",
  eventState: "VIC",
  venueName: "Interconnect Studio",
  suburb: "Coburg North",
  ticket: { ticketCode: "K9QD-4XRT", ticketTypeName: "Second release", checkedInAt: null },
};

function renderPage(auth: Partial<AuthContextValue> = { status: "signed-in", email: "sam@email.com", userId: "u-sam" }, id = ID) {
  return render(
    <FakeAuthProvider value={fakeAuthValue(auth)}>
      <ReceivedTicket transferId={id} />
    </FakeAuthProvider>,
  );
}

beforeEach(() => {
  api.configured = true;
  publicEvent.mockReset().mockRejectedValue(new Error("not loaded in this test"));
});

afterEach(() => {
  cleanup();
  getReceivedTicket.mockReset();
});

describe("ReceivedTicket", () => {
  it("the member's own ticket: From Alex Chen, the event as the h1, the live QR with the holder, and the transfer's reference", async () => {
    getReceivedTicket.mockResolvedValue(RECEIVED);
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Here & Now" })).toBeInTheDocument();
    expect(getReceivedTicket).toHaveBeenCalledWith(ID, expect.any(Function));
    expect(screen.getByText(/^From Alex Chen · Accepted \d{1,2} [A-Z][a-z]{2}$/)).toHaveClass("font-mono", "text-signal-text");
    expect(screen.getByText("Sat 13 Nov · 5:00 – 9:00 pm AEDT")).toBeInTheDocument();
    const ticket = screen.getByRole("region", { name: "Your ticket" });
    expect(within(ticket).getByRole("img", { name: /K9QD-4XRT/ })).toBeInTheDocument();
    expect(within(ticket).getByText("K9QD-4XRT")).toBeInTheDocument();
    // The holder; the order's size is the buyer's business: no "n of N" on the ticket.
    expect(within(ticket).getByText(ticketLine(`Sam Lee · ${RECEIVED.ticket!.ticketTypeName}`))).toBeInTheDocument();
    // Ticket details: the transfer's reference, never the order's, its amounts or receipt (the buyer's).
    const details = screen.getByRole("region", { name: "Ticket details" });
    expect(within(details).getByText("#0B5C2F8E")).toHaveClass("font-mono");
    expect(within(details).queryByText(/^(Total paid|Order)$/i)).toBeNull();
    // The ticket's type alone (no "· 1 of 1": minimalism audit, received #3).
    expect(within(details).getByText("Second release")).toBeInTheDocument();
    expect(within(details).queryByText(/1 of 1/)).toBeNull();
    // Who refunds it is said once, in the help line (received #2), until the event's own policy replaces that line.
    expect(within(details).queryByText(/paid for this ticket/)).toBeNull();
    expect(screen.getByText(/Refunds go through Alex, who bought it\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View event page/ })).toHaveAttribute("href", "/events/here-and-now");
    expect(screen.getByRole("button", { name: /Show ticket/ })).toBeInTheDocument();
    // Back to the list it's on.
    expect(screen.getByRole("link", { name: "My tickets" })).toHaveAttribute("href", "/tickets");
  });

  it("with the event's refund policy in the help line, Ticket details says the order stays with the buyer", async () => {
    publicEvent.mockResolvedValue({ ...sampleEvents[0], slug: RECEIVED.eventSlug, refundPolicy: "no_change_of_mind" });
    getReceivedTicket.mockResolvedValue(RECEIVED);
    renderPage();
    const details = await screen.findByRole("region", { name: "Ticket details" });
    expect(await within(details).findByText("Alex paid for this ticket, so the order and receipt stay with Alex.")).toBeInTheDocument();
    expect(screen.queryByText(/Refunds go through Alex/)).toBeNull();
  });

  it("the event's line on the ticket and its last entry, while the event is listed", async () => {
    const note = "Be here. Be now. Phones stay in the pouch.";
    getReceivedTicket.mockResolvedValue({ ...RECEIVED, ticketNote: note, eventLastEntryAt: "2027-11-13T09:00:00.000Z" });
    renderPage();
    const ticket = await screen.findByRole("region", { name: "Your ticket" });
    expect(within(ticket).getByText(note)).toHaveAttribute("data-ticket-note");
    expect(within(ticket).getByText(ticketLine("Sat 13 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
    expect(within(ticket).getByText(ticketLine("Sam Lee · Second release"))).toBeInTheDocument();
  });

  it("no line or last entry once the event isn't listed (even if a stale record carried them)", async () => {
    getReceivedTicket.mockResolvedValue({
      ...RECEIVED,
      eventListed: false,
      eventSlug: undefined,
      ticketNote: "Be here. Be now.",
      eventLastEntryAt: "2027-11-13T09:00:00.000Z",
    });
    renderPage();
    const ticket = await screen.findByRole("region", { name: "Your ticket" });
    expect(ticket.querySelector("[data-ticket-note]")).toBeNull();
    expect(ticket).not.toHaveTextContent("Last entry");
  });

  it("no longer valid: says so, with no code anywhere", async () => {
    getReceivedTicket.mockResolvedValue({ ...RECEIVED, status: "void", ticket: undefined });
    const { container } = renderPage();
    expect(await screen.findByText("This ticket is no longer valid. The order it came from was refunded.")).toBeInTheDocument();
    expect(container.innerHTML).not.toMatch(/K9QD-4XRT/);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button", { name: /Show ticket/ })).toBeNull();
  });

  it("checked in: the stamp says so, with the time on the door's clock", async () => {
    getReceivedTicket.mockResolvedValue({ ...RECEIVED, ticket: { ...RECEIVED.ticket!, checkedInAt: "2027-11-13T07:42:00.000Z" } });
    renderPage();
    const stamp = await screen.findByText("Checked in", { exact: false });
    expect(stamp.closest("[data-ticket-stamp]")).toHaveTextContent("6:42 pm · Enjoy the night");
  });

  it("an event no longer listed: the ticket says so, with no date, venue, calendar or event link", async () => {
    getReceivedTicket.mockResolvedValue({
      ...RECEIVED,
      eventListed: false,
      eventSlug: undefined,
      eventStartsAt: undefined,
      eventEndsAt: undefined,
      venueName: undefined,
      suburb: undefined,
    });
    renderPage();
    expect(await screen.findByText(/This event is no longer listed/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View event page/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Add to calendar" })).toBeNull();
    expect(screen.getByRole("img", { name: /K9QD-4XRT/ })).toBeInTheDocument();
  });

  it("signed out: sign in first, coming back here (the id isn't a credential), and nothing is read", () => {
    renderPage({ status: "signed-out", email: undefined, userId: undefined });
    expect(screen.getByRole("heading", { level: 1, name: "Sign in to see your ticket" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", `/login?next=%2Ftickets%2Freceived%2F${ID}`);
    expect(getReceivedTicket).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "My tickets" })).toBeNull();
  });

  it("another account's ticket (404) or a malformed id: Ticket not found", async () => {
    getReceivedTicket.mockRejectedValue(new ApiError(404, "Ticket not found."));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Ticket not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My tickets" })).toHaveAttribute("href", "/tickets");
    cleanup();
    getReceivedTicket.mockClear();
    renderPage(undefined, "not-a-uuid");
    expect(screen.getByRole("heading", { level: 1, name: "Ticket not found" })).toBeInTheDocument();
    expect(getReceivedTicket).not.toHaveBeenCalled();
  });

  it("an error says so, with Try again", async () => {
    getReceivedTicket.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValueOnce(RECEIVED);
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Here & Now" })).toBeInTheDocument();
  });

  it("the demo: a notice", () => {
    api.configured = false;
    renderPage();
    expect(screen.getByRole("note")).toHaveTextContent("Tickets sent to you can’t be shown in this demo.");
    expect(screen.getByRole("link", { name: "My tickets" })).toHaveAttribute("href", "/tickets");
    expect(getReceivedTicket).not.toHaveBeenCalled();
  });
});
