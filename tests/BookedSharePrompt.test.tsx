// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import CheckoutConfirmation from "@/components/CheckoutConfirmation";
import { SETTLE_MS, YOURE_IN_MS } from "@/components/share/BookedSharePrompt";
import type { PublicEvent } from "@/lib/api/public-events";
import type { CustomerOrder } from "@/lib/api/types";
import { rememberSharePrompt } from "@/lib/share-prompt";

/** "You’re in.", then "Share that you’re going.", straight after buying (components/share/BookedSharePrompt.tsx), on the order's page. */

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
const fetchCard = vi.fn<(url: string, init?: RequestInit) => Promise<unknown>>();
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
const youreIn = () => screen.findByRole("dialog", { name: "You’re in." }, SLOW);
const SHARE = { name: "Share that you’re going." };
/** The share moment: past "You’re in." with Enter. */
const prompt = async () => {
  fireEvent.keyDown(await youreIn(), { key: "Enter" });
  return screen.getByRole("dialog", SHARE);
};
/** A tap or a mouse click, as browsers send them: the keyboard's have no `detail`. */
const TAP = { detail: 1 };
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS + 20)));
const ticketShown = () => screen.findByRole("img", { name: `QR code for ticket ${CODE}` }, SLOW);

describe("You’re in.", () => {
  const date = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Melbourne" }).format(start).replace(",", "");

  it("names the event, its date and where the ticket went, with focus on it, and nothing to share yet", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await youreIn();
    expect(within(dialog).getByRole("heading", { name: "You’re in." })).toHaveFocus();
    expect(dialog).toHaveAccessibleDescription(`Neon Static, ${date} Ticket sent to a***@example.com.`);
    expect(within(dialog).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Continue"]);
    // The card is on its way already, for the share that's next.
    await waitFor(() => expect(fetchCard).toHaveBeenCalledTimes(1));
  });

  it("moves on by itself, to the share's heading, and only once", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await youreIn();
    const from = Date.now();
    await screen.findByRole("dialog", SHARE, { timeout: YOURE_IN_MS + 2_000 });
    expect(Date.now() - from).toBeGreaterThan(YOURE_IN_MS - 700);
    // The same dialog all along: focus never left it.
    expect(screen.getByRole("dialog", SHARE)).toBe(dialog);
    // A timer brought it, so on a slow machine the words can be there a moment before the effect that moves focus has run.
    await waitFor(() => expect(within(dialog).getByRole("heading", SHARE)).toHaveFocus());
  });

  it.each([
    ["a tap anywhere", (dialog: HTMLElement) => fireEvent.click(dialog)],
    ["Continue", (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }))],
    ["Enter", (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: "Enter" })],
    ["Escape", (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: "Escape" })],
    // A phone's Back closes a dialog without asking: it opens again on the share.
    ["the browser closing it", (dialog: HTMLElement) => act(() => (dialog as HTMLDialogElement).close())],
  ])("%s moves on at once, still open and focused", async (_, press) => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    press(await youreIn());
    const dialog = screen.getByRole("dialog", SHARE);
    expect(dialog).toHaveAttribute("open");
    expect(within(dialog).getByRole("heading", SHARE)).toHaveFocus();
    expect(within(dialog).getByText("Ticket sent to a***@example.com.")).toBeInTheDocument();
  });

  it("the second tap of a double tap presses nothing on the share", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const first = await youreIn();
    await waitFor(() => expect(fetchCard).toHaveBeenCalledTimes(1));
    fireEvent.click(first, TAP);
    const dialog = screen.getByRole("dialog", SHARE);
    fireEvent.click(within(dialog).getByRole("button", { name: "Share to story" }), TAP);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }), TAP);
    await act(async () => {});
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", SHARE)).toHaveAttribute("open");
    // Once it has settled, the same button works.
    await settle();
    fireEvent.click(within(dialog).getByRole("button", { name: "Share to story" }), TAP);
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("nor does a double click download the image", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.startsWith("(min-"), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    fireEvent.click(await youreIn(), TAP);
    // False: the link's own download was prevented.
    expect(fireEvent.click(screen.getByRole("link", { name: "Download image" }), TAP)).toBe(false);
  });

  it("the keyboard doesn't wait", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    fireEvent.click(within(await prompt()).getByRole("button", { name: "View your ticket" }), { detail: 0 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a press that began on “You’re in.” and ends well into the share presses nothing; the next one does", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    fireEvent.pointerDown(within(await youreIn()).getByRole("button", { name: "Continue" }));
    const dialog = await screen.findByRole("dialog", SHARE, { timeout: YOURE_IN_MS + 2_000 });
    await settle();
    const button = within(dialog).getByRole("button", { name: "Share to story" });
    fireEvent.click(button, TAP);
    expect(share).not.toHaveBeenCalled();
    fireEvent.pointerDown(button);
    fireEvent.click(button, TAP);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  });

  it("Escape on the share leaves the ticket", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    // What the browser does with Escape.
    act(() => (dialog as HTMLDialogElement).close());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveFocus();
  });
});

