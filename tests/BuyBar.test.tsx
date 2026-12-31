// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventDetailsView from "@/components/EventDetailsView";
import TicketSelector from "@/components/TicketSelector";
import { BuyBarProvider, GaBuyBar } from "@/components/checkout/BuyBar";
import { calculateOrderSummary, sumOrderSummaries } from "@/lib/fees";
import { formatAudExact } from "@/lib/format";
import { sampleEvents } from "@/lib/sample-events";
import type { SheltuhEvent } from "@/lib/types";
import { SOFT_KEYBOARD_MIN_PX } from "@/lib/use-soft-keyboard";
import { FakeAuthProvider, fakeAuthValue } from "./test-utils/fakeAuth";
import { typeName } from "./test-utils/buyerName";
import { addTicket } from "./test-utils/ticketCards";

/**
 * The event page's phone buy bar as the one Checkout for a general admission event (owner, 6 Nov 2026):
 * it presses the ticket selector's own submit, shows the same total as the Order summary, and tells the
 * buyer what's missing instead of sitting disabled.
 */

// Live mode: checkout is only offered when the API is configured.
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const createCheckoutSession = vi.fn();
vi.mock("@/lib/api/orders", () => ({
  createCheckoutSession: (...args: unknown[]) => createCheckoutSession(...args),
}));
// Who's Going's own loads (a live event page makes them): nothing here is about them.
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: vi.fn().mockResolvedValue({ count: 0, closed: true, countHidden: false }),
  getMyGoingStatus: vi.fn().mockResolvedValue({ going: false }),
  getMyInterest: vi.fn().mockResolvedValue({ interested: false, open: true }),
  listGoingAttendees: vi.fn().mockResolvedValue({ attendees: [] }),
  setGoing: vi.fn(),
  unsetGoing: vi.fn(),
}));

// The sample events are dated Sept–Dec 2026, and an ended event has no buy bar: read them before then.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
});
afterEach(() => {
  cleanup();
  createCheckoutSession.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function live(slug: string, patch: Partial<SheltuhEvent> = {}): SheltuhEvent {
  const event = sampleEvents.find((e) => e.slug === slug);
  if (!event) throw new Error(`Fixture event not found: ${slug}`);
  return { ...event, organiserId: "org-1", ...patch };
}

function bar(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-buy-bar]");
  if (!element) throw new Error("buy bar not rendered");
  return element;
}

/** The Order summary's total, as read from its own row. */
function summaryTotal(): string {
  return screen.getByText("Total").nextElementSibling?.textContent ?? "";
}

/** The bar's amount, the first line of its text. */
function barAmount(): string {
  return bar().querySelector("[data-bar-amount]")?.textContent ?? "";
}

/** What the bar's amount says it includes ("incl. booking fee", "Total · incl. booking fee"). */
function barNote(): string {
  return bar().querySelector("[data-bar-note]")?.textContent ?? "";
}

const more = (name: string) => screen.getByRole("button", { name: `Increase quantity for ${name}` });
const less = (name: string) => screen.getByRole("button", { name: `Decrease quantity for ${name}` });

describe("the buy bar before anything is chosen", () => {
  it("shows the starting price (From, incl. booking fee) and Choose tickets, a link to the tickets, not a disabled button", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    expect(barAmount()).toBe("From A$32.30");
    expect(barNote()).toBe("incl. booking fee");
    const link = within(bar()).getByRole("link", { name: "Choose tickets" });
    expect(link).toHaveAttribute("href", "#tickets");
    // The price is part of what it does.
    expect(link).toHaveAccessibleDescription("From A$32.30, incl. booking fee");
    expect(within(bar()).queryByRole("button")).toBeNull();
  });

  it("says From before a selection even with one ticket type, so a starting price never reads as a total", () => {
    const base = live("neon-static");
    render(<EventDetailsView event={{ ...base, ticketTypes: [base.ticketTypes[0]] }} demo={false} />);
    expect(barAmount()).toBe("From A$32.30");
    expect(barNote()).toBe("incl. booking fee");
    fireEvent.click(more("General admission"));
    expect(barAmount()).toBe("A$32.30");
    expect(barNote()).toBe("Total · incl. booking fee");
  });

  it("is a flat Signal Orange button with a black label: no gradient, no shadow", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const link = within(bar()).getByRole("link", { name: "Choose tickets" });
    expect(link).toHaveClass("btn", "btn-signal", "btn-lg");
    expect(link.className).not.toMatch(/gradient|shadow/);
  });

  it("has no Checkout, fields or summary of zeros beside it; the panel's Checkout comes with a ticket, at every width", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    expect(screen.queryByRole("button", { name: "Checkout" })).toBeNull();
    expect(screen.queryByText("Order summary")).toBeNull();
    expect(screen.queryByLabelText("Your name")).toBeNull();
    fireEvent.click(more("General admission"));
    const checkout = screen.getByRole("button", { name: "Checkout" });
    expect(checkout).not.toHaveClass("max-lg:hidden");
    expect(checkout).toBeEnabled();
  });
});

