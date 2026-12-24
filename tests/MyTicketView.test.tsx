// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import DemoTicket from "@/components/tickets/DemoTicket";
import MyTicketView from "@/components/tickets/MyTicketView";
import type { CustomerOrder } from "@/lib/api/types";
import { formatDateShortYear } from "@/lib/format";
import { REFUND_ACL_STATEMENT } from "@/lib/refund-policy";
import { sampleTicketOrder } from "@/lib/sample-order";
import type { SheltuhEvent } from "@/lib/types";
import { ticketLine } from "./test-utils/ticketLines";

// jsdom has no modal dialogs: give <dialog> what a browser would.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

const release = vi.fn(async () => {});
const requestScreenWakeLock = vi.fn(async () => ({ release }));
vi.mock("@/lib/check-in/wake-lock", () => ({ requestScreenWakeLock: () => requestScreenWakeLock() }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  release.mockClear();
  requestScreenWakeLock.mockClear();
});

/** Latte's sample order: Here & Now, Sat 14 Nov 2026, 5–9 pm AEDT. */
const ORDER: CustomerOrder = {
  status: "paid",
  reference: "#A90133C9",
  eventTitle: "Here & Now",
  eventSlug: "here-now",
  eventListed: true,
  eventStartsAt: "2026-11-14T06:00:00.000Z",
  eventEndsAt: "2026-11-14T10:00:00.000Z",
  venueName: "Interconnect Studio",
  suburb: "Coburg North",
  eventState: "VIC",
  refundPolicy: "no_change_of_mind",
  subtotalCents: 2300,
  buyerFeeCents: 188,
  totalCents: 2488,
  wallet: { apple: true, google: true },
  tickets: [{ ticketCode: "BPT7-7P6W", ticketTypeName: "Second release", checkedInAt: null }],
};
const TWO: CustomerOrder = { ...ORDER, tickets: [...ORDER.tickets, { ticketCode: "K4M2-9QXA", ticketTypeName: "Second release", checkedInAt: null }] };

const sample = sampleTicketOrder();
if (!sample) throw new Error("the samples have no ticketed event");
/** The event as its public page has it: a street address and an image. */
const EVENT: SheltuhEvent = {
  ...sample.event,
  slug: "here-now",
  title: "Here & Now",
  venueName: "Interconnect Studio",
  venueAddress: "16 Catherine St",
  suburb: "Coburg North",
  state: "VIC",
  venuePlaceId: undefined,
  venuePinned: undefined,
};

/** Before Here & Now (14 Nov 2026), for what's only there while the event is still to come. Only the clock is faked. */
function beforeTheNight() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-01T00:00:00.000Z"));
}

/** The page's h1: the event's name. */
const h1 = () => screen.getByRole("heading", { level: 1 });

/** The page's own pager (not the full-screen one): Previous / Next beside "Ticket 1 of 2". */
const pageTickets = () => screen.getByRole("region", { name: "Your tickets" });
const pagePager = (name: "Previous ticket" | "Next ticket") => within(pageTickets()).getByRole("button", { name });

