// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TicketSelector from "@/components/TicketSelector";
import { ApiError } from "@/lib/api/client";
import type { PromoCodeLookup } from "@/lib/api/types";
import { sampleEvents } from "@/lib/sample-events";
import { forgetPendingCheckout, peekPendingCheckout, rememberPendingCheckout } from "@/lib/seating/pending-checkout";
import type { SheltuhEvent, TicketType } from "@/lib/types";
import { typeName } from "./test-utils/buyerName";
import { addTicket, priceLine } from "./test-utils/ticketCards";

// The ticket panel's promo code box (components/checkout/PromoCodeField.tsx) and what a code does to the panel.

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), rememberCheckoutStarted: vi.fn() }));
const createCheckoutSession = vi.fn();
vi.mock("@/lib/api/orders", () => ({ createCheckoutSession: (...args: unknown[]) => createCheckoutSession(...args) }));
const lookUpPromoCode = vi.fn();
vi.mock("@/lib/api/promo-codes", () => ({ lookUpPromoCode: (...args: unknown[]) => lookUpPromoCode(...args) }));
const releasePendingCheckout = vi.fn();
vi.mock("@/lib/seating/pending-checkout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/seating/pending-checkout")>()),
  releasePendingCheckout: () => releasePendingCheckout(),
}));

afterEach(() => {
  cleanup();
  for (const fn of [createCheckoutSession, lookUpPromoCode, releasePendingCheckout]) fn.mockReset();
  window.sessionStorage.clear();
});

const ORDER_ID = `ord_${"c1b4".repeat(8)}`;
const ticket = (id: string, name: string, priceCents: number): TicketType => ({
  id,
  name,
  priceCents,
  feePolicy: "buyer-pays",
  quantityAvailable: 200,
});
const GA = ticket("ga", "General admission", 2400);
const VIP = ticket("vip", "VIP", 6000);

function eventWith(...ticketTypes: TicketType[]): SheltuhEvent {
  const sample = sampleEvents.find((e) => e.slug === "neon-static");
  if (!sample) throw new Error("no sample neon-static");
  return { ...sample, organiserId: "org-1", ticketTypes };
}

/** 20% off general admission, as the server prices it. */
const EARLY20: PromoCodeLookup = { code: "EARLY20", prices: [{ ticketTypeId: "ga", priceCents: 1920 }] };
const refusal = () => new ApiError(409, "This code isn't valid.", { promoCode: "This code isn't valid." }, { code: "promo_code_invalid" });

const INVALID = "This code isn’t valid. It may have ended or been used up.";
const field = () => screen.getByRole("textbox", { name: "Promo code" });
const applyButton = () => screen.getByRole("button", { name: "Apply" });
const checkout = () => screen.getByRole("button", { name: /^(Checkout|Free tickets)$/ });
const discountLine = () => document.querySelector("[data-promo-line]");

async function applyCode(code = "early20") {
  fireEvent.change(field(), { target: { value: code } });
  fireEvent.click(applyButton());
  await screen.findByRole("button", { name: /^Remove promo code/ });
}