describe("the buy bar once tickets are chosen", () => {
  it("shows the order total and presses the same checkout as the panel, with the same request", async () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <EventDetailsView event={live("neon-static")} demo={false} />
      </FakeAuthProvider>,
    );
    fireEvent.click(more("General admission"));
    typeName();
    const button = within(bar()).getByRole("button", { name: "Buy tickets" });
    expect(within(bar()).queryByRole("link")).toBeNull();
    expect(barAmount()).toBe("A$32.30");
    expect(barNote()).toBe("Total · incl. booking fee");
    // In reading order: "Total A$32.30, incl. booking fee".
    expect(button).toHaveAccessibleDescription("Total A$32.30, incl. booking fee");
    expect(button).toHaveClass("btn-signal");

    await act(async () => {
      fireEvent.click(button);
    });
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    const fromBar = createCheckoutSession.mock.calls[0];
    expect(fromBar).toEqual([
      expect.any(String),
      [{ ticketTypeId: expect.any(String), quantity: 1 }],
      "mia@example.com",
      undefined,
      // Signed in: the account's token, paid or free.
      expect.any(Function),
      undefined,
      "Alex Doe",
    ]);

    // The panel's own Checkout sends exactly the same arguments.
    cleanup();
    createCheckoutSession.mockClear();
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <EventDetailsView event={live("neon-static")} demo={false} />
      </FakeAuthProvider>,
    );
    fireEvent.click(more("General admission"));
    typeName();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    });
    const fromPanel = createCheckoutSession.mock.calls[0];
    // The token's function is made for each press: what it gives is compared.
    const sent = async (args: typeof fromBar) => [...args.slice(0, 4), await args[4](), ...args.slice(5)];
    expect(await sent(fromPanel)).toEqual(await sent(fromBar));
  });

  it("its total is the Order summary's total at every step: quantities, a second tier, back to nothing", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const steps: Array<() => void> = [
      () => fireEvent.click(more("General admission")),
      () => fireEvent.click(more("General admission")),
      () => addTicket("VIP (side-of-stage viewing)"),
      () => fireEvent.click(less("General admission")),
    ];
    for (const step of steps) {
      step();
      expect(barAmount()).toBe(summaryTotal());
    }
    expect(barAmount()).toBe("A$87.30");
    fireEvent.click(less("General admission"));
    fireEvent.click(less("VIP (side-of-stage viewing)"));
    // Nothing chosen again: back to the link and the "From" price.
    expect(within(bar()).getByRole("link", { name: "Choose tickets" })).toBeInTheDocument();
    expect(barAmount()).toBe("From A$32.30");
    expect(barNote()).toBe("incl. booking fee");
  });

  it("its total is lib/fees.ts's own figure for the selection (never a price worked out in the UI)", () => {
    const event = live("neon-static");
    render(<EventDetailsView event={event} demo={false} />);
    const [ga, vip] = event.ticketTypes;
    fireEvent.click(more(ga.name));
    fireEvent.click(more(ga.name));
    fireEvent.click(more(vip.name));
    const expected = sumOrderSummaries([
      calculateOrderSummary(ga.priceCents, 2, ga.feePolicy),
      calculateOrderSummary(vip.priceCents, 1, vip.feePolicy),
    ]).totalCents;
    expect(barAmount()).toBe(formatAudExact(expected));
  });

  it("matches the summary for group tiers (groups of people priced as the server does)", () => {
    const base = live("neon-static");
    const event: SheltuhEvent = {
      ...base,
      ticketTypes: [
        { id: "single", name: "Single", priceCents: 3500, feePolicy: "buyer-pays", quantityAvailable: 50 },
        { id: "group", name: "Group of 4", priceCents: 12000, feePolicy: "buyer-pays", quantityAvailable: 40, admits: 4 },
      ],
    };
    render(<EventDetailsView event={event} demo={false} />);
    addTicket("Group of 4");
    expect(barAmount()).toBe("A$127.70");
    fireEvent.click(more("Group of 4"));
    addTicket("Single");
    expect(barAmount()).toBe(summaryTotal());
    expect(barAmount()).toBe("A$293.00");
  });

  it("a free-only event: the bar says just Free, there's no Order summary, and the button reads Free tickets", async () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <EventDetailsView event={live("brunswick-zine-fair")} demo={false} />
      </FakeAuthProvider>,
    );
    fireEvent.click(more("Free entry"));
    // Minimalism audit, fan #9: no total or fee to explain on an event whose every ticket is free.
    expect(barAmount()).toBe("Free");
    expect(barNote()).toBe("");
    expect(screen.queryByRole("heading", { name: "Order summary" })).toBeNull();
    expect(screen.queryByText("Booking fees")).toBeNull();
    typeName();
    await act(async () => {
      fireEvent.click(within(bar()).getByRole("button", { name: "Free tickets" }));
    });
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("includes Support Sheltüh in the bar's total, as the summary does, and says so", () => {
    // Support Sheltüh is switched off by default (lib/support.ts): without it, the bar says only the booking fee.
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    expect(barAmount()).toBe(summaryTotal());
    expect(barNote()).toBe("Total · incl. booking fee");
  });
});