describe("MyTicketView (Latte's 1201 My ticket frames)", () => {
  it("the order line in orange Mono, then the event's name as the h1 with its date and venue (805:9140)", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.getByText("Order #A90133C9 Confirmed")).toHaveClass("font-mono", "text-signal-text");
    expect(h1()).toHaveTextContent("Here & Now");
    expect(h1()).toHaveClass("heading-ticket");
    expect(screen.getByText("Sat 14 Nov · 5:00 – 9:00 pm AEDT")).toHaveClass("font-mono", "text-muted");
    expect(screen.getByText("Interconnect Studio · Coburg North")).toHaveClass("font-mono", "text-muted");
    // The ticket writes the venue out with commas, and still names the event.
    const ticket = screen.getByRole("article");
    expect(within(ticket).getByText(/^Interconnect Studio, Coburg North/)).toBeInTheDocument();
    expect(within(ticket).getByText("Here & Now")).toBeInTheDocument();
  });

  it("the h1 is the page's first heading: the tickets before it are a named region, their titles not headings", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" event={EVENT} />);
    const headings = screen.getAllByRole("heading");
    expect(headings[0]).toBe(h1());
    expect(headings.slice(1).map((h) => h.tagName)).toEqual(headings.slice(1).map(() => "H2"));
    const tickets = pageTickets();
    expect(within(tickets).queryAllByRole("heading")).toHaveLength(0);
    expect(within(tickets).getAllByText("Here & Now", { selector: 'h2[role="none"]' })).toHaveLength(2);
  });

  it("the ticket first, then the details, at every width; side by side from 768 (296, then 360 from 1024)", () => {
    const { container } = render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    expect(container.firstElementChild).toHaveClass("@container");
    const layout = container.querySelector("[data-my-ticket-layout]") as HTMLElement;
    const details = layout.querySelector("[data-ticket-details]") as HTMLElement;
    expect(Array.from(layout.children)).toEqual([pageTickets(), details]);
    expect(layout).toHaveClass("flex", "flex-col", "gap-6", "md:flex-row", "lg:gap-12");
    expect(pageTickets()).toHaveClass("md:w-74", "lg:w-90", "md:shrink-0");
    expect(pageTickets().className).not.toMatch(/@4xl:/);
    expect(screen.getByRole("article")).toHaveAttribute("data-ticket-size", "page");
    // The cards, in the frame's order.
    expect(within(details).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Add to calendar", "Getting there", "Ticket details"]);
  });

  it("a ticket on offer takes Latte's 412 column (769:12592), and a sent one 558 with only Ticket details beside it (769:12704)", () => {
    const offered: CustomerOrder = {
      ...ORDER,
      tickets: [{ ...ORDER.tickets[0], canSend: false, transfer: { status: "pending", toName: "Sam Lee", expiresAt: "2026-11-13T22:41:00.000Z", canCancel: false } }],
    };
    const { rerender } = render(<MyTicketView order={offered} sessionId="ord_1" event={EVENT} />);
    expect(pageTickets()).toHaveClass("lg:w-90", "@4xl:w-103");
    expect(screen.getByRole("article")).toHaveAttribute("data-ticket", "waiting");
    expect(screen.getByRole("article")).toHaveTextContent("Waiting for Sam to accept");
    expect(screen.getByRole("article")).toHaveTextContent("Back to you 14 Nov, 9:41 am");
    expect(screen.getByText("Order #A90133C9 · Waiting for Sam")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Add to calendar" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Getting there" })).toBeInTheDocument();
    const sent: CustomerOrder = {
      ...ORDER,
      tickets: [],
      transferredTickets: [{ ticketNumber: 1, ticketTypeName: "Second release", holderName: "Sam Lee", acceptedAt: "2026-11-12T11:02:00.000Z" }],
    };
    rerender(<MyTicketView order={sent} sessionId="ord_1" event={EVENT} />);
    expect(pageTickets()).toHaveClass("lg:w-90", "@4xl:w-139.5");
    expect(screen.getByRole("article")).toHaveAttribute("data-ticket", "sent");
    expect(screen.getByText("Order #A90133C9 · Sent to Sam")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Add to calendar" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Getting there" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tell people you’re going" })).toBeNull();
    expect(screen.getByText("Accepted 12 Nov, 10:02 pm. You can still view your order and receipt.")).toBeInTheDocument();
    // View receipt: the order's amounts, to the cent.
    expect(screen.queryByRole("button", { name: "Manage order" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View receipt" }));
    const receipt = screen.getByRole("dialog", { name: "Receipt" });
    const rows = Array.from(receipt.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ["Order reference", "#A90133C9"],
      ["1 × Second release", "A$23.00"],
      ["Booking fee", "A$1.88"],
      ["Total paid", "A$24.88"],
    ]);
  });

  it("Add to calendar: Google, Apple and Outlook, each straight to its calendar", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    const card = screen.getByRole("heading", { level: 2, name: "Add to calendar" }).closest("section") as HTMLElement;
    const links = within(card).getAllByRole("link");
    expect(links[0].getAttribute("href")).toMatch(/^https:\/\/calendar\.google\.com\//);
    expect(links[1]).toHaveAttribute("href", "/events/here-now/calendar.ics");
    expect(links[2].getAttribute("href")).toMatch(/outlook/);
  });

  it("Getting there: the two-dot pin until the map can show, the venue in Mono, and Google Maps · Apple Maps", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const card = screen.getByRole("heading", { level: 2, name: "Getting there" }).closest("section") as HTMLElement;
    expect(card.querySelector("[data-map-pin]")).toHaveClass("text-signal", "w-10");
    expect(within(card).getByText("Interconnect Studio")).toHaveClass("font-mono");
    expect(within(card).getByRole("link", { name: /^Google Maps/ })).toHaveAttribute("target", "_blank");
    expect(within(card).getByRole("link", { name: /^Apple Maps/ })).toHaveAttribute("target", "_blank");
    fireEvent.click(within(card).getByRole("button", { name: "Directions to Interconnect Studio" }));
    expect(screen.getByRole("dialog", { name: "Interconnect Studio" })).toHaveTextContent("Copy address");
  });

  it("Ticket details: TICKET, ORDER and TOTAL PAID under a rule; View event page and Manage order", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    const card = screen.getByRole("heading", { level: 2, name: "Ticket details" }).closest("section") as HTMLElement;
    const rows = Array.from(card.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ["Ticket", "Second release · 1 of 1"],
      ["Order", "#A90133C9"],
      ["Total paid", "A$24.88 incl. fees"],
    ]);
    expect(card.querySelectorAll("dt")[2].parentElement).toHaveClass("border-t");
    expect(within(card).getByRole("link", { name: "View event page" })).toHaveAttribute("href", "/events/here-now");
    // Side by side from 768, one under the other on phones.
    expect(within(card).getByRole("link", { name: "View event page" }).parentElement).toHaveClass("flex-col", "md:flex-row");
  });

  it("a free order totals Free; a paid one without a booking fee has no 'incl. fees'", () => {
    const { rerender } = render(<MyTicketView order={{ ...ORDER, subtotalCents: 0, buyerFeeCents: 0, totalCents: 0 }} sessionId="ord_1" />);
    const total = () => (screen.getByText("Total paid").nextElementSibling as HTMLElement).textContent;
    expect(total()).toBe("Free");
    rerender(<MyTicketView order={{ ...ORDER, buyerFeeCents: 0, totalCents: 2300 }} sessionId="ord_1" />);
    expect(total()).toBe("A$23.00");
  });

  it("the receipt: Ordered under the reference, the order's date in Melbourne with its year, paid or free; no row without a date", () => {
    // 11 Nov, 10:41 pm in UTC: already the 12th in Melbourne. A Perth event's receipt says the same.
    const dated: CustomerOrder = { ...ORDER, createdAt: "2026-11-11T22:41:00.000Z" };
    const receipt = (order: CustomerOrder) => {
      render(<MyTicketView order={order} sessionId="ord_1" />);
      fireEvent.click(screen.getByRole("button", { name: "Manage order" }));
      fireEvent.click(screen.getByRole("button", { name: /^View receipt/ }));
      const dialog = screen.getByRole("dialog", { name: "Receipt" });
      const rows = Array.from(dialog.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
      cleanup();
      return rows;
    };
    expect(receipt(dated)).toEqual([
      ["Order reference", "#A90133C9"],
      ["Ordered", "Thu 12 Nov 2026"],
      ["1 × Second release", "A$23.00"],
      ["Booking fee", "A$1.88"],
      ["Total paid", "A$24.88"],
    ]);
    expect(receipt({ ...dated, eventTimeZone: "Australia/Perth", eventState: "WA" })[1]).toEqual(["Ordered", "Thu 12 Nov 2026"]);
    expect(receipt({ ...dated, subtotalCents: 0, buyerFeeCents: 0, totalCents: 0 })).toEqual([
      ["Order reference", "#A90133C9"],
      ["Ordered", "Thu 12 Nov 2026"],
      ["1 × Second release", "Free"],
      ["Total", "Free"],
    ]);
    expect(receipt(ORDER).map(([label]) => label)).not.toContain("Ordered");
  });

  it("the help line: support's address and the refund policy, as the frame words it", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const help = screen.getByText(/^Need a hand\?/);
    expect(help).toHaveTextContent("Need a hand? support@sheltuh.com.au · No refunds for change of mind — you’re still covered by Australian Consumer Law.");
    expect(help.querySelector("a")).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
  });

  it("Before you go: the event's rows in an outlined box, only when it has some", () => {
    const { rerender } = render(
      <MyTicketView order={{ ...ORDER, beforeYouGo: [{ label: "Entry", value: "Doors 5 pm" }, { label: "Age", value: "18+ · Photo ID" }] }} sessionId="ord_1" />,
    );
    const box = screen.getByRole("heading", { level: 2, name: "Before you go" }).closest("section") as HTMLElement;
    expect(box).toHaveClass("border", "border-foreground");
    expect(Array.from(box.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])).toEqual([
      ["Entry", "Doors 5 pm"],
      ["Age", "18+ · Photo ID"],
    ]);
    rerender(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.queryByRole("heading", { name: "Before you go" })).toBeNull();
  });

  it("the order's email line sits under the title", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" emailSlot={<p>Tickets sent to a***@email.com.</p>} />);
    expect(h1().parentElement).toContainElement(screen.getByText("Tickets sent to a***@email.com."));
  });

  it("Tell people you’re going (805:9140): the story's preview, Share to story and More ways, before the event only", async () => {
    beforeTheNight();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    const box = screen.getByRole("heading", { level: 2, name: "Tell people you’re going" }).closest("section") as HTMLElement;
    expect(box).toHaveClass("bg-ticket-paper");
    expect(box).toHaveTextContent("Share a card to your Instagram story — friends can find the event on Sheltüh.");
    expect(box.querySelector("[data-story-preview]")).not.toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Share to story" }));
    const dialog = screen.getByRole("dialog", { name: "Tell people you’re going" });
    expect(within(dialog).getByRole("radio", { name: "Photo" })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Statement" }));
    expect(within(dialog).getByRole("link", { name: "Download image" })).toHaveAttribute("href", "/events/here-now/story-card?format=story&template=statement");
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy event link" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/events/here-now`));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.click(within(box).getByRole("button", { name: "More ways" }));
    const more = screen.getByRole("dialog", { name: "More ways to share" });
    expect(within(more).getByRole("link", { name: /WhatsApp/ }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(within(more).getByRole("link", { name: /Email/ }).getAttribute("href")).toMatch(/^mailto:/);
  });

  it("no share box once the event has ended, for an unlisted event, or for a ticket that isn't the buyer's to show", () => {
    const { rerender } = render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    // The test clock is after 14 Nov 2026.
    expect(screen.queryByRole("heading", { name: "Tell people you’re going" })).toBeNull();
    beforeTheNight();
    rerender(<MyTicketView order={{ ...ORDER, eventListed: false }} sessionId="ord_1" event={EVENT} />);
    expect(screen.queryByRole("heading", { name: "Tell people you’re going" })).toBeNull();
  });

  it("Manage order holds what works today: Send ticket to a friend (when it can be sent), View receipt and Request a refund, with the terms", () => {
    const onSend = vi.fn();
    const { rerender } = render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const manage = screen.getByRole("button", { name: "Manage order" });
    expect(manage).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(manage);
    let sheet = screen.getByRole("dialog", { name: "Manage order" });
    expect(within(sheet).getByText("Order #A90133C9 · 1 ticket")).toBeInTheDocument();
    // Not in the frame's sheet: View receipt, so an order's lines stay one tap away.
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(2);
    expect(within(sheet).getByRole("link", { name: /Request a refund/ })).toHaveAttribute("href", "/refunds");
    fireEvent.click(within(sheet).getByRole("button", { name: /^View receipt/ }));
    expect(screen.getByRole("dialog", { name: "Receipt" })).toHaveTextContent("Booking fee");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Receipt" })).getAllByRole("button", { name: "Close" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Manage order" }));
    sheet = screen.getByRole("dialog", { name: "Manage order" });
    expect(sheet).toHaveTextContent(`No refunds for change of mind. ${REFUND_ACL_STATEMENT}`);
    fireEvent.click(within(sheet).getAllByRole("button", { name: "Close" })[0]);

    const sendable: CustomerOrder = { ...ORDER, tickets: ORDER.tickets.map((t) => ({ ...t, canSend: true })) };
    rerender(<MyTicketView order={sendable} sessionId="ord_1" onSendTicket={onSend} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage order" }));
    sheet = screen.getByRole("dialog", { name: "Manage order" });
    fireEvent.click(within(sheet).getByRole("button", { name: /Send ticket to a friend/ }));
    expect(onSend).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the shown ticket's wallet badges are under it and follow the pager; an order without wallets has none, and no Apple note", () => {
    const { rerender } = render(<MyTicketView order={TWO} sessionId="ord_1" />);
    const labels = () => screen.getAllByRole("link", { name: /Wallet/ }).map((a) => a.getAttribute("aria-label"));
    expect(labels()).toEqual(["Add to Apple Wallet: ticket 1 of 2", "Add to Google Wallet: ticket 1 of 2"]);
    fireEvent.click(pagePager("Next ticket"));
    expect(labels()).toEqual(["Add to Apple Wallet: ticket 2 of 2", "Add to Google Wallet: ticket 2 of 2"]);
    expect(screen.getByText("To add your tickets to Apple Wallet, open this page on your iPhone or Mac.")).toBeInTheDocument();
    rerender(<MyTicketView order={{ ...TWO, wallet: undefined }} sessionId="ord_1" />);
    expect(screen.queryByRole("link", { name: /Wallet/ })).toBeNull();
    expect(screen.queryByText(/Apple Wallet, open this page/)).toBeNull();
  });

  it("an unlisted event: the ticket says so; no event page, wallet badges, refund terms or share", () => {
    render(<MyTicketView order={{ ...ORDER, eventListed: false }} sessionId="ord_1" event={EVENT} />);
    expect(screen.getByRole("article")).toHaveTextContent("This event is no longer listed.");
    expect(screen.queryByRole("link", { name: "View event page" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Wallet/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Add to calendar" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tell people you’re going" })).toBeNull();
    expect(screen.getByText(/^Need a hand\?/)).not.toHaveTextContent("refunds");
    expect(screen.getByRole("heading", { level: 2, name: "Ticket details" })).toBeInTheDocument();
  });
});

