// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import CheckoutConfirmation from "@/components/CheckoutConfirmation";
import type { PublicEvent } from "@/lib/api/public-events";
import type { CustomerOrder } from "@/lib/api/types";
import { rememberSharePrompt } from "@/lib/share-prompt";

/** "You’re going." straight after buying (components/share/BookedSharePrompt.tsx), on the order's page. */

// A new order for each test: one is only ever asked about once.
let orders = 0;
let ORD = "";
const params: Record<string, string> = {};
const router = { push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(params), useRouter: () => router }));
vi.mock("@/lib/api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api/client")>()), isApiConfigured: true }));
const getOrderBySession = vi.fn();
const getOrderPayment = vi.fn();
vi.mock("@/lib/api/orders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/orders")>()),
  getOrderBySession: (...args: unknown[]) => getOrderBySession(...args),
  getOrderPayment: (...args: unknown[]) => getOrderPayment(...args),
}));
const getPublicEventBySlug = vi.fn();
vi.mock("@/lib/api/public-events", () => ({ getPublicEventBySlug: (...args: unknown[]) => getPublicEventBySlug(...args) }));

const HOUR = 3_600_000;
const start = Math.ceil(Date.now() / HOUR) * HOUR + 7 * 24 * HOUR;
const CODE = "7KQM-2HXD";
const ORDER: CustomerOrder = {
  status: "paid",
  reference: "#7C1F2E0A",
  eventTitle: "Neon Static",
  eventSlug: "neon-static",
  eventListed: true,
  eventStartsAt: new Date(start).toISOString(),
  eventEndsAt: new Date(start + 4 * HOUR).toISOString(),
  venueName: "The Tote",
  suburb: "Collingwood",
  maskedEmail: "a***@example.com",
  buyerName: "Alex Doe",
  subtotalCents: 0,
  buyerFeeCents: 0,
  totalCents: 0,
  tickets: [{ ticketCode: CODE, ticketTypeName: "General admission", checkedInAt: null }],
};
const EVENT: PublicEvent = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  description: "Live electronics.",
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "67 Johnston Street",
  suburb: "Collingwood",
  startsAt: new Date(start).toISOString(),
  endsAt: new Date(start + 4 * HOUR).toISOString(),
  organiserName: "Neon",
  imageUrl: "/events/street-market.jpg",
  ticketTypes: [],
  ticketingMode: "sheltuh",
  externalFree: false,
  externalProvider: null,
};
const card = (template: string) => `/events/neon-static/story-card?format=story&template=${template}`;

const share = vi.fn<(data: ShareData) => Promise<void>>();
const writeText = vi.fn<(text: string) => Promise<void>>();
const fetchCard = vi.fn<(url: string) => Promise<unknown>>();
const jpeg = () => ({ ok: true, status: 200, blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }) });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

/** A 390 touch phone that can share files. */
beforeEach(() => {
  orders += 1;
  ORD = `ord_${String(orders).padStart(32, "0")}`;
  params.session_id = ORD;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("fetch", fetchCard);
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  share.mockResolvedValue(undefined);
  writeText.mockResolvedValue(undefined);
  fetchCard.mockImplementation(async () => jpeg());
  getOrderBySession.mockResolvedValue(ORDER);
  getPublicEventBySlug.mockResolvedValue(EVENT);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const fn of [share, writeText, fetchCard, getOrderBySession, getOrderPayment, getPublicEventBySlug]) fn.mockReset();
  for (const key of Object.keys(params)) delete params[key];
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "canShare");
  Reflect.deleteProperty(navigator, "clipboard");
  sessionStorage.clear();
});

// The whole ticket page renders behind it: slow on a busy machine.
const SLOW = { timeout: 5_000 };
const prompt = () => screen.findByRole("dialog", { name: "You’re going." }, SLOW);
const ticketShown = () => screen.findByRole("img", { name: `QR code for ticket ${CODE}` }, SLOW);

