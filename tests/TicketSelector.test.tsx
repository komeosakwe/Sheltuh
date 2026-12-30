// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TicketSelector from "@/components/TicketSelector";
import { TICKETS_HEADING_ID } from "@/components/checkout/BuyBar";
import { ApiError } from "@/lib/api/client";
import { describeBookingFeeNote } from "@/lib/fees";
import { sampleEvents } from "@/lib/sample-events";
import { takeSharePrompt } from "@/lib/share-prompt";
import { setTrackingRef } from "@/lib/tracking-ref";
import type { SheltuhEvent } from "@/lib/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { TEST_BUYER_EMAIL, typeName } from "./test-utils/buyerName";
import { priceLine, addTicket } from "./test-utils/ticketCards";

// Live mode: checkout is only offered when the API is configured.
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const track = vi.fn();
const rememberCheckoutStarted = vi.fn();
vi.mock("@/lib/analytics", () => ({
  track: (...args: unknown[]) => track(...args),
  rememberCheckoutStarted: (...args: unknown[]) => rememberCheckoutStarted(...args),
}));
const createCheckoutSession = vi.fn();
vi.mock("@/lib/api/orders", () => ({
  createCheckoutSession: (...args: unknown[]) => createCheckoutSession(...args),
}));
// Back from the payment page releases the held tickets through the cancel route (lib/seating/pending-checkout.ts).
const cancelPendingOrder = vi.fn();
vi.mock("@/lib/api/seating", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/seating")>()),
  cancelPendingOrder: (...args: unknown[]) => cancelPendingOrder(...args),
}));

afterEach(() => {
  cleanup();
  track.mockReset();
  rememberCheckoutStarted.mockReset();
  createCheckoutSession.mockReset();
  cancelPendingOrder.mockReset();
  window.sessionStorage.clear();
});

function findEvent(slug: string): SheltuhEvent {
  const event = sampleEvents.find((e) => e.slug === slug);
  if (!event) throw new Error(`Fixture event not found: ${slug}`);
  return event;
}

/** Sample events have no organiser; a live event always does. */
function live(slug: string): SheltuhEvent {
  return { ...findEvent(slug), organiserId: "org-1" };
}