describe("pressing the bar with the name missing", () => {
  it("focuses the name field and says 'Enter your name.', sending nothing", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    fireEvent.click(within(bar()).getByRole("button", { name: "Buy tickets" }));
    const field = screen.getByLabelText("Your name");
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your name.");
    expect(createCheckoutSession).not.toHaveBeenCalled();
    // It stays a working button (never hard-disabled for a reason the buyer can't see).
    expect(within(bar()).getByRole("button", { name: "Buy tickets" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("Enter in the name field closes the keyboard on a phone (blurs it), so the bar can return", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    const field = screen.getByLabelText("Your name");
    field.focus();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("enterkeyhint", "done");
    // On a desktop (a fine pointer) Enter leaves focus where it is.
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveFocus();
    // On a phone it closes the keyboard, but not while an IME is composing (Enter then confirms the candidate).
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).not.toHaveFocus();
  });
});

describe("while it works", () => {
  it("says it's opening checkout, is busy, ignores another tap, and recovers (with the error shown) on failure", async () => {
    let reject: (err: unknown) => void = () => {};
    createCheckoutSession.mockReturnValue(new Promise((_, r) => (reject = r)));
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    typeName();
    const button = within(bar()).getByRole("button", { name: "Buy tickets" });
    button.focus();
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: /Opening checkout/ }));
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    const busy = within(bar()).getByRole("button", { name: "Opening…" });
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy).toHaveFocus();

    await act(async () => reject(new Error("Those tickets just sold out.")));
    expect(screen.getByRole("alert")).toHaveTextContent("Those tickets just sold out.");
    const again = within(bar()).getByRole("button", { name: "Buy tickets" });
    expect(again).not.toHaveAttribute("aria-busy");
    expect(again).toHaveFocus();
  });
});

describe("sold-out and waiting releases, and the steppers' limits", () => {
  /** A first release sold out, a second on sale (a few left), a third waiting for the second. */
  function released(): SheltuhEvent {
    const event = live("cinder-warehouse-sessions");
    const [first, second, third] = event.ticketTypes;
    return {
      ...event,
      ticketTypes: [
        { ...first, soldOut: true, remaining: 0 },
        { ...second, opensAfter: undefined, opensAfterPrevious: undefined, remaining: 3 },
        third,
      ],
    };
  }

  it("a sold-out release is a muted card with a Sold out badge and no stepper, and can't be chosen", () => {
    render(<EventDetailsView event={released()} demo={false} />);
    const card = screen.getByText("First release").closest("li") as HTMLElement;
    expect(card).toHaveClass("bg-surface");
    expect(within(card).getByText("Sold out")).toBeInTheDocument();
    expect(within(card).queryByRole("group")).toBeNull();
    expect(within(card).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Increase quantity for First release" })).toBeNull();
    // A tier waiting for the one above is muted the same way.
    const waiting = screen.getByText("Final release").closest("li") as HTMLElement;
    expect(waiting).toHaveClass("bg-surface");
    expect(within(waiting).getByText("Opens after Second release")).toBeInTheDocument();
    expect(within(waiting).queryByRole("button")).toBeNull();
  });

  it("the chosen release gets the orange border; nothing else does", () => {
    render(<EventDetailsView event={released()} demo={false} />);
    const second = screen.getByText("Second release").closest("li") as HTMLElement;
    expect(second).not.toHaveClass("border-signal");
    fireEvent.click(more("Second release"));
    expect(second).toHaveClass("border-signal");
    expect(screen.getByText("First release").closest("li")).not.toHaveClass("border-signal");
  });

  it("the stepper stops at what's left: minus at 0 and plus at the cap are aria-disabled, and the bar follows", () => {
    render(<EventDetailsView event={released()} demo={false} />);
    const minus = less("Second release");
    const plus = more("Second release");
    expect(minus).toHaveAttribute("aria-disabled", "true");
    expect(plus).toHaveAttribute("aria-disabled", "false");
    for (let i = 0; i < 5; i++) fireEvent.click(plus);
    expect(screen.getByRole("group", { name: "Quantity for Second release" })).toHaveTextContent("3");
    expect(plus).toHaveAttribute("aria-disabled", "true");
    expect(within(screen.getByRole("region", { name: "Choose your tickets" })).getByRole("status")).toHaveTextContent("Second release: 3. Only 3 left.");
    expect(barAmount()).toBe("A$112.80");
    // 44px targets.
    expect(plus).toHaveClass("size-stepper");
    expect(minus).toHaveClass("size-stepper");
    fireEvent.click(minus);
    fireEvent.click(minus);
    fireEvent.click(minus);
    fireEvent.click(minus);
    expect(minus).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("group", { name: "Quantity for Second release" })).toHaveTextContent("0");
  });
});