describe("several tickets on the page: one at a time, at every width", () => {
  /** The codes of the tickets showing (the others are hidden on screen; they print). */
  const shown = () =>
    within(pageTickets())
      .getAllByRole("listitem")
      .filter((item) => !item.classList.contains("hidden"))
      .map((item) => within(item).getByRole("img").getAttribute("aria-label"));

  it("shows one ticket with Previous / Next round 'Ticket 1 of 2', said politely; Next shows the other; every ticket prints", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" />);
    const pager = pageTickets().querySelector("[data-ticket-pager]") as HTMLElement;
    expect(pager).toHaveClass("print:hidden");
    const label = pager.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(label).toHaveTextContent("Ticket 1 of 2");
    expect(label).toHaveAttribute("aria-atomic", "true");
    expect(shown()).toEqual(["QR code for ticket BPT7-7P6W"]);
    const hidden = within(pageTickets()).getAllByRole("listitem")[1];
    expect(hidden).toHaveClass("hidden", "print:block");
    fireEvent.click(pagePager("Next ticket"));
    expect(label).toHaveTextContent("Ticket 2 of 2");
    expect(shown()).toEqual(["QR code for ticket K4M2-9QXA"]);
    // Each ticket's QR opens it full screen, under its own number.
    expect(within(pageTickets()).getAllByRole("button", { name: /^Show ticket/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Show ticket 1 of 2", "Show ticket 2 of 2"]);
    // The 44px targets of the full-screen pager, on the page's colours.
    expect(pagePager("Next ticket")).toHaveClass("min-h-11", "min-w-11", "text-foreground", "aria-disabled:text-muted");
  });

  it("keyboard focus stays on Previous / Next at either end: aria-disabled, not disabled, and a press there does nothing", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" />);
    const label = pageTickets().querySelector('[aria-live="polite"]') as HTMLElement;
    const previous = pagePager("Previous ticket");
    const next = pagePager("Next ticket");
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveAttribute("aria-disabled", "false");
    next.focus();
    fireEvent.click(next);
    expect(label).toHaveTextContent("Ticket 2 of 2");
    expect(next).not.toBeDisabled();
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next).toHaveFocus();
    fireEvent.click(next);
    expect(label).toHaveTextContent("Ticket 2 of 2");
    expect(next).toHaveFocus();
    previous.focus();
    fireEvent.click(previous);
    expect(label).toHaveTextContent("Ticket 1 of 2");
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(previous).toHaveFocus();
    fireEvent.click(previous);
    expect(label).toHaveTextContent("Ticket 1 of 2");
    expect(previous).toHaveFocus();
  });

  it("Show ticket opens the full-screen ticket on the one shown", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" />);
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    const dialog = screen.getByRole("dialog", { name: "Your ticket" });
    expect(dialog.querySelector('[aria-live="polite"]')).toHaveTextContent("Ticket 2 of 2");
    const inView = within(dialog).getAllByRole("article").find((ticket) => !ticket.parentElement?.hasAttribute("inert")) as HTMLElement;
    expect(within(inView).getByRole("img", { name: "QR code for ticket K4M2-9QXA" })).toBeInTheDocument();
  });

  it("one ticket: no pager", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(pageTickets().querySelector("[data-ticket-pager]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Next ticket" })).toBeNull();
  });
});