describe("TicketSelector: applying a promo code", () => {
  it("prices the basket from the server's answer: the line, the fee and the total", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    addTicket("General admission");
    expect(discountLine()).toBeNull();
    await applyCode();
    expect(lookUpPromoCode).toHaveBeenCalledTimes(1);
    expect(lookUpPromoCode.mock.calls[0].slice(0, 2)).toEqual(["evt-neon-static", "early20"]);
    expect(discountLine()).toHaveTextContent("Promo code EARLY20");
    expect(discountLine()).toHaveTextContent("−A$9.60");
    // 2 × (A$19.20 + 6% + A$0.50).
    expect(checkout()).toHaveAccessibleDescription("Total A$41.70");
    expect(screen.getByText(priceLine("A$20.85 incl. booking fee"))).toBeInTheDocument();
    // The box now says so, with Remove, which has the focus.
    expect(screen.queryByRole("textbox", { name: "Promo code" })).toBeNull();
    const remove = screen.getByRole("button", { name: "Remove promo code EARLY20" });
    await waitFor(() => expect(remove).toHaveFocus());
    expect(screen.getAllByRole("status").some((s) => s.textContent?.includes("Promo code applied. Total A$41.70"))).toBe(true);
  });

  it("applies with Enter, in a form of its own", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    render(<TicketSelector event={eventWith(GA)} />);
    fireEvent.change(field(), { target: { value: "EARLY20" } });
    const form = field().closest("form");
    if (!form) throw new Error("the field has no form");
    fireEvent.submit(form);
    await screen.findByRole("button", { name: "Remove promo code EARLY20" });
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it("follows the basket as quantities change", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    await applyCode();
    expect(discountLine()).toHaveTextContent("−A$4.80");
    addTicket("General admission");
    addTicket("General admission");
    expect(discountLine()).toHaveTextContent("−A$14.40");
    expect(lookUpPromoCode).toHaveBeenCalledTimes(1);
  });

  it("Remove puts the full prices back and the focus in an empty field", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    await applyCode();
    fireEvent.click(screen.getByRole("button", { name: "Remove promo code EARLY20" }));
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveValue("");
    expect(discountLine()).toBeNull();
    expect(checkout()).toHaveAccessibleDescription("Total A$25.94");
  });

  it("a double tap checks the code once, and says it's checking", async () => {
    let answer: (lookup: PromoCodeLookup) => void = () => {};
    lookUpPromoCode.mockReturnValue(new Promise<PromoCodeLookup>((resolve) => (answer = resolve)));
    render(<TicketSelector event={eventWith(GA)} />);
    fireEvent.change(field(), { target: { value: "EARLY20" } });
    const apply = applyButton();
    fireEvent.click(apply);
    fireEvent.click(apply);
    expect(await screen.findByRole("button", { name: "Checking…" })).toBeInTheDocument();
    await waitFor(() => expect(lookUpPromoCode).toHaveBeenCalledTimes(1));
    await act(async () => answer(EARLY20));
    expect(screen.getByRole("button", { name: "Remove promo code EARLY20" })).toBeInTheDocument();
    expect(lookUpPromoCode).toHaveBeenCalledTimes(1);
  });

  it("typing during a check drops it: its late answer isn't applied", async () => {
    let answer: (lookup: PromoCodeLookup) => void = () => {};
    lookUpPromoCode.mockReturnValue(new Promise<PromoCodeLookup>((resolve) => (answer = resolve)));
    render(<TicketSelector event={eventWith(GA)} />);
    fireEvent.change(field(), { target: { value: "EARLY20" } });
    fireEvent.click(applyButton());
    await waitFor(() => expect(lookUpPromoCode).toHaveBeenCalledTimes(1));
    fireEvent.change(field(), { target: { value: "EARLY2" } });
    expect((lookUpPromoCode.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
    await act(async () => answer(EARLY20));
    expect(field()).toHaveValue("EARLY2");
    expect(screen.queryByRole("button", { name: /^Remove promo code/ })).toBeNull();
  });
});