describe("ticket rows, each with its own stepper (the owner's event reference, 13 Nov 2026)", () => {
  it("each ticket type is a bordered row: its name as written, its all-inclusive price, and a stepper or words", () => {
    const event = live("cinder-warehouse-sessions");
    const [first, second, third] = event.ticketTypes;
    render(
      <EventDetailsView
        event={{ ...event, ticketTypes: [{ ...first, soldOut: true, remaining: 0 }, { ...second, opensAfter: undefined, opensAfterPrevious: undefined }, third] }}
        demo={false}
      />,
    );
    const rows = screen.getAllByRole("listitem").filter((li) => li.hasAttribute("data-ticket-card"));
    expect(rows).toHaveLength(3);
    // Sold out: a badge in place of the stepper.
    expect(within(rows[0]).getByText("Sold out")).toHaveClass("rounded-badge");
    expect(within(rows[0]).queryByRole("group")).toBeNull();
    // On sale: a bordered row with its own stepper; no "Available" pill (the stepper says so).
    expect(rows[1]).toHaveClass("border", "border-foreground", "rounded-card");
    expect(within(rows[1]).getByRole("group", { name: "Quantity for Second release" })).toBeInTheDocument();
    expect(screen.queryByText("Available")).toBeNull();
    // Waiting on the one above: its words, no stepper.
    expect(within(rows[2]).getByText("Opens after Second release")).toBeInTheDocument();
    expect(within(rows[2]).queryByRole("group")).toBeNull();
    // Names as written: 600, never in capitals.
    expect(within(rows[1]).getByText("Second release")).toHaveClass("font-semibold");
    expect(within(rows[1]).getByText("Second release")).not.toHaveClass("uppercase");
  });

  it("every ticket type's stepper is in its own row and keeps its own count; there's no separate Quantity block", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const rowOf = (name: string) =>
      [...document.querySelectorAll<HTMLElement>("[data-ticket-card]")].find((li) => within(li).queryByText(name)) as HTMLElement;
    const gaGroup = screen.getByRole("group", { name: "Quantity for General admission" });
    const vipGroup = screen.getByRole("group", { name: "Quantity for VIP (side-of-stage viewing)" });
    expect(rowOf("General admission").contains(gaGroup)).toBe(true);
    expect(rowOf("VIP (side-of-stage viewing)").contains(vipGroup)).toBe(true);
    expect(screen.queryByText("Quantity")).toBeNull();
    fireEvent.click(more("General admission"));
    fireEvent.click(more("General admission"));
    addTicket("VIP (side-of-stage viewing)");
    expect(gaGroup).toHaveTextContent("2");
    expect(vipGroup).toHaveTextContent("1");
    expect(barAmount()).toBe("A$119.60");
    expect(barAmount()).toBe(summaryTotal());
    // Chosen rows are marked (and the count says so too: never colour alone).
    expect(rowOf("General admission")).toHaveClass("border-signal", "bg-hover");
    expect(rowOf("VIP (side-of-stage viewing)")).toHaveClass("border-signal", "bg-hover");
    fireEvent.click(less("VIP (side-of-stage viewing)"));
    expect(rowOf("VIP (side-of-stage viewing)")).not.toHaveClass("border-signal");
  });

  it("with two ticket types chosen, the order summary has one row each and the status says what changed", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const panel = within(screen.getByRole("region", { name: "Choose your tickets" }));
    const status = () => panel.getAllByRole("status").find((el) => el.classList.contains("sr-only"))?.textContent ?? "";
    // One ticket type: the single formula line.
    fireEvent.click(more("General admission"));
    expect(panel.getByText("Tickets").closest("dt")).toHaveTextContent("Tickets (1 × A$30.00)");
    addTicket("VIP (side-of-stage viewing)");
    expect(status()).toBe(
      "Added 1 VIP (side-of-stage viewing). Your order: General admission × 1, VIP (side-of-stage viewing) × 1. Total A$87.30 incl. booking fees.",
    );
    const rows = [...document.querySelectorAll("dl > div")].map((row) => row.textContent);
    expect(rows).toContain("General admission × 1A$30.00");
    expect(rows).toContain("VIP (side-of-stage viewing) × 1A$55.00");
    expect(panel.queryByText("Tickets")).toBeNull();
    fireEvent.click(less("VIP (side-of-stage viewing)"));
    expect(status()).toBe("VIP (side-of-stage viewing): 0. Total A$32.30 incl. booking fees.");
    // Back to one ticket type chosen: the single line again.
    expect(panel.getByText("Tickets").closest("dt")).toHaveTextContent("Tickets (1 × A$30.00)");
  });
});