describe("TicketSelector (live)", () => {
  it("offers a 48px (btn-lg) Checkout once a ticket is chosen", () => {
    render(<TicketSelector event={live("neon-static")} />);
    expect(screen.queryByRole("button", { name: "Checkout" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const checkout = screen.getByRole("button", { name: "Checkout" });
    expect(checkout).toHaveClass("btn-lg");
    expect(checkout).toBeEnabled();
  });

  it("keeps its Checkout on every screen when there is no phone buy bar around it", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(screen.getByRole("button", { name: "Checkout" }).className).not.toMatch(/hidden/);
  });

  it("Checkout is described by the total, as the bar's button is", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(screen.getByRole("button", { name: "Checkout" })).toHaveAccessibleDescription("Total A$32.30");
  });

  it("says what the Tickets line is made of for one tier: quantity × face price", () => {
    render(<TicketSelector event={live("neon-static")} />);
    expect(screen.queryByText(/×/)).toBeNull();
    const more = screen.getByRole("button", { name: "Increase quantity for General admission" });
    fireEvent.click(more);
    fireEvent.click(more);
    expect(screen.getByText("Tickets").closest("dt")).toHaveTextContent("Tickets (2 × A$30.00)");
    expect(screen.getByText("Tickets").nextElementSibling).toHaveTextContent("A$60.00");
  });

  it("shows each ticket's all-inclusive price", () => {
    render(<TicketSelector event={live("neon-static")} />);
    expect(screen.getByText(priceLine("A$32.30 incl. booking fee"))).toBeInTheDocument();
    expect(screen.getByText(priceLine("A$55 incl. booking fee"))).toBeInTheDocument();
  });

  it("free orders ask for an email (16px, 48px field) and announce a bad one", () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    const email = screen.getByLabelText("Email for your tickets");
    expect(email).toHaveClass("min-h-12", "text-base");
    fireEvent.change(email, { target: { value: "not-an-email" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the email address to send your tickets to.");
    expect(email).toHaveAttribute("aria-invalid", "true");
    // The error and the details notice describe the field (a guest has no hint: nothing about an account).
    expect(email).toHaveAccessibleDescription(
      "Enter the email address to send your tickets to. Your name and email are shared with the organiser of this event.",
    );
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });
});

describe("TicketSelector: usage analytics", () => {
  it("checkout_started is sent once, with counts and flags only, when a free booking is accepted", async () => {
    createCheckoutSession.mockResolvedValue({ status: "confirmation_sent", expiresInHours: 24 });
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    const more = screen.getByRole("button", { name: "Increase quantity for Free entry" });
    fireEvent.click(more);
    fireEvent.click(more);
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    await screen.findByRole("heading", { name: "Check your inbox" });
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith("checkout_started", {
      event_slug: "brunswick-zine-fair",
      ticket_count: 2,
      has_support: false,
      free: true,
    });
    expect(JSON.stringify(track.mock.calls)).not.toContain("fan@example.com");
    // No payment page was opened: nothing to remember for the success page.
    expect(rememberCheckoutStarted).not.toHaveBeenCalled();
  });

  it("a paid checkout is noted for the success page, with the order it leads to", async () => {
    const result = { url: "https://checkout.sheltuh.test/checkout/pay?order=ord_1", orderId: "ord_1" };
    createCheckoutSession.mockResolvedValue(result);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(track).toHaveBeenCalledTimes(1));
    expect(track).toHaveBeenCalledWith("checkout_started", expect.objectContaining({ event_slug: "neon-static", ticket_count: 1, free: false }));
    expect(rememberCheckoutStarted).toHaveBeenCalledWith(result);
    // And its page opens on the share prompt.
    expect(takeSharePrompt("ord_1")).toBe(true);
    quiet.mockRestore();
  });

  it("nothing is sent when checkout is refused", async () => {
    createCheckoutSession.mockRejectedValue(new ApiError(409, "Those tickets just ran out."));
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    await screen.findByRole("alert");
    expect(track).not.toHaveBeenCalled();
    expect(rememberCheckoutStarted).not.toHaveBeenCalled();
  });
});

describe("TicketSelector (live, signed in)", () => {
  function renderSignedIn(slug: string) {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <TicketSelector event={live(slug)} />
      </FakeAuthProvider>,
    );
  }

  it("prefills a free order's email from the account and says why it matters for Who's Going", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    renderSignedIn("brunswick-zine-fair");
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    const email = screen.getByLabelText("Email for your tickets");
    expect(email).toHaveValue("mia@example.com");
    expect(email).toHaveAccessibleDescription(
      "Use your account email to join Who’s Going. Your name and email are shared with the organiser of this event.",
    );
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    // Signed in: a free order carries the account's token, so booking with
    // the account's own email issues the tickets straight away.
    expect(createCheckoutSession).toHaveBeenCalledWith(
      expect.any(String),
      [{ ticketTypeId: expect.any(String), quantity: 1 }],
      "mia@example.com",
      undefined,
      expect.any(Function),
      // No Support Sheltüh on a free order.
      undefined,
      "Alex Doe",
    );
  });

  it("offers a way out of the account for a paid order: Not you? Sign out (this browser only), said and with focus on the email", () => {
    const value = fakeAuthValue({ email: "mia@example.com" });
    render(
      <FakeAuthProvider value={value}>
        <TicketSelector event={live("neon-static")} />
      </FakeAuthProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const out = screen.getByRole("button", { name: "Not you? Sign out" });
    expect(out).toHaveClass("min-h-11");
    fireEvent.click(out);
    expect(value.signOut).toHaveBeenCalledWith("local");
    // The panel's one status says what happens next, and focus lands on the email field (not lost with the button).
    const status = screen.getAllByRole("status").find((el) => el.classList.contains("sr-only"));
    expect(status).toHaveTextContent("Signed out. Enter the email for your tickets.");
    expect(document.body.textContent).not.toMatch(/Stripe will ask/);
    expect(screen.getByLabelText("Email for your tickets")).toHaveFocus();
  });

  it("lets the buyer replace the prefilled email, including clearing it", () => {
    renderSignedIn("brunswick-zine-fair");
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    const email = screen.getByLabelText("Email for your tickets");
    fireEvent.change(email, { target: { value: "" } });
    expect(email).toHaveValue("");
    typeName("Alex Doe", null);
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the email address to send your tickets to.");
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it("books paid tickets with the account email, prefilled in the field before Checkout, and the account's token", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    renderSignedIn("neon-static");
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const email = screen.getByLabelText("Email for your tickets");
    expect(email).toHaveValue("mia@example.com");
    expect(screen.queryByText(/Booking as/)).toBeNull();
    const checkout = screen.getByRole("button", { name: "Checkout" });
    // The field is before the button, not after it.
    expect(email.compareDocumentPosition(checkout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    typeName();
    fireEvent.click(checkout);
    expect(createCheckoutSession).toHaveBeenCalledWith(
      expect.any(String),
      [{ ticketTypeId: expect.any(String), quantity: 1 }],
      "mia@example.com",
      undefined,
      // Signed in: a paid order is tied to the account too ("Been to").
      expect.any(Function),
      // Nothing pre-selected: no Support Sheltüh unless the buyer picks some.
      undefined,
      "Alex Doe",
    );
  });
});

describe("TicketSelector (live, no auth)", () => {
  it("leaves the email empty and doesn't mention an account email", () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    expect(screen.getByLabelText("Email for your tickets")).toHaveValue("");
    expect(screen.queryByText(/Booking as/)).toBeNull();
  });

  it("asks a signed-out paid order for its email too, and sends it trimmed (no account token)", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(screen.queryByText(/Booking as/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Not you? Sign out" })).toBeNull();
    const email = screen.getByLabelText("Email for your tickets");
    expect(email).toHaveValue("");
    typeName("Alex Doe", null);
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the email address to send your tickets to.");
    fireEvent.change(email, { target: { value: "  fan@example.com " } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.any(String), expect.any(Array), "fan@example.com", undefined, undefined, undefined, "Alex Doe");
  });
});

describe("TicketSelector (free tickets)", () => {
  /** A live event with two free ticket types, plenty of each. */
  function freeEvent(): SheltuhEvent {
    const base = live("brunswick-zine-fair");
    return {
      ...base,
      ticketTypes: [
        { ...base.ticketTypes[0], id: "free-a", name: "Free entry", priceCents: 0, quantityAvailable: 50 },
        { ...base.ticketTypes[0], id: "free-b", name: "Kids", priceCents: 0, quantityAvailable: 50 },
      ],
    };
  }

  /** A live event with a paid type and two free types. */
  function mixedEvent(): SheltuhEvent {
    const base = freeEvent();
    return {
      ...base,
      ticketTypes: [
        { ...base.ticketTypes[0], id: "paid", name: "Supporter", priceCents: 2000, quantityAvailable: 50 },
        ...base.ticketTypes,
      ],
    };
  }

  it("caps free tickets at 4 per booking in total, across free ticket types, and says so", () => {
    render(<TicketSelector event={freeEvent()} />);
    // A stepper per ticket type, each described by the shared free-ticket limit.
    const more = (name: string) => screen.getByRole("button", { name: `Increase quantity for ${name}` });
    // The count first ("Increase quantity for Free entry, 0"), then the limit.
    expect(more("Free entry")).toHaveAccessibleDescription("0 Up to 4 free tickets per booking.");
    expect(more("Kids")).toHaveAccessibleDescription("0 Up to 4 free tickets per booking.");
    for (let i = 0; i < 3; i++) fireEvent.click(more("Free entry"));
    expect(more("Free entry")).toHaveAttribute("aria-disabled", "false");
    expect(more("Kids")).toHaveAttribute("aria-disabled", "false");
    addTicket("Kids");
    // Four free tickets across both types: neither "+" adds another.
    expect(more("Kids")).toHaveAttribute("aria-disabled", "true");
    expect(more("Free entry")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(more("Free entry"));
    expect(screen.getByRole("group", { name: "Quantity for Free entry" })).toHaveTextContent("3");
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for Free entry" }));
    expect(more("Kids")).toHaveAttribute("aria-disabled", "false");
    expect(more("Free entry")).toHaveAttribute("aria-disabled", "false");
  });

  it("keeps focus on a stepper that reaches its limit, and a press there changes nothing", async () => {
    createCheckoutSession.mockRejectedValue(new ApiError(409, "Those tickets just ran out."));
    render(<TicketSelector event={freeEvent()} />);
    const more = screen.getByRole("button", { name: "Increase quantity for Free entry" });
    const fewer = screen.getByRole("button", { name: "Decrease quantity for Free entry" });
    // At 0, "−" is marked unavailable but stays focusable (not `disabled`).
    expect(fewer).toHaveAttribute("aria-disabled", "true");
    expect(fewer).not.toBeDisabled();
    fewer.focus();
    expect(fewer).toHaveFocus();

    more.focus();
    for (let i = 0; i < 4; i++) fireEvent.click(more);
    expect(more).toHaveAttribute("aria-disabled", "true");
    expect(more).not.toBeDisabled();
    expect(more).toHaveFocus();
    const group = screen.getByRole("group", { name: "Quantity for Free entry" });
    expect(group).toHaveTextContent("4");

    // A refusal on screen survives a press on the capped "+" (nothing changed).
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Those tickets just ran out.");
    fireEvent.click(more);
    expect(group).toHaveTextContent("4");
    expect(screen.getByRole("alert")).toHaveTextContent("Those tickets just ran out.");
    fireEvent.click(fewer);
    expect(group).toHaveTextContent("3");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("states the free-ticket limit before the tickets", () => {
    render(<TicketSelector event={freeEvent()} />);
    const limit = screen.getByText("Up to 4 free tickets per booking.");
    // Read before the tickets (said to screen readers; shown only once the limit is reached).
    const firstTicket = screen.getByText("Free entry").closest("li");
    if (!firstTicket) throw new Error("ticket row not rendered");
    expect(limit.compareDocumentPosition(firstTicket) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("applies the same free-ticket cap when paid tickets are in the booking too", () => {
    render(<TicketSelector event={mixedEvent()} />);
    const more = (name: string) => screen.getByRole("button", { name: `Increase quantity for ${name}` });
    // The paid type isn't limited by the free cap, and isn't described by it: only by its own limit.
    expect(more("Supporter")).toHaveAccessibleDescription("0 Up to 8 per booking.");
    for (let i = 0; i < 6; i++) fireEvent.click(more("Supporter"));
    // Two of each free type: the free cap is reached.
    addTicket("Free entry");
    addTicket("Free entry");
    addTicket("Kids");
    addTicket("Kids");
    expect(more("Kids")).toHaveAttribute("aria-disabled", "true");
    expect(more("Free entry")).toHaveAttribute("aria-disabled", "true");
    expect(more("Supporter")).toHaveAttribute("aria-disabled", "false");
    // Checkout (a paid order) still shows the free-ticket limit.
    expect(screen.getByRole("button", { name: "Checkout" })).toBeEnabled();
    expect(screen.getAllByText(/Up to 4 free tickets per booking/)[0]).toBeInTheDocument();
  });

  it("shows no free-ticket limit for an event without free tickets", () => {
    render(<TicketSelector event={live("neon-static")} />);
    expect(screen.queryByText(/free tickets per booking/)).toBeNull();
  });

  it("explains how free tickets are issued, without promising they're instant", () => {
    render(<TicketSelector event={freeEvent()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    expect(screen.getByText(/We’ll email a link to confirm your tickets/)).toBeInTheDocument();
    expect(screen.queryByText(/issued straight away|issued immediately/)).toBeNull();
  });

  it("says the server's reason in full when a booking has too many free tickets", async () => {
    createCheckoutSession.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { lineItems: "You can book up to 4 free tickets at a time." }),
    );
    render(<TicketSelector event={mixedEvent()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Supporter" }));
    addTicket("Free entry");
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You can book up to 4 free tickets at a time.");
    expect(alert).not.toHaveTextContent("highlighted");
    // Changing the selection clears the stale refusal.
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for Free entry" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts an email refusal on the email field", async () => {
    createCheckoutSession.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { buyerEmail: "That email can't receive tickets." }),
    );
    render(<TicketSelector event={freeEvent()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    const email = screen.getByLabelText("Email for your tickets");
    fireEvent.change(email, { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That email can't receive tickets.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(email).toHaveAttribute("aria-invalid", "true");
  });

  it("after a guest booking, says to check the inbox (focused, announced) and can start over", async () => {
    createCheckoutSession.mockResolvedValue({ status: "confirmation_sent", expiresInHours: 24 });
    render(<TicketSelector event={freeEvent()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));

    const heading = await screen.findByRole("heading", { name: "Check your inbox" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(
      screen.getAllByRole("status").find((s) => s.textContent?.startsWith("Link sent to fan@example.com.")),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Free tickets" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Use a different email" }));
    expect(screen.getByRole("button", { name: "Free tickets" })).toBeEnabled();
    expect(screen.queryByRole("heading", { name: "Check your inbox" })).toBeNull();
    // The button is gone: focus goes to the email field, ready to change it.
    const email = screen.getByLabelText("Email for your tickets");
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveValue("fan@example.com");
  });

  it("Use a different email once the tickets have gone (the event read again): focus goes to the tickets' heading, never nowhere", async () => {
    createCheckoutSession.mockResolvedValue({ status: "confirmation_sent", expiresInHours: 24 });
    const event = freeEvent();
    const view = (e: SheltuhEvent) => (
      <>
        <h2 id={TICKETS_HEADING_ID} tabIndex={-1}>
          Choose your tickets
        </h2>
        <TicketSelector event={e} />
      </>
    );
    const { rerender } = render(view(event));
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    await waitFor(async () => expect(await screen.findByRole("heading", { name: "Check your inbox" })).toHaveFocus());
    rerender(view({ ...event, ticketTypes: event.ticketTypes.map((t) => ({ ...t, soldOut: true, remaining: 0 })) }));
    const different = screen.getByRole("button", { name: "Use a different email" });
    act(() => different.focus());
    fireEvent.click(different);
    expect(screen.queryByLabelText("Email for your tickets")).toBeNull();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Choose your tickets" })).toHaveFocus());
  });

  it("shows the server's reason when a free booking is refused", async () => {
    createCheckoutSession.mockRejectedValue(new ApiError(409, "This email address already has them."));
    render(<TicketSelector event={freeEvent()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This email address already has them.");
  });
});

describe("TicketSelector (the ticket email's checks)", () => {
  it("a paid checkout refused for a mistyped domain: the error on the field, the server's suggestion, then it goes through", async () => {
    const message = "That email address looks mistyped. Check the part after the @.";
    createCheckoutSession
      .mockRejectedValueOnce(
        new ApiError(400, message, { buyerEmail: message }, { error: message, fieldErrors: { buyerEmail: message }, code: "email_typo", suggestion: "fan@gmail.com" }),
      )
      .mockReturnValueOnce(new Promise(() => {}));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const email = screen.getByLabelText("Email for your tickets");
    fireEvent.change(email, { target: { value: "fan@gmail.con" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    // Only the field's own alert: the panel doesn't repeat it.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await waitFor(() => expect(email).toHaveFocus());
    expect(screen.getByText(/Did you mean/)).toHaveTextContent("Did you mean fan@gmail.com?");
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    expect(email).toHaveValue("fan@gmail.com");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenLastCalledWith(expect.any(String), expect.any(Array), "fan@gmail.com", undefined, undefined, undefined, "Alex Doe");
  });

  it("a refusal that arrives after the buyer has edited the address isn't put on the new one", async () => {
    const message = "That email address looks mistyped. Check the part after the @.";
    let refuse!: (err: unknown) => void;
    createCheckoutSession.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const email = screen.getByLabelText("Email for your tickets");
    fireEvent.change(email, { target: { value: "mia@gmial.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    // While it's being sent, the buyer types someone else's address.
    fireEvent.change(email, { target: { value: "alex@example.com" } });
    refuse(new ApiError(400, message, { buyerEmail: message }, { error: message, fieldErrors: { buyerEmail: message }, code: "email_typo", suggestion: "mia@gmail.com" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Checkout" })).not.toHaveAttribute("aria-disabled", "true"));
    expect(screen.queryByText(/Did you mean/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(email).not.toHaveAttribute("aria-invalid");
    expect(email).toHaveValue("alex@example.com");
  });

  it("a refusal of the account's address isn't shown once the field holds another (a prefill change), and sign-out drops it", async () => {
    const message = "That email address looks mistyped. Check the part after the @.";
    const refusal = () =>
      new ApiError(400, message, { buyerEmail: message }, { error: message, fieldErrors: { buyerEmail: message }, code: "email_typo", suggestion: "mia@gmail.com" });
    let refuse!: (err: unknown) => void;
    createCheckoutSession.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
    const view = (email: string, status: "signed-in" | "signed-out" = "signed-in") => (
      <FakeAuthProvider value={fakeAuthValue({ email, status })}>
        <TicketSelector event={live("neon-static")} />
      </FakeAuthProvider>
    );
    const { rerender } = render(view("mia@gmial.com"));
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName("Alex Doe", null);
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    // The account's address changes (another tab, a refresh) while the checkout is out: no edit in this field.
    rerender(view("mia.t@example.com"));
    expect(screen.getByLabelText("Email for your tickets")).toHaveValue("mia.t@example.com");
    await act(async () => refuse(refusal()));
    expect(screen.queryByText(/Did you mean/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    // Unchanged, it's shown; then signing out empties the field and drops it.
    createCheckoutSession.mockRejectedValueOnce(refusal());
    rerender(view("mia@gmial.com"));
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(await screen.findByText(/Did you mean/)).toHaveTextContent("Did you mean mia@gmail.com?");
    fireEvent.click(screen.getByRole("button", { name: "Not you? Sign out" }));
    rerender(view("mia@gmial.com", "signed-out"));
    expect(screen.getByLabelText("Email for your tickets")).toHaveValue("");
    expect(screen.queryByText(/Did you mean/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
  });

  it("a hint for a likely typo shows once typing pauses (no need to leave the field), and never stops Checkout", async () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const email = screen.getByLabelText("Email for your tickets");
    email.focus();
    fireEvent.change(email, { target: { value: "fan@hotmial.com" } });
    expect(await screen.findByText(/Did you mean/)).toHaveTextContent("Did you mean fan@hotmail.com?");
    expect(email).toHaveFocus();
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledWith(expect.any(String), expect.any(Array), "fan@hotmial.com", undefined, undefined, undefined, "Alex Doe");
  });

  it("no longer says Stripe will ask for the email", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(document.body.textContent).not.toMatch(/Stripe will ask/);
    // Nor explains the next page (headed "Pay for your tickets"): minimalism audit, fan #14.
    expect(screen.queryByText(/via Stripe/)).toBeNull();
    expect(screen.getByRole("button", { name: "Checkout" })).toBeInTheDocument();
  });
});

describe("TicketSelector (tracking-link attribution)", () => {
  it("sends the tracking code remembered for this event, and only this event's", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    const event = live("neon-static");
    setTrackingRef(event.id, "abcd2345");
    setTrackingRef("some-other-event", "zzzz9999");
    render(<TicketSelector event={event} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledWith(event.id, expect.any(Array), TEST_BUYER_EMAIL, "abcd2345", undefined, undefined, "Alex Doe");
  });
});

describe("TicketSelector (demo)", () => {
  it("keeps checkout disabled and explains why", () => {
    render(<TicketSelector event={findEvent("neon-static")} />);
    // Nothing chosen: only that nothing here is real, with no button.
    expect(screen.queryByRole("button", { name: /Checkout/ })).toBeNull();
    expect(screen.getByText("Demo only. Nothing is charged or issued.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const button = screen.getByRole("button", { name: "Checkout unavailable in this demo" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
  });
});

describe("TicketSelector pricing (ACCC all-inclusive, brand-direction-one.md §6.8)", () => {
  it("shows each paid tier's all-inclusive total as the big price, with no per-ticket breakdown, before anything is chosen", () => {
    render(<TicketSelector event={live("neon-static")} />);
    const total = screen.getByText(priceLine("A$32.30 incl. booking fee"));
    // Owner (28 Oct 2026, less helper text): the price alone; the fee is explained once, by Checkout.
    expect(screen.queryByText(/ticket \+ A\$/)).toBeNull();
    expect(screen.getByRole("group", { name: "Quantity for General admission" })).toHaveTextContent("0");
    // Secondary detail under the name (the owner's event reference, 13 Nov 2026): 14px, the amount in 500 and
    // "incl. booking fee" muted; never bold, never in capitals.
    expect(total).toHaveClass("body-s", "tabular-nums");
    expect(within(total).getByText("A$32.30")).toHaveClass("font-medium");
    expect(within(total).getByText("incl. booking fee")).toHaveClass("text-muted");
    expect(total.className).not.toMatch(/\bfont-bold\b|\buppercase\b/);
    // The name is 16px 600, as written.
    const name = within(total.closest("li") as HTMLElement).getByText("General admission");
    expect(name).toHaveClass("body-m", "font-semibold");
    expect(name.className).not.toMatch(/\buppercase\b/);
  });

  it("an organiser-absorbed fee reads as the plain total, with no breakdown; a free tier says Free", () => {
    const base = live("neon-static");
    const event: SheltuhEvent = {
      ...base,
      ticketTypes: [
        { id: "abs", name: "Workshop", priceCents: 12000, feePolicy: "organiser-absorbs", quantityAvailable: 10 },
        { id: "free", name: "Listener", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 },
      ],
    };
    render(<TicketSelector event={event} />);
    expect(screen.getByText(priceLine("A$120 incl. booking fee"))).toBeInTheDocument();
    expect(screen.queryByText(/booking fee included by organiser/)).toBeNull();
    const freeRow = screen.getByText("Listener").closest("li");
    if (!freeRow) throw new Error("free row not rendered");
    expect(within(freeRow).getByText("Free")).toBeInTheDocument();
  });

  it("makes the order total the largest number, in a grey box, with two-decimal figures, and Checkout orange with a lock", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const totalTerm = screen.getByText("Total");
    const totalValue = totalTerm.nextElementSibling;
    expect(totalValue).toHaveTextContent("A$32.30");
    expect(totalValue).toHaveClass("text-2xl", "font-semibold");
    expect(totalTerm.parentElement).toHaveClass("bg-surface", "rounded-card");
    expect(screen.getByText("Tickets").nextElementSibling).toHaveTextContent("A$30.00");
    expect(screen.getByText("Booking fees").nextElementSibling).toHaveTextContent("A$2.30");
    const checkout = screen.getByRole("button", { name: "Checkout" });
    // The rules' Primary at size L: orange with its black label and radius 8 (no white label, no 16px corners), a lock;
    // no phone class means it shows at every width here.
    expect(checkout).toHaveClass("btn-signal", "btn-lg");
    expect(checkout.className).not.toMatch(/rounded-card|text-paper/);
    expect(checkout.querySelector("svg")).not.toBeNull();
  });

  it("has no step indicator, paid or free", () => {
    render(<TicketSelector event={live("neon-static")} />);
    expect(screen.queryByRole("list", { name: "How booking works" })).toBeNull();
    expect(screen.queryByText(/Tickets by email/)).toBeNull();
    cleanup();
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    expect(screen.queryByRole("list", { name: "How booking works" })).toBeNull();
    expect(screen.queryByText(/Step 2 is usually skipped/)).toBeNull();
  });
});

describe("TicketSelector checkout focus and errors (WCAG 2.2)", () => {
  it("back from the payment page (restored from the back/forward cache), Checkout works again", async () => {
    // Navigating away: the request has answered and the page has gone, so nothing resets the button.
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const checkout = screen.getByRole("button", { name: "Checkout" });
    typeName();
    fireEvent.click(checkout);
    expect(checkout).toHaveTextContent("Opening checkout…");
    // A fresh load isn't a restore: nothing to reset.
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    });
    expect(checkout).toHaveTextContent("Opening checkout…");
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(checkout).toHaveTextContent("Checkout");
    expect(checkout).not.toHaveAttribute("aria-disabled", "true");
    expect(checkout).toBeEnabled();
  });

  it("a second press in the same tick (before the busy state has rendered) starts no second order", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    const checkout = screen.getByRole("button", { name: "Checkout" });
    // Two native clicks inside one act: React hasn't re-rendered between them, so the button isn't busy yet.
    act(() => {
      checkout.click();
      checkout.click();
    });
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("back from the payment page (bfcache), the guard is reset too: Checkout starts a new order again", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    // Still the same checkout: nothing more starts.
    fireEvent.click(screen.getByRole("button", { name: /Opening checkout/ }));
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledTimes(2);
  });

  it("keeps focus on Checkout while it works and after a failed checkout (busy, not disabled)", async () => {
    let reject: (err: unknown) => void = () => {};
    createCheckoutSession.mockReturnValue(new Promise((_, r) => (reject = r)));
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const checkout = screen.getByRole("button", { name: "Checkout" });
    checkout.focus();
    typeName();
    fireEvent.click(checkout);
    expect(checkout).toHaveTextContent("Opening checkout…");
    expect(checkout).toHaveAttribute("aria-disabled", "true");
    expect(checkout).not.toBeDisabled();
    expect(checkout).toHaveFocus();
    // A second press while busy does nothing.
    fireEvent.click(checkout);
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);

    await act(async () => reject(new ApiError(409, "Those tickets just sold out.")));
    expect(screen.getByRole("alert")).toHaveTextContent("Those tickets just sold out.");
    expect(checkout).toHaveTextContent("Checkout");
    expect(checkout).not.toHaveAttribute("aria-disabled", "true");
    expect(checkout).toHaveFocus();
  });

  it("moves focus to the email field for our own email error, every time it's shown", async () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    const email = screen.getByLabelText("Email for your tickets");
    const book = screen.getByRole("button", { name: "Free tickets" });
    typeName("Alex Doe", null);
    book.focus();
    fireEvent.click(book);
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveAccessibleDescription(/Enter the email address to send your tickets to\./);
    // The same error again still brings focus back.
    book.focus();
    fireEvent.click(book);
    await waitFor(() => expect(email).toHaveFocus());
  });

  it("moves focus to the email field when the API refuses the email", async () => {
    createCheckoutSession.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { buyerEmail: "That email address doesn’t look right." }),
    );
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    const email = screen.getByLabelText("Email for your tickets");
    fireEvent.change(email, { target: { value: "fan@example.con" } });
    const book = screen.getByRole("button", { name: "Free tickets" });
    typeName();
    book.focus();
    fireEvent.click(book);
    expect(await screen.findByRole("alert")).toHaveTextContent("That email address doesn’t look right.");
    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveAttribute("aria-invalid", "true");
  });
});

describe("TicketSelector announcements (one status for the panel)", () => {
  function status(): HTMLElement {
    const region = screen.getAllByRole("status").find((s) => s.classList.contains("sr-only"));
    if (!region) throw new Error("panel status not rendered");
    return region;
  }

  /** A paid type of 3, so its limit is the capacity, not 8. */
  function smallEvent(): SheltuhEvent {
    const base = live("neon-static");
    return {
      ...base,
      ticketTypes: [{ id: "few", name: "Balcony", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 3 }],
    };
  }

  it("has no live region per row, and says each change with the new total", () => {
    const { container } = render(<TicketSelector event={live("neon-static")} />);
    expect(container.querySelectorAll("[aria-live]")).toHaveLength(0);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(status()).toHaveTextContent(/^$/);
    const more = screen.getByRole("button", { name: "Increase quantity for General admission" });
    fireEvent.click(more);
    fireEvent.click(more);
    expect(status()).toHaveTextContent("General admission: 2. Total A$64.60 incl. booking fees.");
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for General admission" }));
    expect(status()).toHaveTextContent("General admission: 1. Total A$32.30 incl. booking fees.");
  });

  it("says why at a limit, on reaching it and on each press beyond it", () => {
    render(<TicketSelector event={smallEvent()} />);
    const more = screen.getByRole("button", { name: "Increase quantity for Balcony" });
    // A static hint, before the limit is reached, on the + button.
    expect(more).toHaveAccessibleDescription("0 Up to 3 per booking.");
    // For screen readers only: the + goes aria-disabled at the limit.
    expect(screen.getByText("Up to 3 per booking.")).toHaveClass("sr-only");
    for (let i = 0; i < 3; i++) fireEvent.click(more);
    expect(status()).toHaveTextContent("Balcony: 3. Total A$96.90 incl. booking fees. Up to 3 per booking.");
    fireEvent.click(more);
    expect(status().textContent?.trim()).toBe("Balcony: 3. Up to 3 per booking.");
    const first = status().textContent;
    fireEvent.click(more);
    // Same words, new text, so it's read again.
    expect(status().textContent).not.toBe(first);
    expect(status().textContent?.trim()).toBe("Balcony: 3. Up to 3 per booking.");
  });

  it("names the free-ticket limit when that's the one reached", () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    const more = screen.getByRole("button", { name: "Increase quantity for Free entry" });
    for (let i = 0; i < 4; i++) fireEvent.click(more);
    // A free total is said as "Free", never "A$0".
    expect(status()).toHaveTextContent("Free entry: 4. Total: Free. Up to 4 free tickets per booking.");
  });

  it("says 'No tickets chosen.' when the order is back to nothing, not a zero total", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for General admission" }));
    expect(status().textContent?.trim()).toBe("General admission: 0. No tickets chosen.");
  });

  it("describes each − and + by the count first, so focus reads 'Increase quantity for X, 1'", () => {
    render(<TicketSelector event={live("neon-static")} />);
    const more = screen.getByRole("button", { name: "Increase quantity for General admission" });
    const less = screen.getByRole("button", { name: "Decrease quantity for General admission" });
    expect(less).toHaveAccessibleDescription("0");
    fireEvent.click(more);
    expect(more).toHaveAccessibleDescription(/^1\b/);
    expect(less).toHaveAccessibleDescription("1");
    // A group's count is said in groups.
    cleanup();
    const base = live("neon-static");
    render(
      <TicketSelector
        event={{ ...base, ticketTypes: [{ id: "g", name: "Group of 4", priceCents: 12000, feePolicy: "buyer-pays", quantityAvailable: 40, admits: 4 }] }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Group of 4" }));
    expect(screen.getByRole("button", { name: "Decrease quantity for Group of 4" })).toHaveAccessibleDescription("1 group");
  });

  it("keeps the stepper's buttons at 44px in px (size-stepper), so very large text can't push it out of a 320px row", () => {
    render(<TicketSelector event={live("neon-static")} />);
    for (const name of ["Increase quantity for General admission", "Decrease quantity for General admission"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("size-stepper");
    }
  });

  it("says nothing before anything changes, and nothing for a press on − at 0", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for General admission" }));
    expect(status().textContent).toBe("");
  });
});

describe("TicketSelector before anything is chosen", () => {
  it("nothing chosen: the ticket rows and the promo code only; no summary of zeros, no fields, no Checkout, no terms", () => {
    render(<TicketSelector event={live("neon-static")} />);
    expect(screen.getByRole("group", { name: "Quantity for General admission" })).toBeInTheDocument();
    expect(screen.getByLabelText("Promo code")).toBeInTheDocument();
    expect(screen.queryByText("Order summary")).toBeNull();
    expect(screen.queryByText("Your details")).toBeNull();
    expect(document.body).not.toHaveTextContent("A$0");
    expect(screen.queryByLabelText("Your name")).toBeNull();
    expect(screen.queryByLabelText("Email for your tickets")).toBeNull();
    expect(screen.queryByRole("button", { name: /Checkout|Free tickets/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Purchase Terms" })).toBeNull();
    // The rows still say the price is all-inclusive.
    expect(screen.getByText(priceLine("A$32.30 incl. booking fee"))).toBeInTheDocument();
  });

  it("0 → 1 → 0 → 1: the order comes and goes with focus left on the stepper, each change said, and what was typed kept", () => {
    render(<TicketSelector event={live("neon-static")} />);
    const more = screen.getByRole("button", { name: "Increase quantity for General admission" });
    const less = screen.getByRole("button", { name: "Decrease quantity for General admission" });
    more.focus();
    fireEvent.click(more);
    expect(more).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("General admission: 1. Total A$32.30 incl. booking fees.");
    expect(screen.getByRole("heading", { name: "Order summary" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Checkout" })).toBeInTheDocument();
    typeName("Mia Tran", "mia@example.com");

    less.focus();
    fireEvent.click(less);
    expect(less).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("General admission: 0. No tickets chosen.");
    expect(screen.queryByRole("heading", { name: "Order summary" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Checkout" })).toBeNull();

    fireEvent.click(more);
    expect(screen.getByLabelText("Your name")).toHaveValue("Mia Tran");
    expect(screen.getByLabelText("Email for your tickets")).toHaveValue("mia@example.com");
  });

  it("the event read again takes the last ticket out while the buyer is in the fields: focus goes to the tickets' heading", () => {
    const event = live("neon-static");
    const view = (e: SheltuhEvent) => (
      <>
        <h2 id={TICKETS_HEADING_ID} tabIndex={-1}>
          Choose your tickets
        </h2>
        <TicketSelector event={e} />
      </>
    );
    const { rerender } = render(view(event));
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    act(() => screen.getByLabelText("Your name").focus());
    rerender(view({ ...event, ticketTypes: event.ticketTypes.map((t, i) => (i === 0 ? { ...t, soldOut: true, remaining: 0 } : t)) }));
    expect(screen.queryByLabelText("Your name")).toBeNull();
    expect(screen.getByRole("heading", { name: "Choose your tickets" })).toHaveFocus();
  });

  it("an all-free event: no summary or button until a ticket is chosen, then Free tickets", () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    expect(screen.queryByText("Order summary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Free tickets" })).toBeNull();
    addTicket("Free entry");
    expect(screen.getByRole("button", { name: "Free tickets" })).toBeEnabled();
  });

  it("a mixed event with only a free ticket chosen is a free booking", () => {
    const base = live("neon-static");
    const event: SheltuhEvent = {
      ...base,
      ticketTypes: [
        ...base.ticketTypes,
        { id: "free", name: "Listener", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 },
      ],
    };
    render(<TicketSelector event={event} />);
    addTicket("Listener");
    expect(screen.getByRole("button", { name: "Free tickets" })).toBeEnabled();
    expect(screen.getByText(/We’ll email a link to confirm your tickets/)).toBeInTheDocument();
  });

  it("a free tier on sale above a paid one not open yet keeps the Order summary (any paid tier at all, as the price note)", () => {
    const base = live("neon-static");
    const [ga] = base.ticketTypes;
    const event: SheltuhEvent = {
      ...base,
      ticketTypes: [
        { id: "free", name: "Listener", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 },
        { ...ga, opensAfterPrevious: true, opensAfter: { ticketTypeId: "free", name: "Listener" } },
      ],
    };
    render(<TicketSelector event={event} />);
    addTicket("Listener");
    expect(screen.getByRole("heading", { name: "Order summary" })).toBeInTheDocument();
  });
});

describe("TicketSelector terms and privacy", () => {
  function expectTermsLinks() {
    const terms = screen.getByRole("link", { name: "Purchase Terms" });
    const privacy = screen.getByRole("link", { name: "Privacy Policy" });
    expect(terms).toHaveAttribute("href", "/purchase-terms");
    expect(privacy).toHaveAttribute("href", "/privacy");
    for (const link of [terms, privacy]) expect(link).toHaveClass("text-foreground", "underline");
    expect(terms.closest("p")).toHaveTextContent("By booking you agree to the Purchase Terms. See our Privacy Policy.");
  }

  it("says what booking agrees to, under Checkout", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const checkout = screen.getByRole("button", { name: "Checkout" });
    expectTermsLinks();
    expect(
      checkout.compareDocumentPosition(screen.getByRole("link", { name: "Purchase Terms" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("and with the email field of a free booking", () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    expect(screen.getByLabelText("Email for your tickets")).toBeInTheDocument();
    expectTermsLinks();
  });

  it("isn't shown in the demo, where nothing can be booked", () => {
    render(<TicketSelector event={findEvent("neon-static")} />);
    expect(screen.queryByRole("link", { name: "Purchase Terms" })).toBeNull();
  });
});

describe("TicketSelector booking fee note", () => {
  const NOTE = describeBookingFeeNote();

  it("is said once, under Checkout with an (i) mark, from lib/fees.ts, and the long rule above the tickets is gone", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    expect(NOTE).toBe("Prices include a booking fee of 6% of ticket face value + A$0.50 per paid ticket.");
    expect(screen.queryByText(/^Booking fee: /, { selector: "dd" })).toBeNull();
    const checkout = screen.getByRole("button", { name: "Checkout" });
    const note = screen.getByText(NOTE);
    expect(checkout.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.closest("p")?.querySelector("svg")).not.toBeNull();
  });

  it("the Booking fees (i) closes with Escape and when focus leaves it", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const info = screen.getByRole("button", { name: "About the booking fee" });
    info.focus();
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(info, { key: "Escape" });
    expect(info).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    act(() => info.blur());
    expect(info).toHaveAttribute("aria-expanded", "false");
  });

  it("the Booking fees (i) is a keyboard toggletip: it says what the fee is, under the row and in the panel's status", () => {
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    const info = screen.getByRole("button", { name: "About the booking fee" });
    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/^Booking fee: /, { selector: "dd" })).toBeNull();
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    const text = "Booking fee: 6% of ticket face value + A$0.50 per paid ticket.";
    expect(screen.getByText(text, { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(text);
    // The 44px target doesn't make the row taller.
    expect(info).toHaveClass("size-11", "-my-3");
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/^Booking fee: /, { selector: "dd" })).toBeNull();
  });

  it("isn't shown when the organiser absorbs every fee", () => {
    const base = live("neon-static");
    render(
      <TicketSelector
        event={{
          ...base,
          ticketTypes: base.ticketTypes.map((t) => ({ ...t, feePolicy: "organiser-absorbs" as const })),
        }}
      />,
    );
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("isn't shown for a free-only event", () => {
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});

describe("TicketSelector never sells a seated tier (reserved seating)", () => {
  it("leaves seated tiers out, so only general admission can be chosen and checked out", async () => {
    const base = live("neon-static");
    const [ga, vip] = base.ticketTypes;
    const event: SheltuhEvent = { ...base, seating: { version: 1 }, ticketTypes: [ga, { ...vip, seated: true }] };
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={event} />);
    expect(screen.queryByText(vip.name)).toBeNull();
    expect(screen.queryByRole("button", { name: `Increase quantity for ${vip.name}` })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: `Increase quantity for ${ga.name}` }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(1));
    expect(createCheckoutSession.mock.calls[0][1]).toEqual([{ ticketTypeId: ga.id, quantity: 1 }]);
  });
});

describe("TicketSelector: sequential release (a tier waiting for the one above)", () => {
  const cinder = () => live("cinder-warehouse-sessions");

  it("a waiting tier is muted, has no stepper, and says what it waits for", () => {
    render(<TicketSelector event={cinder()} />);
    const second = screen.getByText("Second release").closest("li") as HTMLElement;
    expect(within(second).getByText("Opens after First release")).toBeInTheDocument();
    expect(within(second).queryByRole("button")).toBeNull();
    expect(within(second).queryByRole("group")).toBeNull();
    expect(within(second).getByText("Second release")).toHaveClass("text-muted");
    expect(within(second).getByText(priceLine("A$37.60 incl. booking fee"))).toHaveClass("text-muted");
    const final = screen.getByText("Final release").closest("li") as HTMLElement;
    expect(within(final).getByText("Opens after Second release")).toBeInTheDocument();
    expect(within(final).queryByRole("button")).toBeNull();
    // The first tier is the only one that can be chosen.
    expect(screen.getAllByRole("button", { name: /Increase quantity/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Increase quantity for First release" })).toBeInTheDocument();
  });

  it("once the tier above sells out, the tier is bought as any other", () => {
    const event = cinder();
    render(
      <TicketSelector
        event={{
          ...event,
          ticketTypes: event.ticketTypes.map((t, i) =>
            i === 0 ? { ...t, soldOut: true } : i === 1 ? { ...t, opensAfter: undefined } : t,
          ),
        }}
      />,
    );
    expect(screen.queryByText("Opens after First release")).toBeNull();
    expect(screen.getByRole("button", { name: "Increase quantity for Second release" })).toBeInTheDocument();
    expect(screen.getByText("Opens after Second release")).toBeInTheDocument();
  });

  it("a tier that sold out before it was set to wait says Sold out, not Opens when", () => {
    const event = cinder();
    render(<TicketSelector event={{ ...event, ticketTypes: event.ticketTypes.map((t, i) => (i === 1 ? { ...t, soldOut: true } : t)) }} />);
    const second = screen.getByText("Second release").closest("li") as HTMLElement;
    expect(within(second).queryByText("Opens after First release")).toBeNull();
    expect(within(second).getByText(/Sold out/)).toBeInTheDocument();
    expect(within(second).queryByRole("button")).toBeNull();
  });

  it("shows the server's ticket_locked refusal", async () => {
    createCheckoutSession.mockRejectedValue(
      new ApiError(409, "\"Second release\" opens after \"First release\" sells out.", undefined, { code: "ticket_locked" }),
    );
    render(<TicketSelector event={cinder()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for First release" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("\"Second release\" opens after \"First release\" sells out."),
    );
  });
});

describe("TicketSelector: a refusal about what's left reads the event again", () => {
  /** neon-static with its first ticket type as given. */
  const having = (first: Partial<SheltuhEvent["ticketTypes"][number]>) => {
    const event = live("neon-static");
    return { ...event, ticketTypes: event.ticketTypes.map((t, i) => (i === 0 ? { ...t, soldOut: false, ...first } : t)) };
  };
  const refusal = (code: string, message: string) => new ApiError(409, message, undefined, { code });
  /** Two of the first ticket type, and Checkout. */
  function askForTwo() {
    const more = screen.getByRole("button", { name: "Increase quantity for General admission" });
    fireEvent.click(more);
    fireEvent.click(more);
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
  }

  it("tickets_held: what's left now shows, the message stays, and one press down can be booked", async () => {
    const message = 'Only 1 of "General admission" left right now (others are in people\'s baskets). Choose fewer, or try again in a few minutes.';
    createCheckoutSession.mockRejectedValueOnce(refusal("tickets_held", message));
    const onTicketsReleased = vi.fn(async () => true);
    const { rerender } = render(<TicketSelector event={having({ remaining: 5 })} onTicketsReleased={onTicketsReleased} />);
    askForTwo();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onTicketsReleased).toHaveBeenCalledTimes(1);

    rerender(<TicketSelector event={having({ remaining: 1 })} onTicketsReleased={onTicketsReleased} />);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText("Only 1 left.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for General admission" }));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(2));
    expect(createCheckoutSession.mock.calls[1][1]).toEqual([expect.objectContaining({ quantity: 1 })]);
  });

  it("ticket_locked: the ticket that isn't on sale leaves the order, which its row could no longer take out", async () => {
    const message = '"General admission" opens after "Early bird" sells out.';
    createCheckoutSession.mockRejectedValueOnce(refusal("ticket_locked", message));
    const onTicketsReleased = vi.fn(async () => true);
    const { rerender } = render(<TicketSelector event={having({})} onTicketsReleased={onTicketsReleased} />);
    askForTwo();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onTicketsReleased).toHaveBeenCalledTimes(1);

    rerender(<TicketSelector event={having({ opensAfter: { ticketTypeId: "early", name: "Early bird" } })} onTicketsReleased={onTicketsReleased} />);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText("Opens after Early bird")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Decrease quantity for General admission" })).toBeNull();
    // The order's details went with its last ticket; why is still said.
    expect(screen.queryByRole("button", { name: "Checkout" })).toBeNull();
    expect(screen.getByText("General admission: no longer on sale, so it was taken out of your order.")).toHaveAttribute("role", "status");
  });

  it("any other refusal doesn't", async () => {
    createCheckoutSession.mockRejectedValueOnce(refusal("checkout_in_progress", "Your checkout is still opening."));
    const onTicketsReleased = vi.fn(async () => true);
    render(<TicketSelector event={having({})} onTicketsReleased={onTicketsReleased} />);
    askForTwo();
    await screen.findByRole("alert");
    expect(onTicketsReleased).not.toHaveBeenCalled();
  });
});

describe("TicketSelector: group tickets", () => {
  /** Singles at A$35 and a "Group of 4" at A$120, both buyer-pays: the owner's example (A$37.60 x 4 = A$150.40 against A$127.70). */
  function groupEvent(overrides: Partial<SheltuhEvent["ticketTypes"][number]> = {}): SheltuhEvent {
    const base = live("neon-static");
    return {
      ...base,
      ticketTypes: [
        { id: "single", name: "Single", priceCents: 3500, feePolicy: "buyer-pays", quantityAvailable: 50 },
        { id: "group", name: "Group of 4", priceCents: 12000, feePolicy: "buyer-pays", quantityAvailable: 40, admits: 4, ...overrides },
      ],
    };
  }

  it("says what a group gets and what it saves, against the same number of singles", () => {
    render(<TicketSelector event={groupEvent()} />);
    const row = screen.getByText("Group of 4").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("4 tickets · save A$22.70");
    // The headline is the group's all-inclusive price.
    expect(within(row).getByText(priceLine("A$127.70 for 4 incl. booking fee"))).toBeInTheDocument();
    // A single says neither.
    const single = screen.getByText("Single").closest("li") as HTMLElement;
    expect(single).not.toHaveTextContent("tickets");
    expect(single).not.toHaveTextContent("save");
  });

  it("shows no saving when the group isn't cheaper, or there is no single to compare with", () => {
    const { unmount } = render(<TicketSelector event={groupEvent({ priceCents: 15000 })} />);
    const row = screen.getByText("Group of 4").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("4 tickets");
    expect(screen.queryByText(/save/)).toBeNull();
    unmount();

    const only = groupEvent();
    render(<TicketSelector event={{ ...only, ticketTypes: [only.ticketTypes[1]] }} />);
    expect(screen.getByText("4 tickets")).toBeInTheDocument();
    expect(screen.queryByText(/save/)).toBeNull();
  });

  it("counts in groups: the stepper is groups, announced with the tickets, and checkout sends groups", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    render(<TicketSelector event={groupEvent()} />);
    // Pressing the group's card selects it with its first group; one more press makes two.
    addTicket("Group of 4");
    const more = screen.getByRole("button", { name: "Increase quantity for Group of 4" });
    fireEvent.click(more);
    expect(screen.getByRole("status")).toHaveTextContent("Group of 4: 2 groups, 8 tickets. Total A$255.40");
    const stepper = screen.getByRole("group", { name: "Quantity for Group of 4" });
    expect(stepper).toHaveTextContent("2 groups");
    // The order summary counts tickets as people get them.
    expect(screen.getByText("Tickets (8)")).toBeInTheDocument();
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledWith(
      expect.any(String),
      [{ ticketTypeId: "group", quantity: 2 }],
      TEST_BUYER_EMAIL,
      undefined,
      undefined,
      undefined,
      "Alex Doe",
    );
  });

  it("keeps the plain 'Tickets' line while no group is chosen", () => {
    render(<TicketSelector event={groupEvent()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Single" }));
    expect(screen.getByText("Tickets")).toBeInTheDocument();
    expect(screen.queryByText(/Tickets \(/)).toBeNull();
  });

  it("stops at 5 groups (20 people), and says so in groups", () => {
    render(<TicketSelector event={groupEvent()} />);
    addTicket("Group of 4");
    const more = screen.getByRole("button", { name: "Increase quantity for Group of 4" });
    for (let i = 0; i < 7; i++) fireEvent.click(more);
    expect(screen.getByRole("group", { name: "Quantity for Group of 4" })).toHaveTextContent("5 groups");
    expect(more).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Up to 5 per booking.");
  });

  it("counts what's left in groups: 'remaining' is people", () => {
    render(<TicketSelector event={groupEvent({ remaining: 8 })} />);
    const row = screen.getByText("Group of 4").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Only 2 groups left.");
    addTicket("Group of 4");
    const more = screen.getByRole("button", { name: "Increase quantity for Group of 4" });
    fireEvent.click(more);
    fireEvent.click(more);
    fireEvent.click(more);
    expect(screen.getByRole("group", { name: "Quantity for Group of 4" })).toHaveTextContent("2 groups");
  });

  it("caps at the groups left when 12 people are left (more than the 10 a single shows)", () => {
    render(<TicketSelector event={groupEvent({ remaining: 12 })} />);
    const row = screen.getByText("Group of 4").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Only 3 groups left.");
    addTicket("Group of 4");
    const more = screen.getByRole("button", { name: "Increase quantity for Group of 4" });
    for (let i = 0; i < 5; i++) fireEvent.click(more);
    expect(screen.getByRole("group", { name: "Quantity for Group of 4" })).toHaveTextContent("3 groups");
    expect(more).toHaveAttribute("aria-disabled", "true");
  });

  it("only compares with a single that has enough left", () => {
    const event = groupEvent();
    render(<TicketSelector event={{ ...event, ticketTypes: [{ ...event.ticketTypes[0], remaining: 3 }, event.ticketTypes[1]] }} />);
    expect(screen.queryByText(/save/)).toBeNull();
  });

  it("the demo's Paper Moon workshop offers a Group of 4 that saves A$20", () => {
    render(<TicketSelector event={findEvent("paper-moon-ceramics-lab")} />);
    expect(screen.getByText("Group of 4").closest("li")).toHaveTextContent("4 tickets · save A$20");
  });
});

describe("TicketSelector (buyer name)", () => {
  /** One ticket chosen; a paid one's email typed in (every checkout asks for one), so the name is what's checked. */
  function chooseOne(slug = "neon-static", ticket = "General admission") {
    render(<TicketSelector event={live(slug)} />);
    fireEvent.click(screen.getByRole("button", { name: `Increase quantity for ${ticket}` }));
    if (slug === "neon-static") fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: TEST_BUYER_EMAIL } });
    return screen.getByLabelText("Your name");
  }

  it("asks for a name on a paid and a free order; the notice comes after the email, describing it", () => {
    for (const [slug, ticket] of [
      ["neon-static", "General admission"],
      ["brunswick-zine-fair", "Free entry"],
    ]) {
      const name = chooseOne(slug, ticket);
      expect(name).toHaveAttribute("autocomplete", "name");
      expect(name).toBeRequired();
      expect(name).toHaveClass("min-h-12", "text-base");
      expect(name).toHaveValue("");
      // Said once, after both fields it's about.
      expect(name).toHaveAccessibleDescription("");
      const email = screen.getByLabelText("Email for your tickets");
      expect(email).toHaveAccessibleDescription(/Your name and email are shared with the organiser of this event\.$/);
      expect(screen.getAllByText("Your name and email are shared with the organiser of this event.")).toHaveLength(1);
      const notice = screen.getByText("Your name and email are shared with the organiser of this event.");
      expect(email.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      cleanup();
    }
  });

  it("is not prefilled from the account", () => {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "mia@example.com" })}>
        <TicketSelector event={live("neon-static")} />
      </FakeAuthProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(screen.getByLabelText("Your name")).toHaveValue("");
  });

  it("sits before the email and Checkout, and sends the trimmed name", () => {
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    const name = chooseOne("brunswick-zine-fair", "Free entry");
    const email = screen.getByLabelText("Email for your tickets");
    expect(name.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(email, { target: { value: "fan@example.com" } });
    fireEvent.change(name, { target: { value: "  Alex Doe  " } });
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    expect(createCheckoutSession.mock.calls[0][2]).toBe("fan@example.com");
    expect(createCheckoutSession.mock.calls[0][6]).toBe("Alex Doe");
  });

  it("stops an empty name with an announced error and focus on the field, then clears it on typing", async () => {
    const name = chooseOne();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your name.");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription(/Enter your name\.$/);
    await waitFor(() => expect(name).toHaveFocus());
    fireEvent.change(name, { target: { value: "A" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(name).not.toHaveAttribute("aria-invalid");
  });

  it("refuses a name over 80 characters, counting characters not code units", () => {
    const name = chooseOne();
    fireEvent.change(name, { target: { value: "a".repeat(81) } });
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Use 80 characters or fewer.");
    expect(createCheckoutSession).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: "😀".repeat(80) } });
    createCheckoutSession.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
  });

  it("puts the API's refusal of the name on the field and focuses it", async () => {
    createCheckoutSession.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { buyerName: "Use your name, not an email or a link." }),
    );
    const name = chooseOne();
    fireEvent.change(name, { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Use your name, not an email or a link.");
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAttribute("aria-invalid", "true");
  });
});

describe("TicketSelector: Back from the payment page releases the held tickets", () => {
  const ORDER = `ord_${"c".repeat(32)}`;
  const KEY = "sheltuh:pending-checkout";
  const RELEASED = "You left the payment page, so the tickets held for you have been released. You weren’t charged.";
  const stored = () => JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as { orderId: string; slug: string } | null;
  const storeOrder = () => window.sessionStorage.setItem(KEY, JSON.stringify({ orderId: ORDER, slug: "neon-static", at: Date.now(), held: true }));

  it("a paid checkout whose tickets are held stores its order for this tab before leaving for the payment page", async () => {
    createCheckoutSession.mockResolvedValue({ url: `/checkout/pay?order=${ORDER}`, orderId: ORDER, ticketsHeld: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(rememberCheckoutStarted).toHaveBeenCalledTimes(1));
    expect(stored()).toMatchObject({ orderId: ORDER, slug: "neon-static", held: true });
    // Nothing was stored before it, so nothing was released.
    expect(cancelPendingOrder).not.toHaveBeenCalled();
    quiet.mockRestore();
  });

  it("a paid checkout that holds nothing (no holds on the server's database, or over the cap) stores nothing", async () => {
    createCheckoutSession.mockResolvedValue({ url: `/checkout/pay?order=${ORDER}`, orderId: ORDER });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(rememberCheckoutStarted).toHaveBeenCalledTimes(1));
    expect(stored()).toBeNull();
    quiet.mockRestore();
  });

  it("a free booking stores nothing (it holds nothing)", async () => {
    createCheckoutSession.mockResolvedValue({ status: "confirmation_sent", expiresInHours: 24 });
    render(<TicketSelector event={live("brunswick-zine-fair")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Free entry" }));
    fireEvent.change(screen.getByLabelText("Email for your tickets"), { target: { value: "fan@example.com" } });
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Free tickets" }));
    await screen.findByRole("heading", { name: "Check your inbox" });
    expect(stored()).toBeNull();
  });

  it("coming back (a fresh load): the stored checkout is cancelled once, and the panel says the tickets were released", async () => {
    storeOrder();
    cancelPendingOrder.mockResolvedValue({ status: "released" });
    render(<TicketSelector event={live("neon-static")} />);
    // Said in the panel's one status region, and shown under Checkout.
    const said = await screen.findAllByText(RELEASED);
    expect(said.map((element) => element.getAttribute("role"))).toEqual(["status", null]);
    expect(cancelPendingOrder).toHaveBeenCalledTimes(1);
    expect(cancelPendingOrder).toHaveBeenCalledWith(ORDER);
    expect(stored()).toBeNull();
  });

  it("restored from the back/forward cache: released on pageshow", async () => {
    cancelPendingOrder.mockResolvedValue({ status: "released" });
    render(<TicketSelector event={live("neon-static")} />);
    await act(async () => {});
    expect(cancelPendingOrder).not.toHaveBeenCalled();
    storeOrder();
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(await screen.findAllByText(RELEASED)).toHaveLength(2);
    expect(cancelPendingOrder).toHaveBeenCalledWith(ORDER);
  });

  it("paid meanwhile: nothing to release, nothing said", async () => {
    storeOrder();
    cancelPendingOrder.mockResolvedValue({ status: "paid" });
    render(<TicketSelector event={live("neon-static")} />);
    await waitFor(() => expect(stored()).toBeNull());
    expect(screen.queryByText(RELEASED)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a release that fails is said, kept, and tried again before Checkout; failing again doesn't stop the new order", async () => {
    storeOrder();
    cancelPendingOrder.mockRejectedValueOnce(new ApiError(503, "Stripe is busy"));
    render(<TicketSelector event={live("neon-static")} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t release the tickets from your last checkout. We’ll retry at Checkout, and they’re released within 20 minutes anyway. You weren’t charged.",
    );
    expect(stored()).toMatchObject({ orderId: ORDER });

    // Checkout: it fails again, and there aren't enough other tickets. They're the buyer's own, and it says so.
    cancelPendingOrder.mockRejectedValueOnce(new ApiError(503, "Stripe is busy"));
    createCheckoutSession.mockRejectedValueOnce(
      new ApiError(409, "The rest are in other people's baskets right now.", undefined, { code: "tickets_held" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your last checkout is still holding its tickets, and there aren’t enough others left. Try Checkout again in a moment;",
      ),
    );
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    expect(stored()).toMatchObject({ orderId: ORDER });
    expect(screen.getByRole("button", { name: "Checkout" })).not.toHaveAttribute("aria-disabled", "true");

    // Checkout again: released first, then the new order, which replaces the stored one.
    const next = `ord_${"d".repeat(32)}`;
    cancelPendingOrder.mockResolvedValueOnce({ status: "released" });
    createCheckoutSession.mockResolvedValue({ url: `/checkout/pay?order=${next}`, orderId: next, ticketsHeld: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(2));
    expect(cancelPendingOrder).toHaveBeenCalledTimes(3);
    expect(cancelPendingOrder.mock.invocationCallOrder[2]).toBeLessThan(createCheckoutSession.mock.invocationCallOrder[1]);
    await waitFor(() => expect(stored()).toMatchObject({ orderId: next }));
    quiet.mockRestore();
  });

  const BASKETS = "The rest are in other people's baskets. Try again in a few minutes.";
  /** The event with its first ticket type all held (`remaining` 0, not sold out), or with `remaining` left. */
  const withLeft = (remaining: number) => {
    const event = live("neon-static");
    return { ...event, ticketTypes: event.ticketTypes.map((t, i) => (i === 0 ? { ...t, remaining, soldOut: false } : t)) };
  };

  it("what's left is read again before it says the tickets were released, so it never says both", async () => {
    storeOrder();
    cancelPendingOrder.mockResolvedValue({ status: "released" });
    let refreshed: (ok: boolean) => void = () => {};
    const onTicketsReleased = vi.fn(() => new Promise<boolean>((resolve) => (refreshed = resolve)));
    const { rerender } = render(<TicketSelector event={withLeft(0)} onTicketsReleased={onTicketsReleased} />);
    await waitFor(() => expect(onTicketsReleased).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText(BASKETS, { exact: false }).length).toBeGreaterThan(0);
    expect(screen.queryByText(RELEASED)).toBeNull();

    rerender(<TicketSelector event={withLeft(2)} onTicketsReleased={onTicketsReleased} />);
    await act(async () => refreshed(true));
    expect(screen.getAllByText(RELEASED)).toHaveLength(2);
    expect(screen.queryByText(BASKETS, { exact: false })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    expect(screen.getByRole("button", { name: "Checkout" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("what's left couldn't be read again: still not both", async () => {
    storeOrder();
    cancelPendingOrder.mockResolvedValue({ status: "released" });
    const onTicketsReleased = vi.fn(async () => false);
    render(<TicketSelector event={withLeft(0)} onTicketsReleased={onTicketsReleased} />);
    await waitFor(() => expect(onTicketsReleased).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByText(RELEASED)).toBeNull();
    expect(screen.getAllByText(BASKETS, { exact: false }).length).toBeGreaterThan(0);
  });

  it("an older message goes when a later release works", async () => {
    storeOrder();
    cancelPendingOrder.mockRejectedValueOnce(new ApiError(503, "Stripe is busy")).mockResolvedValueOnce({ status: "released" });
    render(<TicketSelector event={live("neon-static")} />);
    await screen.findByRole("alert");
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(await screen.findAllByText(RELEASED)).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tickets really in other people's baskets: the server's own words", async () => {
    createCheckoutSession.mockRejectedValueOnce(
      new ApiError(409, "The rest are in other people's baskets right now.", undefined, { code: "tickets_held" }),
    );
    render(<TicketSelector event={live("neon-static")} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for General admission" }));
    typeName();
    fireEvent.click(screen.getByRole("button", { name: "Checkout" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The rest are in other people's baskets right now.");
  });

  it("a stored checkout that holds no tickets (a promo code's use) isn't released just by coming back", async () => {
    window.sessionStorage.setItem(KEY, JSON.stringify({ orderId: ORDER, slug: "neon-static", at: Date.now() }));
    render(<TicketSelector event={live("neon-static")} />);
    await act(async () => {});
    expect(cancelPendingOrder).not.toHaveBeenCalled();
    expect(stored()).toMatchObject({ orderId: ORDER });
  });
});