describe("TicketSelector: a promo code that can't be used", () => {
  it.each([
    ["refused", refusal(), INVALID, true],
    ["too many tries", new ApiError(429, "x", undefined, { code: "client_rate_limited" }), "Too many tries. Wait a few minutes, then try again.", false],
    ["offline", new TypeError("Failed to fetch"), "Couldn’t check the code. Try again.", false],
    ["a server error", new ApiError(500, "Internal error"), "Couldn’t check the code. Try again.", false],
    ["the event has ended", new ApiError(409, "This event has ended."), "This event has ended.", false],
  ])("%s: says why, tied to the field, and keeps what was typed", async (_name, error, words, invalid) => {
    lookUpPromoCode.mockRejectedValue(error);
    render(<TicketSelector event={eventWith(GA)} />);
    fireEvent.change(field(), { target: { value: "NOPE" } });
    fireEvent.click(applyButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(field()).toHaveValue("NOPE");
    expect(field()).toHaveAccessibleDescription(words);
    if (invalid) {
      expect(field()).toHaveAttribute("aria-invalid", "true");
      await waitFor(() => expect(field()).toHaveFocus());
    } else expect(field()).not.toHaveAttribute("aria-invalid");
    // And it goes as soon as the code is changed.
    fireEvent.change(field(), { target: { value: "NOPE2" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Apply with nothing typed asks for a code and sends nothing", async () => {
    render(<TicketSelector event={eventWith(GA)} />);
    fireEvent.click(applyButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a code.");
    await waitFor(() => expect(field()).toHaveFocus());
    expect(lookUpPromoCode).not.toHaveBeenCalled();
  });

  it("a code for other tickets stays, says so, and isn't sent to checkout", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    createCheckoutSession.mockRejectedValue(new ApiError(409, "Those tickets just ran out."));
    render(<TicketSelector event={eventWith(GA, VIP)} />);
    addTicket("VIP");
    await applyCode();
    expect(screen.getByRole("button", { name: "Remove promo code EARLY20" })).toHaveAccessibleDescription(
      "EARLY20 doesn’t cover the tickets you’ve chosen.",
    );
    expect(discountLine()).toBeNull();
    typeName();
    fireEvent.click(checkout());
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(1));
    expect(createCheckoutSession.mock.calls[0]).toHaveLength(7);
    // A ticket it does cover brings the discount in.
    await waitFor(() => expect(checkout()).toBeEnabled());
    addTicket("General admission");
    expect(screen.queryByText("EARLY20 doesn’t cover the tickets you’ve chosen.")).toBeNull();
    expect(discountLine()).toHaveTextContent("−A$4.80");
  });
});

describe("TicketSelector: a code that makes tickets free", () => {
  it("keeps 4 at most, asks for an email and offers free tickets", async () => {
    lookUpPromoCode.mockResolvedValue({ code: "GUESTLIST", prices: [{ ticketTypeId: "ga", priceCents: 0 }] });
    render(<TicketSelector event={eventWith(GA)} />);
    for (let i = 0; i < 6; i++) addTicket("General admission");
    await applyCode("guestlist");
    expect(screen.getByText("Tickets").closest("dt")).toHaveTextContent("Tickets (4 × A$24.00)");
    expect(screen.getByRole("button", { name: "Increase quantity for General admission" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByLabelText("Email for your tickets")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Free tickets" })).toBeInTheDocument();
  });
});

describe("TicketSelector: a code that makes only some of the tickets free", () => {
  const GUESTLIST: PromoCodeLookup = { code: "GUESTLIST", prices: [{ ticketTypeId: "ga", priceCents: 0 }] };
  const NOTE = "This code makes some of these tickets free. Book the free tickets on their own.";
  const statusText = () => screen.getAllByRole("status").map((s) => s.textContent).join(" ");

  it("says so as soon as the basket is like that, and stops once it isn't", async () => {
    lookUpPromoCode.mockResolvedValue(GUESTLIST);
    render(<TicketSelector event={eventWith(GA, VIP)} />);
    addTicket("General admission");
    addTicket("VIP");
    await applyCode("guestlist");
    const remove = screen.getByRole("button", { name: "Remove promo code GUESTLIST" });
    expect(remove).toHaveAccessibleDescription(NOTE);
    expect(statusText()).toContain(NOTE);
    // The basket is kept: both tickets are still in it.
    expect(checkout()).toHaveAccessibleDescription("Total A$64.10");
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for VIP" }));
    expect(screen.queryByText(NOTE)).toBeNull();
    addTicket("VIP");
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(statusText()).toContain(NOTE);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  });

  it("refused at checkout: the server's own words take its place until the tickets change", async () => {
    const words = "Book the free tickets on their own.";
    lookUpPromoCode.mockResolvedValue(GUESTLIST);
    createCheckoutSession.mockRejectedValue(new ApiError(409, words, { promoCode: words }));
    render(<TicketSelector event={eventWith(GA, VIP)} />);
    addTicket("General admission");
    addTicket("VIP");
    await applyCode("guestlist");
    typeName();
    fireEvent.click(checkout());
    expect(await screen.findByRole("alert")).toHaveTextContent(`${words} Or remove the code to book at full price.`);
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Decrease quantity for VIP" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Remove promo code GUESTLIST" })).toBeInTheDocument();
  });
});

describe("TicketSelector: checkout with and without a code", () => {
  it("without one, calls the API exactly as before the box was there", async () => {
    createCheckoutSession.mockRejectedValue(new ApiError(409, "Those tickets just ran out."));
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    typeName();
    fireEvent.click(checkout());
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(1));
    expect(createCheckoutSession.mock.calls[0]).toHaveLength(7);
    expect(lookUpPromoCode).not.toHaveBeenCalled();
    expect(releasePendingCheckout).not.toHaveBeenCalled();
    expect(peekPendingCheckout()).toBeNull();
  });

  it("with one, sends the code, never its prices, and remembers the order for Back", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    createCheckoutSession.mockResolvedValue({ url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    await applyCode();
    typeName();
    fireEvent.click(checkout());
    await waitFor(() => expect(peekPendingCheckout()).toMatchObject({ orderId: ORDER_ID, slug: "neon-static" }));
    const args = createCheckoutSession.mock.calls[0];
    expect(args).toHaveLength(8);
    expect(args[7]).toBe("EARLY20");
    expect(args[1]).toEqual([{ ticketTypeId: "ga", quantity: 1 }]);
    quiet.mockRestore();
  });

  it("back from the payment page: releases that checkout before the code is checked again", async () => {
    rememberPendingCheckout(ORDER_ID, "neon-static");
    const order: string[] = [];
    // Released once, on the page coming back or by the check (whichever is first), and forgotten, as the real one does.
    releasePendingCheckout.mockImplementation(async () => {
      if (!peekPendingCheckout()) return { kind: "none" };
      forgetPendingCheckout(ORDER_ID);
      order.push("released");
      return { kind: "done", status: "released" };
    });
    lookUpPromoCode.mockImplementation(async () => {
      order.push("checked");
      return EARLY20;
    });
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    await applyCode();
    expect(order).toEqual(["released", "checked"]);
  });

  it("stops when a code is typed but not applied", async () => {
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    typeName();
    fireEvent.change(field(), { target: { value: "EARLY20" } });
    fireEvent.click(checkout());
    expect(await screen.findByRole("alert")).toHaveTextContent("Press Apply to use this code, or clear it.");
    await waitFor(() => expect(field()).toHaveFocus());
    expect(createCheckoutSession).not.toHaveBeenCalled();
    createCheckoutSession.mockRejectedValue(new ApiError(409, "Those tickets just ran out."));
    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.click(checkout());
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(1));
  });

  it("refused at checkout: the code goes, the full total is back, and nothing is charged until it's pressed again", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    createCheckoutSession.mockRejectedValue(refusal());
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    await applyCode();
    typeName();
    fireEvent.click(checkout());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This code can’t be used any more, so it’s been removed. Check the new total, then try again.",
    );
    expect(field()).toHaveValue("");
    await waitFor(() => expect(field()).toHaveFocus());
    expect(discountLine()).toBeNull();
    expect(checkout()).toHaveAccessibleDescription("Total A$25.94");
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    fireEvent.click(checkout());
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(2));
    expect(createCheckoutSession.mock.calls[1]).toHaveLength(7);
  });
});