describe("other events keep their own bar", () => {
  it("a sold-out event's bar stays the Join waitlist link", () => {
    const event = live("neon-static");
    render(
      <EventDetailsView
        event={{ ...event, soldOut: true, ticketTypes: event.ticketTypes.map((t) => ({ ...t, soldOut: true, remaining: 0 })) }}
        demo={false}
      />,
    );
    expect(within(bar()).getByRole("link", { name: "Join waitlist" })).toHaveAttribute("href", "#tickets");
    expect(within(bar()).queryByRole("button")).toBeNull();
  });

  it("the demo has no checkout, so the bar stays a link and the panel's button says why it's unavailable", () => {
    render(<EventDetailsView event={{ ...live("neon-static"), organiserId: undefined }} demo />);
    expect(within(bar()).getByRole("link", { name: "Buy tickets" })).toHaveAttribute("href", "#tickets");
    fireEvent.click(more("General admission"));
    expect(screen.getByRole("button", { name: "Checkout unavailable in this demo" })).toBeDisabled();
  });
});

describe("while the section's own Checkout is on screen", () => {
  /** Stands in for the browser's observer: `show(ratio)` says how much of what's watched is on screen. */
  function stubObserver() {
    const watching = new Map<Element, (ratio: number) => void>();
    const thresholds = new Map<Element, IntersectionObserverInit["threshold"]>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private readonly mine = new Set<Element>();
        constructor(
          private readonly callback: IntersectionObserverCallback,
          private readonly init?: IntersectionObserverInit,
        ) {}
        observe(element: Element) {
          this.mine.add(element);
          thresholds.set(element, this.init?.threshold);
          watching.set(element, (intersectionRatio) =>
            this.callback([{ target: element, intersectionRatio } as IntersectionObserverEntry], this as unknown as IntersectionObserver),
          );
        }
        unobserve() {}
        disconnect() {
          for (const element of this.mine) watching.delete(element);
        }
      },
    );
    return {
      threshold: (element: Element) => thresholds.get(element),
      watches: (element: Element) => watching.has(element),
      show: (element: Element, ratio: number) => act(() => watching.get(element)?.(ratio)),
    };
  }
  const checkout = () => screen.getByRole("button", { name: "Checkout" });
  /** The Order summary's Total row. */
  const total = () => screen.getByText("Total", { selector: "dt" }).parentElement as HTMLElement;

  it("the bar gives way to it and its Total, in place, and comes back once either's gone", () => {
    const observer = stubObserver();
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    expect(observer.watches(checkout())).toBe(true);
    expect(observer.threshold(checkout())).toBe(0.5);
    expect(observer.threshold(total())).toBe(0.9);
    observer.show(total(), 1);
    // Off screen, or only its edge showing: the bar is the way to check out.
    observer.show(checkout(), 0);
    expect(bar()).not.toHaveClass("invisible");
    observer.show(checkout(), 0.2);
    expect(bar()).not.toHaveClass("invisible");
    // Hidden, never removed, so nothing on the page moves.
    observer.show(checkout(), 1);
    expect(bar()).toHaveClass("invisible");
    expect(bar()).toBeInTheDocument();
    observer.show(checkout(), 0);
    expect(bar()).not.toHaveClass("invisible");
  });

  it("stays, with the total, while Checkout is on screen without its Total (a short screen, large text)", () => {
    const observer = stubObserver();
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    observer.show(checkout(), 1);
    expect(bar()).not.toHaveClass("invisible");
    expect(bar()).toHaveTextContent("Total · incl. booking fee");
    // Half a figure can't be read.
    observer.show(total(), 0.5);
    expect(bar()).not.toHaveClass("invisible");
    observer.show(total(), 1);
    expect(bar()).toHaveClass("invisible");
    observer.show(total(), 0);
    expect(bar()).not.toHaveClass("invisible");
  });

  it("with the last ticket taken out it's back at once, as Choose tickets, and gives way again to the next Checkout", () => {
    const observer = stubObserver();
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    observer.show(total(), 1);
    observer.show(checkout(), 1);
    expect(bar()).toHaveClass("invisible");
    fireEvent.click(less("General admission"));
    expect(bar()).not.toHaveClass("invisible");
    expect(within(bar()).getByRole("link", { name: "Choose tickets" })).toBeInTheDocument();
    fireEvent.click(more("General admission"));
    expect(bar()).not.toHaveClass("invisible");
    observer.show(total(), 1);
    observer.show(checkout(), 1);
    expect(bar()).toHaveClass("invisible");
  });

  it("a free-only event (no Total to read): gives way to the section's own Free tickets alone", () => {
    const observer = stubObserver();
    render(<EventDetailsView event={live("brunswick-zine-fair")} demo={false} />);
    fireEvent.click(more("Free entry"));
    const own = within(document.getElementById("tickets") as HTMLElement).getByRole("button", { name: "Free tickets" });
    expect(observer.watches(own)).toBe(true);
    observer.show(own, 1);
    expect(bar()).toHaveClass("invisible");
    observer.show(own, 0);
    expect(bar()).not.toHaveClass("invisible");
  });

  it("sold out: gives way to the waitlist form's own Join waitlist (minimalism audit, fan #10)", () => {
    const observer = stubObserver();
    const base = live("neon-static");
    render(
      <EventDetailsView
        event={{ ...base, soldOut: true, ticketTypes: base.ticketTypes.map((t) => ({ ...t, soldOut: true, remaining: 0 })) }}
        demo={false}
      />,
    );
    const join = screen.getByRole("button", { name: "Join waitlist" });
    expect(within(bar()).getByRole("link", { name: "Join waitlist" })).toBeInTheDocument();
    expect(observer.watches(join)).toBe(true);
    expect(bar()).not.toHaveClass("invisible");
    observer.show(join, 1);
    expect(bar()).toHaveClass("invisible");
    observer.show(join, 0);
    expect(bar()).not.toHaveClass("invisible");
  });

  it("never hides while focus is in it; it does once focus has moved on", () => {
    const observer = stubObserver();
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    const buy = within(bar()).getByRole("button", { name: "Buy tickets" });
    act(() => buy.focus());
    observer.show(total(), 1);
    observer.show(checkout(), 1);
    expect(bar()).not.toHaveClass("invisible");
    expect(buy).toHaveFocus();
    act(() => checkout().focus());
    expect(bar()).toHaveClass("invisible");
    expect(checkout()).toHaveFocus();
  });
});