describe("the prompt after buying", () => {
  it("says they're booked, then leaves the ticket focused, and doesn't come back on the next visit", async () => {
    rememberSharePrompt({ orderId: ORD });
    const { unmount } = render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(dialog).toHaveAccessibleDescription("Your ticket to Neon Static is booked. Post the card to your story. Ticket sent to a***@example.com.");
    expect(within(dialog).getByRole("heading", { name: "You’re going." })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "View your ticket" }));
    expect(screen.queryByRole("dialog", { name: "You’re going." })).toBeNull();
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveFocus();

    unmount();
    render(<CheckoutConfirmation />);
    await ticketShown();
    expect(screen.queryByRole("dialog", { name: "You’re going." })).toBeNull();
  });

  it("downloads the card with the event's photo ahead of the tap, so the share sheet opens within it", async () => {
    rememberSharePrompt({ orderId: ORD });
    let finishEvent: (event: PublicEvent) => void = () => {};
    getPublicEventBySlug.mockReturnValue(new Promise((resolve) => (finishEvent = resolve)));
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    // Until the event is in, which card isn't known: nothing is downloaded yet.
    expect(fetchCard).not.toHaveBeenCalled();
    await act(async () => finishEvent(EVENT));
    await waitFor(() => expect(fetchCard.mock.calls).toEqual([[card("photo")]]));
    await act(async () => {});

    fireEvent.click(within(dialog).getByRole("button", { name: "Share to story" }));
    // In the same turn as the click: iOS Safari refuses a share sheet asked for later.
    expect(share).toHaveBeenCalledTimes(1);
    const data = share.mock.calls[0][0];
    expect(Object.keys(data)).toEqual(["files"]);
    expect(data.files?.map((file) => [file.name, file.type])).toEqual([["sheltuh-neon-static-story.jpg", "image/jpeg"]]);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/neon-static`);
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Event link copied for the Link sticker"));
    expect(fetchCard).toHaveBeenCalledTimes(1);
  });

  it("shows where the ticket went, but none of its code, reference or name", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(within(dialog).getByText("Ticket sent to a***@example.com.")).toBeInTheDocument();
    for (const secret of [CODE, ORD, "7C1F2E0A", "Alex Doe"]) expect(dialog.outerHTML).not.toContain(secret);
  });

  it("this browser bought it: the whole address, so a typo shows", async () => {
    rememberSharePrompt({ orderId: ORD });
    getOrderBySession.mockResolvedValue({ ...ORDER, maskedEmail: undefined, email: "alex@gmial.com" });
    render(<CheckoutConfirmation />);
    expect(within(await prompt()).getByText("Ticket sent to alex@gmial.com.")).toBeInTheDocument();
  });

  it("the link couldn't be copied while sharing: says how to get it", async () => {
    rememberSharePrompt({ orderId: ORD });
    writeText.mockRejectedValue(new DOMException("not focused", "NotAllowedError"));
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    await waitFor(() => expect(fetchCard).toHaveBeenCalledWith(card("photo")));
    await act(async () => {});
    fireEvent.click(within(dialog).getByRole("button", { name: "Share to story" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("status")).toHaveTextContent("Couldn’t copy the event link. Tap Copy event link to try again."),
    );
  });

  it("the event's details can't be had: the card without a photo is shared", async () => {
    rememberSharePrompt({ orderId: ORD });
    getPublicEventBySlug.mockRejectedValue(new Error("offline"));
    render(<CheckoutConfirmation />);
    await prompt();
    await waitFor(() => expect(fetchCard).toHaveBeenCalledWith(card("statement")));
  });

  it("the tap outlived by a slow download: says to tap again, and the next tap shares it", async () => {
    rememberSharePrompt({ orderId: ORD });
    let finishCard: (response: unknown) => void = () => {};
    fetchCard.mockReturnValueOnce(new Promise((resolve) => (finishCard = resolve)));
    share.mockRejectedValueOnce(new DOMException("no activation", "NotAllowedError"));
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    await waitFor(() => expect(fetchCard).toHaveBeenCalledTimes(1));
    const button = within(dialog).getByRole("button", { name: "Share to story" });
    fireEvent.click(button);
    // A second tap meanwhile doesn't start another, and the wait is said.
    fireEvent.click(button);
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Getting your image ready…"));
    await act(async () => finishCard(jpeg()));
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Your image is ready. Tap again to share it."));
    expect(share).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(share).toHaveBeenCalledTimes(2);
    expect(fetchCard).toHaveBeenCalledTimes(1);
  });

  it("a card that couldn't be made: the tap asks again and says so", async () => {
    rememberSharePrompt({ orderId: ORD });
    fetchCard.mockResolvedValue({ ok: false, status: 503 });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    await waitFor(() => expect(fetchCard).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.click(within(dialog).getByRole("button", { name: "Share to story" }));
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Couldn’t make the image. Try again."));
    expect(fetchCard).toHaveBeenCalledTimes(2);
    expect(share).not.toHaveBeenCalled();
  });
});

describe("no prompt", () => {
  const none = async (seen: () => Promise<unknown>) => {
    render(<CheckoutConfirmation />);
    await seen();
    await act(async () => {});
    expect(screen.queryByRole("dialog", { name: "You’re going." })).toBeNull();
    expect(fetchCard).not.toHaveBeenCalled();
  };

  it("for a ticket opened from its email (this tab didn't buy it)", () => none(ticketShown));

  it("while the order is pending", () => {
    rememberSharePrompt({ orderId: ORD });
    getOrderBySession.mockResolvedValue({ status: "pending" });
    return none(() => screen.findByRole("progressbar"));
  });

  it("for a refunded order, or one that sold out first", async () => {
    rememberSharePrompt({ orderId: ORD });
    getOrderBySession.mockResolvedValue({ ...ORDER, status: "refunded", refundReason: "refunded", tickets: [] });
    await none(() => screen.findByRole("heading", { name: "This order has been refunded" }));
    cleanup();
    getOrderBySession.mockResolvedValue({ ...ORDER, status: "oversold_refund_required", refundReason: "oversold", tickets: [] });
    await none(() => screen.findByRole("heading", { name: "We couldn’t reserve your tickets" }));
  });

  it("for an event no longer listed", () => {
    rememberSharePrompt({ orderId: ORD });
    getOrderBySession.mockResolvedValue({ ...ORDER, eventListed: false, eventStartsAt: undefined, eventEndsAt: undefined });
    return none(ticketShown);
  });

  it("for an event that has ended", () => {
    rememberSharePrompt({ orderId: ORD });
    getOrderBySession.mockResolvedValue({ ...ORDER, eventStartsAt: "2026-01-10T09:00:00.000Z", eventEndsAt: "2026-01-10T12:00:00.000Z" });
    return none(ticketShown);
  });

  it("on the way back to send a ticket (?send=)", () => {
    rememberSharePrompt({ orderId: ORD });
    params.send = "1";
    return none(ticketShown);
  });
});