describe("TicketSelector: the checkout can't take the code just now", () => {
  const BUSY = "This code is busy. Try again in a few minutes.";
  it.each([
    ["a field error", new ApiError(429, "Try later.", { promoCode: BUSY })],
    ["a promo code error of its own", new ApiError(409, BUSY, undefined, { code: "promo_code_busy" })],
  ])("%s: says so by the code, keeps the code and the basket, and Checkout tries it again", async (_name, error) => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    createCheckoutSession.mockRejectedValue(error);
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    addTicket("General admission");
    await applyCode();
    typeName();
    fireEvent.click(checkout());
    const words = `${BUSY} Or remove the code to book at full price.`;
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(words);
    expect(alert.closest("[data-promo-code]")).not.toBeNull();
    const remove = screen.getByRole("button", { name: "Remove promo code EARLY20" });
    expect(remove).toHaveAccessibleDescription(words);
    await waitFor(() => expect(remove).toHaveFocus());
    expect(checkout()).toHaveAccessibleDescription("Total A$41.70");

    fireEvent.click(checkout());
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(2));
    expect(createCheckoutSession.mock.calls[1][7]).toBe("EARLY20");
  });

  it("without the code, the same tickets go on at full price", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    createCheckoutSession.mockRejectedValueOnce(new ApiError(429, "Try later.", { promoCode: BUSY }));
    createCheckoutSession.mockRejectedValueOnce(new ApiError(409, "Those tickets just ran out."));
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    addTicket("General admission");
    await applyCode();
    typeName();
    fireEvent.click(checkout());
    await screen.findByText(new RegExp(BUSY));
    fireEvent.click(screen.getByRole("button", { name: "Remove promo code EARLY20" }));
    expect(screen.queryByText(new RegExp(BUSY))).toBeNull();
    expect(checkout()).toHaveAccessibleDescription("Total A$51.88");
    fireEvent.click(checkout());
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledTimes(2));
    expect(createCheckoutSession.mock.calls[1]).toHaveLength(7);
    expect(createCheckoutSession.mock.calls[1][1]).toEqual([{ ticketTypeId: "ga", quantity: 2 }]);
  });

  it("a refusal that isn't about the code is said by Checkout, as before", async () => {
    lookUpPromoCode.mockResolvedValue(EARLY20);
    createCheckoutSession.mockRejectedValue(new ApiError(429, "You've started a lot of checkouts.", undefined, { code: "client_rate_limited" }));
    render(<TicketSelector event={eventWith(GA)} />);
    addTicket("General admission");
    await applyCode();
    typeName();
    fireEvent.click(checkout());
    const alert = await screen.findByText("You've started a lot of checkouts.");
    expect(alert.closest("[data-promo-code]")).toBeNull();
  });
});

describe("TicketSelector: when there's no box", () => {
  it.each([
    ["only free tickets", eventWith(ticket("free", "Free entry", 0))],
    ["everything sold out", { ...eventWith({ ...GA, soldOut: true, remaining: 0 }), soldOut: true }],
    ["an example event (nothing can be bought)", { ...eventWith(GA), organiserId: undefined }],
  ])("%s", (_name, event) => {
    render(<TicketSelector event={event} />);
    expect(screen.queryByRole("textbox", { name: "Promo code" })).toBeNull();
  });

  it("is there when some paid tickets are still on sale, between the tickets and the summary", () => {
    render(<TicketSelector event={eventWith({ ...VIP, soldOut: true, remaining: 0 }, GA)} />);
    addTicket("General admission");
    const summary = screen.getByRole("heading", { name: "Order summary" });
    expect(field().compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(document.body).getAllByRole("textbox", { name: "Promo code" })).toHaveLength(1);
  });
});