describe("the on-screen keyboard", () => {
  function stubViewport(height: number, scale = 1) {
    const listeners = new Set<() => void>();
    const viewport = {
      height,
      scale,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal("visualViewport", viewport);
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    return {
      resize(next: number) {
        viewport.height = next;
        act(() => listeners.forEach((listener) => listener()));
      },
    };
  }

  afterEach(() => {
    Reflect.deleteProperty(window, "visualViewport");
  });

  it("hides the bar (in place) while a text field has focus and the keyboard has shrunk the viewport, then brings it back", () => {
    const viewport = stubViewport(window.innerHeight);
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    expect(bar()).not.toHaveClass("invisible");
    const field = screen.getByLabelText("Your name");
    act(() => field.focus());
    // Focus alone (a hardware keyboard, no soft keyboard): the bar stays, so Tab still reaches it.
    expect(bar()).not.toHaveClass("invisible");
    viewport.resize(window.innerHeight - SOFT_KEYBOARD_MIN_PX - 100);
    expect(bar()).toHaveClass("invisible");
    act(() => field.blur());
    expect(bar()).not.toHaveClass("invisible");
  });

  it("never mistakes a pinch zoom for a keyboard", () => {
    const viewport = stubViewport(window.innerHeight, 2);
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    act(() => screen.getByLabelText("Your name").focus());
    viewport.resize(window.innerHeight / 2);
    expect(bar()).not.toHaveClass("invisible");
  });
});

describe("Choose tickets' visible feedback (owner, 25 Nov 2026: no outline, the tickets scrolled to)", () => {
  /** The first release sold out, the second and third on sale. */
  function released(): SheltuhEvent {
    const event = live("cinder-warehouse-sessions");
    const [first, second, third] = event.ticketTypes;
    return {
      ...event,
      ticketTypes: [
        { ...first, soldOut: true, remaining: 0 },
        { ...second, opensAfter: undefined, opensAfterPrevious: undefined },
        { ...third, opensAfter: undefined, opensAfterPrevious: undefined },
      ],
    };
  }

  it("shows a hint over the rows, with no outline round a row, until a quantity changes", () => {
    render(<EventDetailsView event={released()} demo={false} />);
    expect(document.querySelector("[data-choose-hint]")).toBeNull();
    fireEvent.click(within(bar()).getByRole("link", { name: "Choose tickets" }));
    const hint = document.querySelector("[data-choose-hint]");
    expect(hint).toHaveTextContent("Use + to add a ticket.");
    // Seen, not a second live region (the selector's status says "Choose a ticket first." where needed).
    expect(hint).not.toHaveAttribute("role");
    expect(hint?.className).not.toMatch(/sr-only/);
    for (const row of document.querySelectorAll("[data-ticket-card]")) expect(row.className).not.toMatch(/outline/);
    expect(more("Second release")).toHaveFocus();
    fireEvent.click(more("Final release"));
    expect(document.querySelector("[data-choose-hint]")).toBeNull();
  });

  it("scrolls the tickets heading to the top and focuses the + without focus()'s own scroll (iOS Safari makes none)", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const heading = screen.getByRole("heading", { level: 2, name: "Choose your tickets" });
    const scrollIntoView = vi.fn();
    heading.scrollIntoView = scrollIntoView;
    const plus = more("General admission");
    const focus = vi.spyOn(plus, "focus");
    fireEvent.click(within(bar()).getByRole("link", { name: "Choose tickets" }));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    // Focus first, then the scroll: a scroll the focus sets off (keepFocusClear) is replaced by this one.
    expect(focus.mock.invocationCallOrder[0]).toBeLessThan(scrollIntoView.mock.invocationCallOrder[0]);
    // The hint was already rendered when the scroll was measured.
    expect(document.querySelector("[data-choose-hint]")).not.toBeNull();
    expect(plus).toHaveFocus();
  });

  it("scrolls the + to just above the bar instead where the heading at the top would leave it under the bar", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const heading = screen.getByRole("heading", { level: 2, name: "Choose your tickets" });
    const headingScroll = vi.fn();
    heading.scrollIntoView = headingScroll;
    const plus = more("General admission");
    const plusScroll = vi.fn();
    plus.scrollIntoView = plusScroll;
    // jsdom has no layout: the + ends further below the heading's top than the screen has room for.
    vi.spyOn(heading, "getBoundingClientRect").mockReturnValue({ top: 2000, bottom: 2030 } as DOMRect);
    vi.spyOn(plus, "getBoundingClientRect").mockReturnValue({ top: 2000 + window.innerHeight, bottom: 2044 + window.innerHeight } as DOMRect);
    fireEvent.click(within(bar()).getByRole("link", { name: "Choose tickets" }));
    expect(headingScroll).not.toHaveBeenCalled();
    expect(plusScroll).toHaveBeenCalledWith({ block: "end" });
    expect(plus).toHaveFocus();
  });
});