describe("the full-screen ticket (phones)", () => {
  it("the ticket's QR is the way in (the frames have no Show ticket button): a button that opens a dialog", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const show = screen.getByRole("button", { name: "Show ticket" });
    expect(show).toHaveAttribute("aria-haspopup", "dialog");
    expect(show).toHaveClass("cursor-zoom-in");
    expect(within(show).getByRole("img", { name: "QR code for ticket BPT7-7P6W" })).toBeInTheDocument();
  });

  it("opens the ticket large for scanning, keeps the screen awake while it's open, and lets it sleep after", async () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show ticket" }));
    const dialog = screen.getByRole("dialog", { name: "Your ticket" });
    expect(dialog).toHaveClass("h-dvh", "w-screen", "bg-ink");
    expect(dialog.querySelector('[aria-live="polite"]')).toHaveTextContent("Ticket 1 of 1");
    const ticket = within(dialog).getByRole("article");
    expect(ticket).toHaveAttribute("data-ticket-size", "screen");
    expect(within(ticket).getByRole("img", { name: "QR code for ticket BPT7-7P6W" }).parentElement).toHaveClass("size-56.25", "min-[375px]:size-62.5");
    // One ticket: no pager.
    expect(within(dialog).queryByRole("button", { name: "Next ticket" })).toBeNull();
    // No sending yet, so no Send.
    expect(within(dialog).queryByRole("button", { name: "Send" })).toBeNull();
    // Its wallet badges are under it.
    expect(within(dialog).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual(["Add to Apple Wallet", "Add to Google Wallet"]);
    await waitFor(() => expect(requestScreenWakeLock).toHaveBeenCalledTimes(1));
    expect(document.documentElement.style.overflow).toBe("hidden");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Close ticket" }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("several tickets: opens on the one asked for; Previous and Next move between them and the bar says which", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" />);
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    const dialog = screen.getByRole("dialog", { name: "Your ticket" });
    const bar = dialog.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(bar).toHaveTextContent("Ticket 2 of 2");
    expect(bar).toHaveAttribute("aria-live", "polite");
    const next = within(dialog).getByRole("button", { name: "Next ticket" });
    const previous = within(dialog).getByRole("button", { name: "Previous ticket" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    // Only the ticket in view is reachable (the others are inert); its wallet links follow it.
    const inert = () => within(dialog).getAllByRole("article").map((ticket) => ticket.parentElement?.hasAttribute("inert"));
    expect(inert()).toEqual([true, false]);
    expect(within(dialog).getAllByRole("link")[0]).toHaveAttribute("aria-label", "Add to Apple Wallet: ticket 2 of 2");
    fireEvent.click(previous);
    expect(bar).toHaveTextContent("Ticket 1 of 2");
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(inert()).toEqual([false, true]);
    expect(within(dialog).getAllByRole("link")[0]).toHaveAttribute("aria-label", "Add to Apple Wallet: ticket 1 of 2");
    expect(dialog.querySelectorAll("[data-ticket-dots] > span")).toHaveLength(2);
  });

  it("at the first and last ticket Previous and Next keep keyboard focus: aria-disabled, greyed, and a press does nothing", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" />);
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    const dialog = screen.getByRole("dialog", { name: "Your ticket" });
    const bar = dialog.querySelector('[aria-live="polite"]') as HTMLElement;
    const previous = within(dialog).getByRole("button", { name: "Previous ticket" });
    const next = within(dialog).getByRole("button", { name: "Next ticket" });
    for (const button of [previous, next]) {
      expect(button).not.toBeDisabled();
      expect(button).toHaveClass("aria-disabled:text-muted");
    }
    expect(previous).toHaveAttribute("aria-disabled", "false");
    previous.focus();
    fireEvent.click(previous);
    expect(bar).toHaveTextContent("Ticket 1 of 2");
    expect(previous).toHaveAttribute("aria-disabled", "true");
    expect(previous).toHaveFocus();
    fireEvent.click(previous);
    expect(bar).toHaveTextContent("Ticket 1 of 2");
    expect(previous).toHaveFocus();
    next.focus();
    fireEvent.click(next);
    expect(bar).toHaveTextContent("Ticket 2 of 2");
    expect(next).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(next);
    expect(bar).toHaveTextContent("Ticket 2 of 2");
    expect(next).toHaveFocus();
  });

  it("the wake lock: a tab shown again before the first lock arrives holds one lock, and a lock that arrives after close is let go", async () => {
    const pending: Array<(lock: { release: typeof release }) => void> = [];
    const locks = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(async () => {})];
    requestScreenWakeLock.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    try {
      render(<MyTicketView order={ORDER} sessionId="ord_1" />);
      fireEvent.click(screen.getByRole("button", { name: "Show ticket" }));
      expect(requestScreenWakeLock).toHaveBeenCalledTimes(1);
      expect(document.visibilityState).toBe("visible");
      // The tab comes back (visibilitychange) while the first request is still out: a second request.
      fireEvent(document, new Event("visibilitychange"));
      expect(requestScreenWakeLock).toHaveBeenCalledTimes(2);
      // The first lock arrives late: it's stale, so it's released at once.
      await act(async () => pending[0]({ release: locks[0] }));
      expect(locks[0]).toHaveBeenCalledTimes(1);
      await act(async () => pending[1]({ release: locks[1] }));
      expect(locks[1]).not.toHaveBeenCalled();
      // Shown again with a lock held: the held one goes before the next is asked for.
      fireEvent(document, new Event("visibilitychange"));
      expect(locks[1]).toHaveBeenCalledTimes(1);
      expect(requestScreenWakeLock).toHaveBeenCalledTimes(3);
      // Closed before that request answers: the lock it brings is let go, not kept.
      await act(async () => {
        fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close ticket" }));
      });
      await act(async () => pending[2]({ release: locks[2] }));
      expect(locks[2]).toHaveBeenCalledTimes(1);
      // Nothing listens once it's closed.
      fireEvent(document, new Event("visibilitychange"));
      expect(requestScreenWakeLock).toHaveBeenCalledTimes(3);
    } finally {
      requestScreenWakeLock.mockImplementation(async () => ({ release }));
    }
  });

  it("seated tickets shown by seat keep their own numbers: the bar, QR and wallet links all name the same ticket", () => {
    // Ticket 1 is in row B and ticket 2 in row A, so the seat order puts ticket 2 first.
    const seated: CustomerOrder = {
      ...TWO,
      tickets: [
        { ...TWO.tickets[0], seat: { section: "Stalls", row: "B", seat: "1", kind: "standard" } },
        { ...TWO.tickets[1], seat: { section: "Stalls", row: "A", seat: "1", kind: "standard" } },
      ],
    };
    render(<MyTicketView order={seated} sessionId="ord_1" />);
    // The page shows them by seat too: ticket 2 first, under its own number.
    expect(pageTickets().querySelector('[aria-live="polite"]')).toHaveTextContent("Ticket 2 of 2");
    fireEvent.click(pagePager("Next ticket"));
    expect(pageTickets().querySelector('[aria-live="polite"]')).toHaveTextContent("Ticket 1 of 2");
    fireEvent.click(pagePager("Previous ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    const dialog = screen.getByRole("dialog", { name: "Your ticket" });
    const bar = dialog.querySelector('[aria-live="polite"]') as HTMLElement;
    const inView = () => within(dialog).getAllByRole("article").find((ticket) => !ticket.parentElement?.hasAttribute("inert")) as HTMLElement;
    expect(bar).toHaveTextContent("Ticket 2 of 2");
    expect(within(inView()).getByRole("img", { name: "QR code for ticket K4M2-9QXA" })).toBeInTheDocument();
    expect(within(dialog).getAllByRole("link")[0]).toHaveAttribute("aria-label", "Add to Apple Wallet: ticket 2 of 2");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next ticket" }));
    expect(bar).toHaveTextContent("Ticket 1 of 2");
    expect(within(inView()).getByRole("img", { name: "QR code for ticket BPT7-7P6W" })).toBeInTheDocument();
    expect(within(dialog).getAllByRole("link")[0]).toHaveAttribute("aria-label", "Add to Apple Wallet: ticket 1 of 2");
  });

  it("Send shows in the bar once the page can send, for the ticket in view", () => {
    const onSend = vi.fn();
    render(<MyTicketView order={{ ...TWO, tickets: TWO.tickets.map((t) => ({ ...t, canSend: true })) }} sessionId="ord_1" onSendTicket={onSend} />);
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledWith(2);
  });

  it("a ticket on offer isn't shown full screen (its QR is paused); no Send in the bar for one that can't be sent now", () => {
    const order: CustomerOrder = {
      ...TWO,
      tickets: [
        { ...TWO.tickets[0], canSend: false, transfer: { status: "pending", expiresAt: "2027-01-01T00:00:00.000Z", canCancel: false } },
        { ...TWO.tickets[1], canSend: true },
      ],
    };
    const { rerender } = render(<MyTicketView order={order} sessionId="ord_1" onSendTicket={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Show ticket 1 of 2" })).toBeNull();
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    let dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("article")).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "Send" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Close/ }));

    // The API says no.
    rerender(<MyTicketView order={{ ...TWO, tickets: TWO.tickets.map((t) => ({ ...t, canSend: false })) }} sessionId="ord_1" onSendTicket={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 1 of 2" }));
    dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("with ticket 1 of 2 sent on, the full-screen ticket says 'Ticket 2 of 2' (the order's count, not the slides')", () => {
    const order: CustomerOrder = {
      ...TWO,
      tickets: [{ ...TWO.tickets[1], ticketNumber: 2 }],
      transferredTickets: [{ ticketNumber: 1, ticketTypeName: "Second release", acceptedAt: "2026-11-13T01:00:00.000Z" }],
    };
    render(<MyTicketView order={order} sessionId="ord_1" />);
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    // The bar's count (said politely as it changes).
    expect(screen.getByRole("dialog").querySelector('p[aria-live="polite"]')).toHaveTextContent("Ticket 2 of 2");
  });

  it("showTicket brings that ticket into view once (a ?send=n link), and the buyer's own moves stay theirs", () => {
    const { rerender } = render(<MyTicketView order={TWO} sessionId="ord_1" showTicket={2} />);
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveTextContent("Ticket 2 of 2");
    fireEvent.click(pagePager("Previous ticket"));
    rerender(<MyTicketView order={TWO} sessionId="ord_1" showTicket={2} />);
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveTextContent("Ticket 1 of 2");
  });

  it("signed in with another email: Manage order's send row says so (Switch account)", () => {
    const onSignIn = vi.fn();
    render(<MyTicketView order={ORDER} sessionId="ord_1" onSignInToSend={onSignIn} signedInAsOther />);
    fireEvent.click(screen.getByRole("button", { name: "Manage order" }));
    const row = within(screen.getByRole("dialog", { name: "Manage order" })).getByRole("button", { name: /Send ticket to a friend/ });
    expect(row).toHaveTextContent(/You’re signed in with another email\. Switch to .+ to send it/);
    fireEvent.click(row);
    expect(onSignIn).toHaveBeenCalledWith(1);
  });

  it("the toast shows over the full-screen ticket too (the page behind a modal is inert)", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" toast={(placement) => <p data-test-toast={placement}>Sent to Sam.</p>} />);
    expect(document.querySelectorAll("[data-test-toast]")).toHaveLength(1);
    expect(document.querySelector("[data-test-toast]")).toHaveAttribute("data-test-toast", "page");
    fireEvent.click(screen.getByRole("button", { name: "Show ticket" }));
    // Over the full-screen ticket it's placed below the top bar.
    expect(within(screen.getByRole("dialog")).getByText("Sent to Sam.")).toHaveAttribute("data-test-toast", "screen");
  });
});

describe("the full-screen ticket when its last ticket goes on offer", () => {
  it("closes (the QR is paused while it waits), and focus comes to the tickets", async () => {
    const { rerender } = render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    fireEvent.click(screen.getByRole("button", { name: "Show ticket" }));
    expect(screen.getByRole("dialog", { name: "Your ticket" })).toBeInTheDocument();
    const offered: CustomerOrder = {
      ...ORDER,
      tickets: [{ ...ORDER.tickets[0], canSend: false, transfer: { status: "pending", toName: "Sam Lee", expiresAt: "2027-01-01T00:00:00.000Z", canCancel: true, transferId: "t-1" } }],
    };
    rerender(<MyTicketView order={offered} sessionId="ord_1" />);
    expect(screen.queryByRole("dialog", { name: "Your ticket" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("region", { name: "Your tickets" })).toHaveFocus());
    // Taken back, it doesn't open again by itself.
    rerender(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.queryByRole("dialog", { name: "Your ticket" })).toBeNull();
  });
});

describe("the holder's name, the event's line on the ticket and last entry", () => {
  const NOTE = "Be here. Be now. Phones stay in the pouch.";
  /** The buyer's own order, as the API sends it to the paying browser: their name, the line and last entry (8 pm AEDT). */
  const NAMED: CustomerOrder = { ...ORDER, buyerName: "Alex Chen", ticketNote: NOTE, eventLastEntryAt: "2026-11-14T09:00:00.000Z" };
  const article = () => within(pageTickets()).getByRole("article");

  it("a live ticket says the buyer's name before its type, the line under the title, and last entry on the date line", () => {
    render(<MyTicketView order={NAMED} sessionId="ord_1" />);
    expect(within(article()).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
    expect(within(article()).getByText(NOTE)).toHaveAttribute("data-ticket-note");
    expect(within(article()).getByText(ticketLine("Sat 14 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
  });

  it("the full-screen ticket says the name, the line and last entry too", () => {
    render(<MyTicketView order={NAMED} sessionId="ord_1" />);
    fireEvent.click(screen.getByRole("button", { name: "Show ticket" }));
    const ticket = within(screen.getByRole("dialog", { name: "Your ticket" })).getByRole("article");
    expect(within(ticket).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
    expect(within(ticket).getByText(NOTE)).toBeInTheDocument();
    expect(within(ticket).getByText(ticketLine("Sat 14 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
  });

  it("without a name (a link alone, or an order without one) the ticket says its type alone; no line, no last entry", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(within(article()).getByText("Second release")).toBeInTheDocument();
    expect(article()).not.toHaveTextContent("Alex Chen");
    expect(article().querySelector("[data-ticket-note]")).toBeNull();
    expect(article()).not.toHaveTextContent("Last entry");
    expect(within(article()).getByText(ticketLine("Sat 14 Nov · 5–9 pm"))).toBeInTheDocument();
  });

  it("a ticket on offer is still the buyer's: their name on it (decision D4)", () => {
    const offered: CustomerOrder = {
      ...NAMED,
      tickets: [{ ...ORDER.tickets[0], canSend: false, transfer: { status: "pending", toName: "Sam Lee", expiresAt: "2027-01-01T00:00:00.000Z", canCancel: false } }],
    };
    render(<MyTicketView order={offered} sessionId="ord_1" />);
    expect(article()).toHaveAttribute("data-ticket", "waiting");
    expect(within(article()).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
    expect(within(article()).getByText(NOTE)).toBeInTheDocument();
    expect(within(article()).getByText(ticketLine("Sat 14 Nov · 5–9 pm · Last entry 8 pm"))).toBeInTheDocument();
  });

  it("a ticket sent and accepted keeps the buyer's name, as Latte's Sent frame (769:12704) draws it", () => {
    const sent: CustomerOrder = {
      ...NAMED,
      tickets: [],
      transferredTickets: [{ ticketNumber: 1, ticketTypeName: "Second release", holderName: "Sam Lee", acceptedAt: "2026-11-13T01:00:00.000Z" }],
    };
    render(<MyTicketView order={sent} sessionId="ord_1" />);
    expect(article()).toHaveAttribute("data-ticket", "sent");
    expect(within(article()).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
    expect(screen.getByText("Order #A90133C9 · Sent to Sam")).toBeInTheDocument();
  });

  it("an unlisted event's ticket shows neither the line nor last entry, but keeps the name", () => {
    render(<MyTicketView order={{ ...NAMED, eventListed: false }} sessionId="ord_1" />);
    expect(article().querySelector("[data-ticket-note]")).toBeNull();
    expect(article()).not.toHaveTextContent(NOTE);
    expect(article()).not.toHaveTextContent("Last entry");
    expect(within(article()).getByText(ticketLine("Alex Chen · Second release"))).toBeInTheDocument();
  });

  it("last entry is in the event's zone: Perth's 8 pm AEDT is 5 pm AWST", () => {
    render(<MyTicketView order={{ ...NAMED, eventTimeZone: "Australia/Perth", eventState: "WA" }} sessionId="ord_1" />);
    expect(within(article()).getByText(ticketLine("Sat 14 Nov · 2–6 pm · Last entry 5 pm"))).toBeInTheDocument();
  });
});

describe("the demo's sample ticket (no API)", () => {
  it("shows the sample buyer's name, the event's line and its last entry", () => {
    render(<DemoTicket />);
    const ticket = within(pageTickets()).getByRole("article");
    expect(within(ticket).getByText(ticketLine(`Alex Chen · ${sample.order.tickets[0].ticketTypeName}`))).toBeInTheDocument();
    expect(within(ticket).getByText("Be here. Be now. Phones stay in the pouch.")).toHaveAttribute("data-ticket-note");
    // Neon Static: last entry 10:30 pm Melbourne time.
    expect(ticket).toHaveTextContent("Last entry 10:30 pm");
  });

  it("shows a sample order for a sample event, priced with the real fee maths, with no wallet links", () => {
    render(<DemoTicket />);
    expect(h1()).toHaveTextContent(sample.event.title);
    expect(within(pageTickets()).getByRole("article")).toHaveTextContent(sample.event.title);
    expect(screen.getByText("Order #DEMO0001 Confirmed")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR code for ticket K7QM-2XPD" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Wallet/ })).toBeNull();
    const { order } = sample;
    expect(order.totalCents).toBe(order.subtotalCents + order.buyerFeeCents);
    expect(order.buyerFeeCents).toBe(Math.round(order.subtotalCents * 0.06) + 50);
    // The receipt's Ordered: a week before the sample event, so already past.
    const placed = order.createdAt ?? "";
    expect(Date.parse(placed)).toBeLessThan(Date.now());
    fireEvent.click(screen.getByRole("button", { name: "Manage order" }));
    fireEvent.click(screen.getByRole("button", { name: /^View receipt/ }));
    const ordered = within(screen.getByRole("dialog", { name: "Receipt" })).getByText("Ordered");
    expect(ordered.nextElementSibling).toHaveTextContent(formatDateShortYear(placed));
  });
});
