// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import DemoTicket from "@/components/tickets/DemoTicket";
import MyTicketView from "@/components/tickets/MyTicketView";
import type { CustomerOrder } from "@/lib/api/types";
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

/** The page's h1 (its name ends with the event's, for screen readers: see the first test). */
const h1 = () => screen.getByRole("heading", { level: 1 });

/** The page's own pager (not the full-screen one): Previous / Next beside "Ticket 1 of 2". */
const pageTickets = () => screen.getByRole("region", { name: "Your tickets" });
const pagePager = (name: "Previous ticket" | "Next ticket") => within(pageTickets()).getByRole("button", { name });

describe("MyTicketView (the ticket email's layout in Latte's 1201 web frame)", () => {
  it("opens as the ticket email does: the order line with its status in words, then the headline as the h1", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.getByText("Order #A90133C9 · Confirmed")).toHaveClass("font-mono", "text-signal-text");
    expect(h1()).toHaveAccessibleName("Hi, you’re in. Here’s your ticket to Here & Now.");
    expect(h1()).toHaveClass("font-bold");
    // The event's name is for screen readers (the ticket beside it shows it); the eye reads "… your ticket.", whose
    // full stop they don't hear.
    expect(within(h1()).getByText("to Here & Now.")).toHaveClass("sr-only");
    expect(within(h1()).getByText(".", { exact: true })).toHaveAttribute("aria-hidden", "true");
    // The ticket writes the venue out with commas, and still names the event.
    const ticket = screen.getByRole("article");
    expect(within(ticket).getByText(/^Interconnect Studio, Coburg North/)).toBeInTheDocument();
    expect(within(ticket).getByText("Here & Now")).toBeInTheDocument();
  });

  it("the headline counts several tickets; a free order's has no 'Hi,'; every ticket sent on, it says so", () => {
    const { rerender } = render(<MyTicketView order={TWO} sessionId="ord_1" />);
    expect(h1()).toHaveAccessibleName("Hi, you’re in. Here are your 2 tickets to Here & Now.");
    rerender(<MyTicketView order={{ ...ORDER, subtotalCents: 0, buyerFeeCents: 0, totalCents: 0 }} sessionId="ord_1" />);
    expect(h1()).toHaveAccessibleName("You’re in. Here’s your ticket to Here & Now.");
    const sentOne = { ticketNumber: 1, ticketTypeName: "Second release", holderName: "Sam Lee", acceptedAt: "2026-11-13T01:00:00.000Z" };
    rerender(<MyTicketView order={{ ...ORDER, tickets: [], transferredTickets: [sentOne] }} sessionId="ord_1" />);
    expect(h1()).toHaveAccessibleName("You’ve sent your ticket for Here & Now.");
    rerender(<MyTicketView order={{ ...ORDER, tickets: [], transferredTickets: [sentOne, { ...sentOne, ticketNumber: 2 }] }} sessionId="ord_1" />);
    expect(h1()).toHaveAccessibleName("You’ve sent your tickets for Here & Now.");
  });

  it("the headline counts only the tickets still held: three bought, one sent on, 'Here are your 2 tickets'", () => {
    const sentOne = { ticketNumber: 1, ticketTypeName: "Second release", holderName: "Sam Lee", acceptedAt: "2026-11-13T01:00:00.000Z" };
    const { rerender } = render(<MyTicketView order={{ ...TWO, transferredTickets: [sentOne] }} sessionId="ord_1" />);
    expect(h1()).toHaveAccessibleName("Hi, you’re in. Here are your 2 tickets to Here & Now.");
    // Two bought, one sent on: the one left.
    rerender(<MyTicketView order={{ ...ORDER, transferredTickets: [sentOne] }} sessionId="ord_1" />);
    expect(h1()).toHaveAccessibleName("Hi, you’re in. Here’s your ticket to Here & Now.");
  });

  it("the h1 is the page's first heading: the tickets before it are a named region, their titles not headings", () => {
    render(<MyTicketView order={TWO} sessionId="ord_1" event={EVENT} />);
    const headings = screen.getAllByRole("heading");
    expect(headings[0]).toBe(screen.getByRole("heading", { level: 1 }));
    expect(headings.slice(1).map((h) => h.tagName)).toEqual(headings.slice(1).map(() => "H2"));
    const tickets = screen.getByRole("region", { name: "Your tickets" });
    expect(within(tickets).queryAllByRole("heading")).toHaveLength(0);
    // Each ticket still shows the event's name as its title.
    // (Kept as heading elements with role="none", so they keep the headings' type.)
    expect(within(tickets).getAllByText("Here & Now", { selector: 'h2[role="none"]' })).toHaveLength(2);
  });

  it("reads intro, ticket, then details at every width: the source order, which a grid lays out in two columns from 768", () => {
    const { container } = render(<MyTicketView order={ORDER} sessionId="ord_1" event={{ ...EVENT, organiserId: "org-1", organiserName: "Here & Now Collective" }} />);
    const layout = container.querySelector("[data-my-ticket-layout]") as HTMLElement;
    const intro = layout.querySelector("[data-ticket-intro]") as HTMLElement;
    const tickets = screen.getByRole("region", { name: "Your tickets" });
    const details = layout.querySelector("[data-ticket-details]") as HTMLElement;
    expect(Array.from(layout.children)).toEqual([intro, tickets, details]);
    // Nothing reorders them for the eye alone: no `order-*`, no `contents`.
    for (const part of [intro, tickets, details]) expect(part.className).not.toMatch(/(^|\s)(md:)?(order-|contents)/);
    // Phones: one column. From 768: the tickets left across both rows; the intro, then the details, right.
    expect(layout).toHaveClass("flex", "flex-col", "md:grid", "md:grid-cols-[auto_minmax(0,1fr)]", "md:grid-rows-[auto_1fr]");
    expect(intro).toHaveClass("md:col-start-2", "md:row-start-1");
    expect(tickets).toHaveClass("md:col-start-1", "md:row-start-1", "md:row-span-2");
    expect(details).toHaveClass("md:col-start-2", "md:row-start-2");
    // Focus order follows: the details' first link comes after the ticket's buttons.
    const focusables = Array.from(layout.querySelectorAll<HTMLElement>("a[href], button"));
    const manage = within(tickets).getByRole("button", { name: "Manage order" });
    const eventPage = within(details).getByRole("link", { name: "View event page" });
    expect(focusables.indexOf(manage)).toBeLessThan(focusables.indexOf(eventPage));
    expect(details).toContainElement(screen.getByRole("heading", { level: 2, name: "Order summary" }));
  });

  it("the ticket column is 296 wide from 768 and 360 from 1024, beside the details; stacked on phones", () => {
    const { container } = render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    // The page is a container, so a ticket on offer or sent can take the frames' wider column where there's room.
    expect(container.firstElementChild).toHaveClass("@container");
    expect(container.querySelector("[data-my-ticket-layout]")).toHaveClass("flex-col", "gap-6", "md:gap-x-6", "lg:gap-x-12");
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveClass("md:w-74", "lg:w-90", "md:shrink-0");
    expect(screen.getByRole("region", { name: "Your tickets" }).className).not.toMatch(/@4xl:/);
    expect(screen.getByRole("article")).toHaveAttribute("data-ticket-size", "page");
  });

  it("a ticket on offer takes Latte's 412 column, and a sent one 558, where the page has room (the page's container)", () => {
    const offered: CustomerOrder = {
      ...ORDER,
      tickets: [{ ...ORDER.tickets[0], canSend: false, transfer: { status: "pending", toName: "Sam Lee", expiresAt: "2027-01-01T00:00:00.000Z", canCancel: false } }],
    };
    const { rerender } = render(<MyTicketView order={offered} sessionId="ord_1" event={EVENT} />);
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveClass("lg:w-90", "@4xl:w-103");
    expect(screen.getByRole("article")).toHaveAttribute("data-ticket", "waiting");
    expect(screen.getByText("Order #A90133C9 · Waiting for Sam")).toBeInTheDocument();
    const sent: CustomerOrder = {
      ...ORDER,
      tickets: [],
      transferredTickets: [{ ticketNumber: 1, ticketTypeName: "Second release", holderName: "Sam Lee", acceptedAt: "2026-11-13T01:00:00.000Z" }],
    };
    rerender(<MyTicketView order={sent} sessionId="ord_1" event={EVENT} />);
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveClass("lg:w-90", "@4xl:w-139.5");
    expect(screen.getByRole("article")).toHaveAttribute("data-ticket", "sent");
    // Every ticket sent on (Latte's Sent frame): the order stays the buyer's, but not the night's practical rows.
    expect(document.querySelector('[data-ticket-info="when"]')).toBeNull();
    expect(document.querySelector('[data-ticket-info="where"]')).toBeNull();
    expect(screen.queryByRole("link", { name: "Add yourself to Who’s Going" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Going with friends?" })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Order summary" })).toBeInTheDocument();
  });

  it("the When row: the date in full, its times, and Add to calendar: Google · Apple · Outlook, each straight to its calendar", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    const when = document.querySelector('[data-ticket-info="when"]') as HTMLElement;
    expect(within(when).getByText("Saturday 14 November 2026")).toHaveClass("font-mono");
    expect(within(when).getByText("5:00 – 9:00 pm AEDT")).toHaveClass("font-mono", "text-muted");
    expect(when).toHaveTextContent("Add to calendar: Google Calendar (opens in a new tab)·Apple Calendar (downloads a file)·Outlook Calendar (opens in a new tab)");
    const links = within(when).getAllByRole("link");
    // Each says which calendar, and what it does (a new tab, or a file).
    expect(links.map((a) => a.textContent)).toEqual(["Google Calendar (opens in a new tab)", "Apple Calendar (downloads a file)", "Outlook Calendar (opens in a new tab)"]);
    expect(within(when).getByRole("link", { name: "Google Calendar (opens in a new tab)" })).toBe(links[0]);
    expect(within(when).getByRole("link", { name: "Apple Calendar (downloads a file)" })).toBe(links[1]);
    expect(within(when).getByRole("link", { name: "Outlook Calendar (opens in a new tab)" })).toBe(links[2]);
    expect(links[0].getAttribute("href")).toMatch(/^https:\/\/calendar\.google\.com\//);
    expect(links[0]).toHaveAttribute("target", "_blank");
    expect(links[1]).toHaveAttribute("href", "/events/here-now/calendar.ics");
    expect(links[2].getAttribute("href")).toMatch(/outlook/);
  });

  it("an overnight event's When row names the run of days, and its start and end each with their own day", () => {
    render(<MyTicketView order={{ ...ORDER, eventStartsAt: "2026-11-14T10:00:00.000Z", eventEndsAt: "2026-11-14T15:00:00.000Z" }} sessionId="ord_1" />);
    const when = document.querySelector('[data-ticket-info="when"]') as HTMLElement;
    expect(within(when).getByText("Saturday 14 November – Sunday 15 November 2026")).toBeInTheDocument();
    expect(within(when).getByText("Starts Saturday 14 November, 9:00 pm AEDT")).toBeInTheDocument();
    expect(within(when).getByText("Ends Sunday 15 November, 2:00 am AEDT")).toBeInTheDocument();
  });

  it("the Where row: the venue and its address with the place in Mono; Get directions opens Apple Maps, Google Maps and Copy address", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    const where = document.querySelector('[data-ticket-info="where"]') as HTMLElement;
    expect(within(where).getByText("Interconnect Studio")).toHaveClass("font-mono");
    expect(within(where).getByText("16 Catherine St, Coburg North VIC")).toHaveClass("font-mono", "text-muted");
    // Out of the tab order? No: a real button, a 44px target.
    const open = within(where).getByRole("button", { name: "Get directions" });
    expect(open).toHaveClass("min-h-11");
    expect(open).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(open);
    const sheet = screen.getByRole("dialog", { name: "Interconnect Studio" });
    expect(within(sheet).getByText("16 Catherine St, Coburg North VIC")).toBeInTheDocument();
    const links = within(sheet).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Apple Maps (opens in a new tab)↗", "Google Maps (opens in a new tab)↗"]);
    expect(links[1].getAttribute("href")).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=Interconnect%20Studio%2C%2016%20Catherine%20St/);
    expect(links[0].getAttribute("href")).toMatch(/^https:\/\/maps\.apple\.com\/\?daddr=16%20Catherine%20St/);
    const status = within(sheet).getByRole("status");
    expect(status).toBeEmptyDOMElement();
    fireEvent.click(within(sheet).getByRole("button", { name: "Copy address" }));
    await waitFor(() => expect(status).toHaveTextContent("Address copied"));
    expect(writeText).toHaveBeenCalledWith("16 Catherine St, Coburg North VIC");
  });

  it("without the event's public details the venue is the order's own: its name and place", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const where = document.querySelector('[data-ticket-info="where"]') as HTMLElement;
    expect(where).toHaveTextContent("Interconnect StudioCoburg North, VIC");
    expect(within(where).getByRole("button", { name: "Get directions" })).toBeInTheDocument();
  });

  it("Copy address says so when the clipboard refuses", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) }, configurable: true });
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    fireEvent.click(screen.getByRole("button", { name: "Get directions" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    await waitFor(() => expect(within(screen.getByRole("dialog", { name: "Interconnect Studio" })).getByRole("status")).toHaveTextContent("Couldn’t copy. Select the address above instead."));
  });

  it("a venue with no name: its street is the title and the place under it, and Copy address copies both", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<MyTicketView order={{ ...ORDER, venueName: undefined }} sessionId="ord_1" event={{ ...EVENT, venueName: "" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Get directions" }));
    const sheet = screen.getByRole("dialog", { name: "16 Catherine St" });
    expect(within(sheet).getByText("Coburg North, VIC")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Copy address" }));
    await waitFor(() => expect(within(sheet).getByRole("status")).toHaveTextContent("Address copied"));
    expect(writeText).toHaveBeenCalledWith("16 Catherine St, Coburg North, VIC");
  });

  it("Event info links to the event page; Hosted by links to the host's profile", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={{ ...EVENT, organiserId: "org-1", organiserName: "Here & Now Collective" }} />);
    const info = document.querySelector('[data-ticket-info="event"]') as HTMLElement;
    expect(info).toHaveTextContent("Event info");
    expect(info).toHaveTextContent("Line-up, door times and what to bring");
    expect(within(info).getByRole("link", { name: "View event page" })).toHaveAttribute("href", "/events/here-now");
    const host = document.querySelector('[data-ticket-info="host"]') as HTMLElement;
    expect(host).toHaveTextContent("Hosted by Here & Now Collective");
    expect(host).toHaveTextContent("Questions about the event? See the host’s profile.");
    expect(within(host).getByRole("link", { name: "View host profile" })).toHaveAttribute("href", "/organisers/org-1");
    // Its own icon: a person, not Event info's "i".
    const icon = (row: HTMLElement) => row.querySelector("svg")?.innerHTML;
    expect(icon(host)).not.toBe(icon(info));
  });

  it("no Hosted by row without the host: the order alone, or an event with no organiser", () => {
    const { rerender } = render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(document.querySelector('[data-ticket-info="host"]')).toBeNull();
    rerender(<MyTicketView order={ORDER} sessionId="ord_1" event={{ ...EVENT, organiserId: undefined, organiserName: "" }} />);
    expect(document.querySelector('[data-ticket-info="host"]')).toBeNull();
    expect(screen.queryByRole("link", { name: "View host profile" })).toBeNull();
    // The rest of the rows stay.
    expect(screen.getByRole("link", { name: "View event page" })).toBeInTheDocument();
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

  it("the order summary: the reference, the tickets, the booking fee and the total paid, to the cent; the refund terms under it", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const summary = screen.getByRole("heading", { level: 2, name: "Order summary" }).closest("section") as HTMLElement;
    const rows = Array.from(summary.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ["Order reference", "#A90133C9"],
      ["1 × Second release", "A$23.00"],
      ["Booking fee", "A$1.88"],
      ["Total paid", "A$24.88"],
    ]);
    expect(within(summary).getByText("#A90133C9")).toHaveClass("font-mono");
    // No order date, card or GST: the API doesn't give the page them, so they aren't shown empty.
    expect(summary).not.toHaveTextContent(/order date|purchased|gst|visa/i);
    expect(summary.querySelector("[data-refund-policy]")).toHaveTextContent(`Refund policy: No refunds for change of mind.${REFUND_ACL_STATEMENT}`);
    expect(within(summary).getByRole("link", { name: "Request a refund" })).toHaveAttribute("href", "/refunds");
  });

  it("a paid order with no booking fee (an older order, or a fee the host absorbs) has no Booking fee row", () => {
    render(<MyTicketView order={{ ...ORDER, buyerFeeCents: 0, totalCents: 2300 }} sessionId="ord_1" />);
    const summary = screen.getByRole("heading", { level: 2, name: "Order summary" }).closest("section") as HTMLElement;
    expect(Array.from(summary.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])).toEqual([
      ["Order reference", "#A90133C9"],
      ["1 × Second release", "A$23.00"],
      ["Total paid", "A$23.00"],
    ]);
    expect(summary).not.toHaveTextContent(/no tax invoice/);
  });

  it("a free order's summary says Free, with no booking fee or refund terms", () => {
    render(<MyTicketView order={{ ...ORDER, subtotalCents: 0, buyerFeeCents: 0, totalCents: 0 }} sessionId="ord_1" />);
    const summary = screen.getByRole("heading", { level: 2, name: "Order summary" }).closest("section") as HTMLElement;
    expect(Array.from(summary.querySelectorAll("dt")).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])).toEqual([
      ["Order reference", "#A90133C9"],
      ["1 × Second release", "Free"],
      ["Total", "Free"],
    ]);
    // As the email says it.
    expect(within(summary).getByText("No payment was taken, so there’s no tax invoice for this order.")).toBeInTheDocument();
    expect(summary.querySelector("[data-refund-policy]")).toBeNull();
  });

  it("Going with friends?: WhatsApp, Messages and Email with the invite written, and Copy link copies the event's page", async () => {
    beforeTheNight();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const box = screen.getByRole("heading", { level: 2, name: "Going with friends?" }).closest("section") as HTMLElement;
    // Cream in every theme, as the ticket is: the paper surface alone would be white.
    expect(box).toHaveAttribute("data-surface", "paper");
    expect(box).toHaveAttribute("data-ticket-paper");
    expect(box).toHaveClass("bg-ticket-paper", "print:hidden");
    const page = `${window.location.origin}/events/here-now`;
    const invite = encodeURIComponent(`I've got tickets to Here & Now (Saturday 14 November 2026). Come with me? ${page}`);
    expect(within(box).getByRole("link", { name: "WhatsApp (opens in a new tab)" })).toHaveAttribute("href", `https://wa.me/?text=${invite}`);
    // Messages (an sms: link) is for touch screens only: a desktop has no messages app to open.
    expect(within(box).getByRole("link", { name: "Messages" })).toHaveAttribute("href", `sms:?&body=${invite}`);
    expect(within(box).getByRole("link", { name: "Messages" })).toHaveClass("hidden", "pointer-coarse:inline-flex");
    expect(within(box).getByRole("link", { name: /WhatsApp/ })).not.toHaveClass("hidden");
    expect(within(box).getByRole("link", { name: "Email" }).getAttribute("href")).toMatch(/^mailto:\?subject=Come%20to%20Here%20%26%20Now%3F&body=/);
    fireEvent.click(within(box).getByRole("button", { name: "Copy link" }));
    const status = within(box).getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("Link copied"));
    expect(writeText).toHaveBeenCalledWith(page);
    // A second press says it again: the status empties, then fills.
    fireEvent.click(within(box).getByRole("button", { name: "Copy link" }));
    expect(status).toBeEmptyDOMElement();
    await waitFor(() => expect(status).toHaveTextContent("Link copied"));
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("no Going with friends? once the event has ended (its end, or its start without one), or without the event's page", () => {
    // Today is after Here & Now (14 Nov 2026).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-14T10:01:00.000Z"));
    const { rerender } = render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.queryByRole("heading", { name: "Going with friends?" })).toBeNull();
    // While it is on (it ends at 10:00 UTC), it still shows.
    vi.setSystemTime(new Date("2026-11-14T09:59:00.000Z"));
    rerender(<MyTicketView order={{ ...ORDER }} sessionId="ord_1" />);
    expect(screen.getByRole("heading", { name: "Going with friends?" })).toBeInTheDocument();
    cleanup();
    // No end time: its start is the line.
    vi.setSystemTime(new Date("2026-11-14T06:01:00.000Z"));
    render(<MyTicketView order={{ ...ORDER, eventEndsAt: undefined }} sessionId="ord_1" />);
    expect(screen.queryByRole("heading", { name: "Going with friends?" })).toBeNull();
    cleanup();
    // Before the night, but no public page to send (no slug): nothing to invite to.
    beforeTheNight();
    render(<MyTicketView order={{ ...ORDER, eventSlug: undefined }} sessionId="ord_1" />);
    expect(screen.queryByRole("heading", { name: "Going with friends?" })).toBeNull();
  });

  it("Copy link says so, with the link, when the clipboard refuses", async () => {
    beforeTheNight();
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) }, configurable: true });
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(`Couldn’t copy. The link is ${window.location.origin}/events/here-now`));
  });

  it("the email's buttons under the ticket: Show ticket (phones) beside Manage order, which holds what works today", () => {
    const onSend = vi.fn();
    const { rerender } = render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    const actions = document.querySelector("[data-ticket-actions]") as HTMLElement;
    expect(within(actions).getAllByRole("button").map((b) => b.textContent)).toEqual(["Show ticket →", "Manage order"]);
    expect(within(actions).getByRole("button", { name: "Manage order" })).toHaveClass("btn-outline", "btn-lg");
    expect(within(actions).getByRole("button", { name: "Manage order" })).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(screen.getByRole("button", { name: "Manage order" }));
    let sheet = screen.getByRole("dialog", { name: "Manage order" });
    expect(within(sheet).getByText("Order #A90133C9 · 1 ticket")).toBeInTheDocument();
    expect(within(sheet).getAllByRole("listitem")).toHaveLength(1);
    expect(within(sheet).getByRole("link", { name: /Request a refund/ })).toHaveAttribute("href", "/refunds");
    expect(sheet).toHaveTextContent("Only if eligible under the policy");
    expect(sheet).toHaveTextContent(`No refunds for change of mind. ${REFUND_ACL_STATEMENT}`);
    expect(sheet).not.toHaveTextContent(/Change ticket holder name|Resend confirmation email|Contact organiser|Send ticket/);
    // The ✕ (from 768) and the sheet's Close button (below): one shows at any width.
    expect(within(sheet).getAllByRole("button", { name: "Close" })).toHaveLength(2);
    fireEvent.click(within(sheet).getAllByRole("button", { name: "Close" })[0]);

    // The API says this ticket can be sent now.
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

  it("Add yourself to Who's Going links to the event page's Who's Going", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" event={EVENT} />);
    expect(screen.getByRole("link", { name: "Add yourself to Who’s Going" })).toHaveAttribute("href", "/events/here-now#whos-going");
  });

  it("an unlisted event: the ticket says so; no event rows, wallet badges, refund terms or invite", () => {
    render(<MyTicketView order={{ ...ORDER, eventListed: false }} sessionId="ord_1" event={EVENT} />);
    expect(screen.getByRole("article")).toHaveTextContent("This event is no longer listed.");
    expect(document.querySelector("[data-ticket-info-list]")).toBeNull();
    expect(screen.queryByRole("link", { name: "View event page" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add yourself to Who’s Going" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Wallet/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Going with friends?" })).toBeNull();
    expect(document.querySelector("[data-refund-policy]")).toBeNull();
    // The order summary and help stay.
    expect(screen.getByRole("heading", { level: 2, name: "Order summary" })).toBeInTheDocument();
    expect(screen.getByText(/^Need a hand\?/).querySelector("a")).toHaveAttribute("href", "mailto:support@sheltuh.com.au");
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
    expect(within(pageTickets()).getAllByRole("button", { name: /^Show ticket/ })).toHaveLength(1);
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
  it("Show ticket is a phone-only primary button: orange with a black label, black with orange on hover", () => {
    render(<MyTicketView order={ORDER} sessionId="ord_1" />);
    expect(screen.getByRole("button", { name: "Show ticket" })).toHaveClass("md:hidden", "min-h-14", "bg-signal", "text-ink", "hover:bg-ink", "hover:text-signal");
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
    const show = screen.getByRole("button", { name: /^Show ticket/ });
    expect(show).toHaveTextContent("Show ticket → 2 of 2");
    fireEvent.click(pagePager("Next ticket"));
    expect(pageTickets().querySelector('[aria-live="polite"]')).toHaveTextContent("Ticket 1 of 2");
    expect(show).toHaveTextContent("Show ticket → 1 of 2");
    fireEvent.click(pagePager("Previous ticket"));
    fireEvent.click(show);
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
    expect(screen.queryByRole("button", { name: /^Show ticket/ })).toBeNull();
    fireEvent.click(pagePager("Next ticket"));
    fireEvent.click(screen.getByRole("button", { name: "Show ticket 2 of 2" }));
    let dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("article")).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "Send" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Close/ }));

    // The API says no.
    rerender(<MyTicketView order={{ ...TWO, tickets: TWO.tickets.map((t) => ({ ...t, canSend: false })) }} sessionId="ord_1" onSendTicket={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Show ticket/ }));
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

  it("a ticket sent and accepted is the friend's: their name on it, never the buyer's (decision D4)", () => {
    const sent: CustomerOrder = {
      ...NAMED,
      tickets: [],
      transferredTickets: [{ ticketNumber: 1, ticketTypeName: "Second release", holderName: "Sam Lee", acceptedAt: "2026-11-13T01:00:00.000Z" }],
    };
    render(<MyTicketView order={sent} sessionId="ord_1" />);
    expect(article()).toHaveAttribute("data-ticket", "sent");
    expect(within(article()).getByText(ticketLine("Sam Lee · Second release"))).toBeInTheDocument();
    expect(article()).not.toHaveTextContent("Alex Chen");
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
    expect(h1()).toHaveAccessibleName(`Hi, you’re in. Here’s your ticket to ${sample.event.title}.`);
    expect(within(pageTickets()).getByRole("article")).toHaveTextContent(sample.event.title);
    expect(screen.getByText("Order #DEMO0001 · Confirmed")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "QR code for ticket K7QM-2XPD" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Wallet/ })).toBeNull();
    const { order } = sample;
    expect(order.totalCents).toBe(order.subtotalCents + order.buyerFeeCents);
    expect(order.buyerFeeCents).toBe(Math.round(order.subtotalCents * 0.06) + 50);
  });
});