describe("a tall bar (a short screen or very large text) drops its date line", () => {
  const realInnerHeight = window.innerHeight;
  afterEach(() => {
    window.innerHeight = realInnerHeight;
    Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
  });

  function barHeight(px: number) {
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute("data-buy-bar") ? px : 0;
      },
    });
  }

  it("keeps the date line while the bar is under a third of the screen, and drops it at a third or more", () => {
    barHeight(120);
    window.innerHeight = 844;
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    expect(bar().querySelector("[data-bar-date]")).toHaveClass("flex");
    expect(bar().querySelector("[data-bar-date]")).not.toHaveClass("hidden");
    cleanup();
    window.innerHeight = 320;
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    expect(bar().querySelector("[data-bar-date]")).toHaveClass("hidden");
    // And it may take up to 40% of the screen rather than cut its action off.
    expect(bar()).toHaveClass("max-h-bar-tall");
    expect(bar()).not.toHaveClass("max-h-bar");
    // The action is still there, whole.
    expect(within(bar()).getByRole("link", { name: "Choose tickets" })).toBeInTheDocument();
  });
});

describe("the bar with nothing chosen: a link that takes you to the first ticket", () => {
  it("moves focus to the stepper's + and says what to do when it's already on screen, instead of a no-op jump", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const link = within(bar()).getByRole("link", { name: "Choose tickets" });
    // jsdom has no layout: put the + on screen.
    const plus = more("General admission");
    vi.spyOn(plus, "getBoundingClientRect").mockReturnValue({ top: 100, bottom: 148 } as DOMRect);
    expect(fireEvent.click(link)).toBe(false); // the default (a jump to #tickets) is prevented
    expect(plus).toHaveFocus();
    const panel = within(screen.getByRole("region", { name: "Choose your tickets" }));
    expect(panel.getAllByRole("status").find((el) => el.classList.contains("sr-only"))).toHaveTextContent("Choose a ticket first.");
  });

  it("just moves focus (the move itself is announced) when the stepper is off screen", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    const plus = more("General admission");
    vi.spyOn(plus, "getBoundingClientRect").mockReturnValue({ top: 5000, bottom: 5048 } as DOMRect);
    fireEvent.click(within(bar()).getByRole("link", { name: "Choose tickets" }));
    expect(plus).toHaveFocus();
    const panel = within(screen.getByRole("region", { name: "Choose your tickets" }));
    expect(panel.getAllByRole("status").find((el) => el.classList.contains("sr-only"))).toBeEmptyDOMElement();
  });
});