describe("the story preview", () => {
  it("is decoration, with the buyer's initials, and what's shared is the card alone", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    await waitFor(() => expect(dialog.querySelector("[data-story-frame]")).not.toBeNull());
    const shown = dialog.querySelector<HTMLElement>("[data-story-frame]") as HTMLElement;
    expect(shown).toHaveAttribute("aria-hidden", "true");
    for (const text of ["AD", "Your story", "now", "Send message"]) expect(within(shown).getByText(text)).toBeInTheDocument();
    expect(shown.innerHTML).not.toMatch(/instagram/i);
    await waitFor(() => expect(fetchCard.mock.calls).toEqual([[card("photo")]]));
  });

  it("holds the card's place until the event's photo is known", async () => {
    rememberSharePrompt({ orderId: ORD });
    getPublicEventBySlug.mockReturnValue(new Promise(() => {}));
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(dialog.querySelector("[data-story-frame]")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Share to story" })).toBeEnabled();
  });
});

describe("the prompt after buying", () => {
  it("says they're booked, then leaves the ticket focused, and doesn't come back on the next visit", async () => {
    rememberSharePrompt({ orderId: ORD });
    const { unmount } = render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(dialog).toHaveAccessibleDescription("Ticket sent to a***@example.com.");
    expect(within(dialog).getByRole("heading", SHARE)).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "View your ticket" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveFocus();

    unmount();
    render(<CheckoutConfirmation />);
    await ticketShown();
    expect(screen.queryByRole("dialog")).toBeNull();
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
    // The card was downloaded once; the only other request is the share's count (docs/architecture.md, "Share counts").
    expect(fetchCard.mock.calls.map(([url]) => url)).toEqual([card("photo"), `/api/events/${EVENT.eventId}/shares`]);
    expect(fetchCard.mock.calls[1][1]).toMatchObject({ method: "POST", body: JSON.stringify({ method: "instagram_story" }), credentials: "omit" });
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

describe("what to pick in the share menu", () => {
  const HINT = "Choose Instagram, then Story.";

  it("is said under Share to story, as its description, where the tap opens the share menu with the card", async () => {
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(within(dialog).getByText(HINT)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Share to story" })).toHaveAccessibleDescription(HINT);
  });

  it.each([
    ["can't share at all", undefined],
    ["can share, but not files", (data: ShareData) => !data.files],
  ])("isn't on a phone that %s: the tap saves the image", async (_, canShare) => {
    Object.defineProperty(navigator, "canShare", { value: canShare, configurable: true });
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(within(dialog).queryByText(HINT)).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Share to story" })).not.toHaveAccessibleDescription();
  });

  it("isn't on a computer, even one that can share files: Download image", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.startsWith("(min-"), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    expect(within(dialog).getByRole("link", { name: "Download image" })).toBeInTheDocument();
    expect(within(dialog).queryByText(HINT)).toBeNull();
  });

  it("goes once the browser refuses a card it had in hand: the image was saved instead", async () => {
    const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    share.mockRejectedValue(new DOMException("not allowed", "NotAllowedError"));
    rememberSharePrompt({ orderId: ORD });
    render(<CheckoutConfirmation />);
    const dialog = await prompt();
    await waitFor(() => expect(fetchCard).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.click(within(dialog).getByRole("button", { name: "Share to story" }));
    await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Image saved. Post it from Instagram."));
    expect(saved).toHaveBeenCalledTimes(1);
    expect(within(dialog).queryByText(HINT)).toBeNull();
  });
});

describe("no prompt", () => {
  const none = async (seen: () => Promise<unknown>) => {
    render(<CheckoutConfirmation />);
    await seen();
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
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