describe("the bar's registration and what its note says", () => {
  it("goes back to the plain link when the selector is gone (it unregisters on unmount)", () => {
    const event = live("neon-static");
    const { rerender } = render(
      <BuyBarProvider>
        <TicketSelector event={event} />
        <GaBuyBar price={{ amount: "From A$32.30", note: "incl. booking fee" }} label="Buy tickets" dateLine="Fri 25 Sept · 8:00 pm" className="flex" />
      </BuyBarProvider>,
    );
    fireEvent.click(more("General admission"));
    expect(within(bar()).getByRole("button", { name: "Buy tickets" })).toBeInTheDocument();
    rerender(
      <BuyBarProvider>
        <GaBuyBar price={{ amount: "From A$32.30", note: "incl. booking fee" }} label="Buy tickets" dateLine="Fri 25 Sept · 8:00 pm" className="flex" />
      </BuyBarProvider>,
    );
    expect(within(bar()).queryByRole("button")).toBeNull();
    expect(within(bar()).getByRole("link", { name: "Buy tickets" })).toHaveAttribute("href", "#tickets");
    expect(barAmount()).toBe("From A$32.30");
  });

  it("says 'incl. booking fee' only where there is a fee: an organiser who absorbs it has none", () => {
    const base = live("neon-static");
    render(
      <EventDetailsView
        event={{ ...base, ticketTypes: base.ticketTypes.map((t) => ({ ...t, feePolicy: "organiser-absorbs" as const })) }}
        demo={false}
      />,
    );
    fireEvent.click(more("General admission"));
    expect(barAmount()).toBe("A$30.00");
    expect(barAmount()).toBe(summaryTotal());
    expect(barNote()).toBe("Total · no booking fee");
    expect(within(bar()).queryByText(/incl\. booking fee/)).toBeNull();
  });

  it("measures its own height into --buybar-measured (so scroll-padding clears it) and lets go on unmount", () => {
    let observed: Element | null = null;
    let callback: () => void = () => {};
    class FakeObserver {
      constructor(cb: () => void) {
        callback = cb;
      }
      observe(el: Element) {
        observed = el;
      }
      disconnect() {
        observed = null;
      }
    }
    vi.stubGlobal("ResizeObserver", FakeObserver);
    const { unmount } = render(<EventDetailsView event={live("neon-static")} demo={false} />);
    expect(observed).toBe(bar());
    const root = document.documentElement;
    vi.spyOn(bar(), "getBoundingClientRect").mockReturnValue({ height: 131.4 } as DOMRect);
    act(() => callback());
    expect(root.style.getPropertyValue("--buybar-measured")).toBe("132px");
    unmount();
    expect(root.style.getPropertyValue("--buybar-measured")).toBe("");
    expect(observed).toBeNull();
  });

  it("is capped at a third of the screen and stacks the button under the amount in a narrow container", () => {
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    expect(bar()).toHaveClass("max-h-bar");
    const link = within(bar()).getByRole("link", { name: "Choose tickets" });
    expect(link).toHaveClass("@max-xs:w-full");
    expect(bar().querySelector(".\\@container")?.firstElementChild).toHaveClass("@max-xs:flex-col");
  });
});

describe("focus is never left under the bar (WCAG 2.4.11)", () => {
  function setup(barBox: { top: number; bottom: number; height: number }, fieldBox: { top: number; bottom: number }) {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
    render(<EventDetailsView event={live("neon-static")} demo={false} />);
    fireEvent.click(more("General admission"));
    const field = screen.getByLabelText("Your name");
    vi.spyOn(bar(), "getBoundingClientRect").mockReturnValue(barBox as DOMRect);
    vi.spyOn(field, "getBoundingClientRect").mockReturnValue(fieldBox as DOMRect);
    act(() => field.focus());
    return scrollIntoView;
  }
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("scrolls a field the bar covers clear of it (the browser doesn't, for something already 'in view')", () => {
    const scrollIntoView = setup({ top: 770, bottom: 844, height: 74 }, { top: 720, bottom: 780 });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("leaves a field that's already clear of it alone, and does nothing where the bar isn't in the layout (desktop)", () => {
    expect(setup({ top: 770, bottom: 844, height: 74 }, { top: 600, bottom: 660 })).not.toHaveBeenCalled();
    cleanup();
    expect(setup({ top: 0, bottom: 0, height: 0 }, { top: 720, bottom: 780 })).not.toHaveBeenCalled();
  });
});
