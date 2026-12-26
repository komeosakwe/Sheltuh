import { ApiError } from "~/api/client";
import type { SummaryFigures } from "~/fan/checkout/checkout-draft";
import {
  canClose,
  checkoutReducer,
  classifyFailure,
  closeCancels,
  initialCheckout,
  isFree,
  showsCountdown,
  type CheckoutEvent,
  type CheckoutState,
} from "~/fan/checkout/checkout-machine";
import type { CustomerOrder, OrderPaymentLookup } from "~/shared";

const ORDER_ID = `ord_${"a".repeat(32)}`;
const FIGURES: SummaryFigures = {
  lines: [{ key: "t1", name: "Early", quantity: 2, unitTotalCents: 2594, lineTotalCents: 5188 }],
  totalCents: 5188,
  buyerFeeCents: 388,
};

const OPEN: Extract<OrderPaymentLookup, { status: "open" }> = {
  status: "open",
  clientSecret: "pi_x_secret_y",
  expiresAt: "2026-12-21T10:15:00.000Z",
  serverTime: "2026-12-21T10:00:00.000Z",
  paymentSheet: { publishableKey: "pk_test_abc" },
  eventTitle: "Neon Static",
  seated: false,
  ticketsHeld: true,
  lines: [{ ticketTypeName: "Early", quantity: 2, unitTotalCents: 2594, lineTotalCents: 5188, buyerPaysFee: true }],
  subtotalCents: 4800,
  buyerFeeCents: 388,
  totalCents: 5188,
};

const PAID: CustomerOrder = {
  status: "paid",
  reference: "#7C1F2E0A",
  eventTitle: "Neon Static",
  subtotalCents: 4800,
  buyerFeeCents: 388,
  totalCents: 5188,
  tickets: [
    { ticketCode: "7KQM-2HXD", ticketTypeName: "Early" },
    { ticketCode: "8LRN-3JYE", ticketTypeName: "Early" },
  ],
};

function run(...events: CheckoutEvent[]): CheckoutState {
  return events.reduce(checkoutReducer, initialCheckout(FIGURES));
}

const START: CheckoutEvent = { type: "start" };
const CREATED: CheckoutEvent = { type: "order_created", orderId: ORDER_ID };
const RECEIVED = Date.parse("2026-12-21T10:00:00.000Z");
const PAYMENT: CheckoutEvent = { type: "payment", lookup: OPEN, receivedAt: RECEIVED };

describe("checkoutReducer", () => {
  it("starts in details, closable, with the draft's figures and no countdown", () => {
    const state = run();
    expect(state).toMatchObject({ phase: "details", orderId: null, figures: FIGURES, serverPriced: false, notice: null });
    expect(canClose(state)).toBe(true);
    expect(closeCancels(state)).toBe(false);
    expect(showsCountdown(state)).toBe(false);
    expect(isFree(state)).toBe(false);
    expect(isFree(initialCheckout({ lines: [], totalCents: 0, buyerFeeCents: 0 }))).toBe(true);
  });

  it("Pay: starting (no Close), then the order, the server's figures and the deadline on this phone's clock", () => {
    const starting = run(START);
    expect(starting.phase).toBe("starting");
    expect(canClose(starting)).toBe(false);
    const priced = run(START, CREATED, PAYMENT);
    expect(priced).toMatchObject({ phase: "starting", orderId: ORDER_ID, serverPriced: true, notice: null });
    expect(priced.figures.totalCents).toBe(5188);
    expect(priced.deadline).toBe(Date.parse(OPEN.expiresAt));
    // A phone clock 30 s fast: the deadline moves with it.
    const fast = run(START, CREATED, { type: "payment", lookup: OPEN, receivedAt: RECEIVED + 30_000 });
    expect(fast.deadline).toBe(Date.parse(OPEN.expiresAt) + 30_000);
    expect(showsCountdown(priced)).toBe(true);
  });

  it("paying (no Close), then confirming once the payment completes", () => {
    const paying = run(START, CREATED, PAYMENT, { type: "presented" });
    expect(paying.phase).toBe("paying");
    expect(canClose(paying)).toBe(false);
    const confirming = checkoutReducer(paying, { type: "paid", via: "card", result: { kind: "completed" } });
    expect(confirming).toMatchObject({ phase: "confirming", notice: null });
    expect(canClose(confirming)).toBe(true);
    expect(closeCancels(confirming)).toBe(false);
    expect(showsCountdown(confirming)).toBe(false);
  });

  it("a cancelled payment (the wallet's sheet or the bank's page closed) goes back to the open order with a polite notice, and closing then cancels", () => {
    const open = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "card", result: { kind: "canceled" } });
    expect(open).toMatchObject({ phase: "open", notice: { kind: "cancelled", text: "Payment not completed. You haven’t been charged.", tone: "muted" } });
    expect(canClose(open)).toBe(true);
    expect(closeCancels(open)).toBe(true);
    expect(showsCountdown(open)).toBe(true);
  });

  it("a declined card says Stripe's words and the money; with none, a plain line", () => {
    const declined = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "card", result: { kind: "failed", message: "Your card was declined." } });
    expect(declined.notice).toEqual({ kind: "failed", text: "Your card was declined. You haven’t been charged.", tone: "danger" });
    expect(declined.phase).toBe("open");
    const silent = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "card", result: { kind: "failed", message: null } });
    expect(silent.notice?.text).toBe("Payment didn’t go through. You haven’t been charged.");
    // Pay again: starting, the notice gone, the order kept.
    expect(checkoutReducer(declined, START)).toMatchObject({ phase: "starting", notice: null, orderId: ORDER_ID });
  });

  it("an unknown outcome (the SDK threw) never says the buyer wasn't charged, and isn't AP3's dialog", () => {
    for (const via of ["card", "wallet"] as const) {
      const unknown = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via, result: { kind: "unknown" } });
      expect(unknown).toMatchObject({ phase: "open", walletFailure: null, notice: { kind: "unknown", tone: "danger" } });
      expect(unknown.notice?.text).toBe("We couldn’t confirm your payment. Check Tickets before trying again.");
      expect(unknown.notice?.text).not.toContain("haven’t been charged");
      // The next press starts again from the payment's read (the screen's payOrder reads it first).
      expect(checkoutReducer(unknown, START)).toMatchObject({ phase: "starting", notice: null, orderId: ORDER_ID });
    }
  });

  it("Stripe back after busy: the busy notice gives way to the wallet's own press; any other notice stays", () => {
    const busy = run(START, CREATED, { type: "failure", failure: { kind: "busy", retryAfterMs: null } });
    expect(busy.notice?.kind).toBe("busy");
    const back = checkoutReducer(busy, { type: "busy_over", wallet: "Apple Pay" });
    expect(back.notice).toEqual({ kind: "ready", text: "Our payment provider’s back. Press Apple Pay to pay. You haven’t been charged.", tone: "foreground" });
    const declined = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "card", result: { kind: "failed", message: null } });
    expect(checkoutReducer(declined, { type: "busy_over", wallet: "Apple Pay" })).toBe(declined);
  });

  it("the wallet's refusal is AP3's dialog (no footer notice), cleared once seen, by the next Pay or by Done", () => {
    const refused = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "wallet", result: { kind: "failed", message: "Apple Pay couldn’t take the payment." } });
    expect(refused).toMatchObject({ phase: "open", notice: null, walletFailure: { message: "Apple Pay couldn’t take the payment." } });
    expect(closeCancels(refused)).toBe(true);
    expect(checkoutReducer(refused, { type: "wallet_failure_seen" }).walletFailure).toBeNull();
    expect(checkoutReducer(refused, START)).toMatchObject({ phase: "starting", walletFailure: null });
    const paid = checkoutReducer(checkoutReducer(refused, START), { type: "paid", via: "wallet", result: { kind: "completed" } });
    expect(paid).toMatchObject({ phase: "confirming", walletFailure: null });
    // A wallet the buyer closed isn't a refusal: the polite notice, no dialog.
    const closed = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "wallet", result: { kind: "canceled" } });
    expect(closed).toMatchObject({ phase: "open", walletFailure: null, notice: { kind: "cancelled" } });
  });

  it("a total that changed swaps the figures, says so, and goes to open without presenting", () => {
    const changed = run(START, CREATED, { type: "payment", lookup: { ...OPEN, totalCents: 5240, lines: [{ ...OPEN.lines[0]!, lineTotalCents: 5240 }] }, receivedAt: RECEIVED });
    expect(changed).toMatchObject({ phase: "open", notice: { kind: "total_changed", text: "The total is now A$52.40.", tone: "foreground" } });
    expect(changed.figures.totalCents).toBe(5240);
    // The next read agrees with what's shown: no notice, ready to present.
    const again = checkoutReducer(checkoutReducer(changed, START), { type: "payment", lookup: { ...OPEN, totalCents: 5240 }, receivedAt: RECEIVED });
    expect(again).toMatchObject({ phase: "starting", notice: null });
  });

  it("an open answer with no payment sheet (a web checkout's) is an error, never presented", () => {
    const { paymentSheet: _sheet, ...web } = OPEN;
    const state = run(START, CREATED, { type: "payment", lookup: web, receivedAt: RECEIVED });
    expect(state).toMatchObject({ phase: "open", notice: { kind: "error", tone: "danger" } });
  });

  it.each([
    [{ status: "closed", reason: "time_up", eventTitle: "x", seated: false }, { kind: "time_up" }],
    [{ status: "closed", reason: "unavailable", eventTitle: "x", seated: false }, { kind: "unavailable" }],
    [{ status: "closed", reason: "unconfirmed", eventTitle: "x", seated: false }, { kind: "unconfirmed" }],
    [{ status: "closed", reason: "ended", eventTitle: "x", seated: true }, { kind: "closed", seated: true }],
    [{ status: "closed", eventTitle: "x", seated: false }, { kind: "closed", seated: false }],
    [{ status: "sold_out", eventTitle: "x", seated: false }, { kind: "sold_out", seated: false }],
    [{ status: "processing", delayed: true }, { kind: "processing" }],
  ] as [OrderPaymentLookup, object][])("a payment answer of %j is its outcome", (lookup, expected) => {
    const state = run(START, CREATED, { type: "payment", lookup, receivedAt: RECEIVED });
    expect(state.phase).toBe("outcome");
    expect(state.outcome).toEqual(expected);
  });

  it("closed after a declined card says the card was declined, whichever way it was paid; other reasons keep their words", () => {
    const closed = (reason?: "ended" | "time_up" | "unavailable" | "unconfirmed"): CheckoutEvent => ({
      type: "payment",
      lookup: { status: "closed", ...(reason ? { reason } : {}), eventTitle: "x", seated: false },
      receivedAt: RECEIVED,
    });
    for (const via of ["card", "wallet"] as const) {
      const declined = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via, result: { kind: "failed", message: null } });
      expect(declined.declined).toBe(true);
      // Remembered through the next press, whose payment read is what finds it closed.
      const pressed = checkoutReducer(declined, START);
      expect(checkoutReducer(pressed, closed("ended")).outcome).toEqual({ kind: "declined" });
      expect(checkoutReducer(pressed, closed()).outcome).toEqual({ kind: "declined" });
      expect(checkoutReducer(pressed, closed("time_up")).outcome).toEqual({ kind: "time_up" });
      expect(checkoutReducer(pressed, closed("unavailable")).outcome).toEqual({ kind: "unavailable" });
      expect(checkoutReducer(pressed, closed("unconfirmed")).outcome).toEqual({ kind: "unconfirmed" });
    }
    // A payment the buyer cancelled isn't a decline.
    const cancelled = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "card", result: { kind: "canceled" } });
    expect(checkoutReducer(cancelled, closed("ended")).outcome).toEqual({ kind: "closed", seated: false });
  });

  it("keeps whether the tickets are held, as each payment read says it", () => {
    const read = (extra: object): CheckoutEvent => ({ type: "payment", lookup: { ...OPEN, ...extra }, receivedAt: RECEIVED });
    expect(run(START, CREATED).hold).toBeNull();
    expect(run(START, CREATED, PAYMENT).hold).toBe("held");
    expect(run(START, CREATED, read({ seated: true })).hold).toBe("held");
    expect(run(START, CREATED, read({ ticketsHeld: false })).hold).toBe("none");
    expect(run(START, CREATED, read({ ticketsHeld: false, seated: true })).hold).toBe("seats");
    // The server doesn't say (nothing's held on it yet): nothing is claimed. A seats-only order's seats always are held.
    expect(run(START, CREATED, read({ ticketsHeld: undefined })).hold).toBeNull();
    expect(run(START, CREATED, read({ ticketsHeld: undefined, seated: true })).hold).toBeNull();
    const seats = [{ section: "Stalls", row: "B", seat: "1", kind: "standard" }];
    expect(run(START, CREATED, read({ ticketsHeld: undefined, seated: true, lines: [{ ...OPEN.lines[0], seats }] })).hold).toBe("held");
    // The holds released while the checkout was open (an admin's release): the next read says so.
    expect(run(START, CREATED, PAYMENT, read({ ticketsHeld: false })).hold).toBe("none");
  });

  it("processing (not delayed) and done go to confirming", () => {
    expect(run(START, CREATED, { type: "payment", lookup: { status: "processing", delayed: false }, receivedAt: RECEIVED }).phase).toBe("confirming");
    expect(run(START, CREATED, { type: "payment", lookup: { status: "done" }, receivedAt: RECEIVED }).phase).toBe("confirming");
  });

  it("confirming: pending waits, paid is Done, oversold is couldn't reserve, failed is something went wrong", () => {
    const confirming = run(START, CREATED, PAYMENT, { type: "presented" }, { type: "paid", via: "card", result: { kind: "completed" } });
    expect(checkoutReducer(confirming, { type: "order", order: { status: "pending" } }).phase).toBe("confirming");
    expect(checkoutReducer(confirming, { type: "order", order: PAID }).outcome).toEqual({ kind: "done", order: PAID });
    expect(checkoutReducer(confirming, { type: "order", order: { ...PAID, status: "oversold_refund_required" } }).outcome).toEqual({
      kind: "couldnt_reserve",
      eventTitle: "Neon Static",
    });
    expect(checkoutReducer(confirming, { type: "order", order: { ...PAID, status: "refunded", refundReason: "oversold" } }).outcome?.kind).toBe("couldnt_reserve");
    expect(checkoutReducer(confirming, { type: "order", order: { ...PAID, status: "failed" } }).outcome).toEqual({ kind: "order_failed" });
    const offline = checkoutReducer(confirming, { type: "confirm_offline", offline: true });
    expect(offline.confirmOffline).toBe(true);
    expect(checkoutReducer(offline, { type: "order", order: { status: "pending" } }).confirmOffline).toBe(false);
    // Only while confirming.
    expect(run({ type: "confirm_offline", offline: true }).confirmOffline).toBe(false);
  });

  it("the deadline, a free order's emailed link, a missing Stripe module and processing are outcomes", () => {
    expect(run(START, CREATED, PAYMENT, { type: "paid", via: "card", result: { kind: "canceled" } }, { type: "time_up" }).outcome).toEqual({ kind: "time_up" });
    expect(run(START, { type: "confirmation_sent", hours: 24 }).outcome).toEqual({ kind: "check_inbox", hours: 24 });
    expect(run(START, { type: "stripe_missing" }).outcome).toEqual({ kind: "stripe_unavailable" });
    expect(run(START, CREATED, { type: "confirming" }, { type: "processing" }).outcome).toEqual({ kind: "processing" });
  });

  it("failures before an order go back to details; after one, to open", () => {
    const before = run(START, { type: "failure", failure: { kind: "offline" } });
    expect(before).toMatchObject({ phase: "details", notice: { kind: "offline", tone: "danger" } });
    expect(before.notice?.text).toBe("You’re offline. Check your connection, then try again. You haven’t been charged.");
    const after = run(START, CREATED, PAYMENT, { type: "paid", via: "card", result: { kind: "canceled" } }, START, { type: "failure", failure: { kind: "rate_limited" } });
    expect(after).toMatchObject({ phase: "open", notice: { kind: "rate_limited" } });
    expect(after.notice?.text).toBe("Too many tries. Wait a minute, then try again. You haven’t been charged.");
  });

  const HELD = 'Only 1 of "Early" left right now (others are in people\'s baskets). Choose fewer, or try again in a few minutes.';

  it("tickets held in other people's checkouts offer Change tickets; Stripe busy keeps the open order (and Pay)", () => {
    expect(run(START, { type: "failure", failure: { kind: "held", message: HELD } })).toMatchObject({
      phase: "details",
      changeTickets: true,
      notice: { kind: "held", text: HELD, tone: "foreground" },
    });
    const busy = run(START, CREATED, START, { type: "failure", failure: { kind: "busy", retryAfterMs: 5_000 } });
    expect(busy).toMatchObject({
      phase: "open",
      orderId: ORDER_ID,
      changeTickets: false,
      notice: { kind: "busy", text: "Our payment provider’s busy. Trying again in a moment. You haven’t been charged." },
    });
  });

  it("a refused ticket offers Change tickets; a refused name goes to the field; sign-in and email say so", () => {
    const stock = run(START, { type: "failure", failure: { kind: "stock", message: "Only 2 left" } });
    expect(stock).toMatchObject({ phase: "details", changeTickets: true, notice: { kind: "stock", text: "Only 2 left. Change your tickets and try again." } });
    expect(checkoutReducer(stock, START).changeTickets).toBe(false);
    expect(run(START, { type: "failure", failure: { kind: "name", message: "Enter your name." } })).toMatchObject({ phase: "details", nameError: "Enter your name.", notice: null });
    expect(run({ type: "name_error", message: "Use 80 characters or fewer." }).nameError).toBe("Use 80 characters or fewer.");
    expect(run(START, { type: "failure", failure: { kind: "signed_out" } }).notice?.kind).toBe("sign_in");
    expect(run(START, { type: "failure", failure: { kind: "unverified" } }).notice?.kind).toBe("confirm_email");
  });

  it("paying in the app switched off,  card payments off and not found are outcomes", () => {
    expect(run(START, { type: "failure", failure: { kind: "sheet_off" } }).outcome).toEqual({ kind: "web_only" });
    expect(run(START, { type: "failure", failure: { kind: "card_payments_off" } }).outcome).toEqual({ kind: "card_payments_off" });
    expect(run(START, CREATED, { type: "failure", failure: { kind: "not_found" } }).outcome).toEqual({ kind: "not_found" });
    expect(run(START, { type: "failure", failure: { kind: "unavailable" } }).outcome).toEqual({ kind: "unavailable" });
  });

  it("an error with the server's words keeps them, then the money; without, the generic line", () => {
    expect(run(START, { type: "failure", failure: { kind: "error", message: "Use the email address you're signed in with." } }).notice?.text).toBe(
      "Use the email address you're signed in with. You haven’t been charged.",
    );
    expect(run(START, { type: "failure", failure: { kind: "error", message: null } }).notice?.text).toBe("Couldn’t start checkout. Try again. You haven’t been charged.");
    expect(run(START, { type: "failure", failure: { kind: "cancelled" } })).toMatchObject({ phase: "details", notice: null });
  });
});

describe("classifyFailure", () => {
  const api = (status: number, body: Record<string, unknown> = {}, fieldErrors?: Record<string, string>) =>
    new ApiError(status, typeof body.error === "string" ? body.error : `Request failed (${status}).`, fieldErrors, body);

  it.each([
    [api(0), false, { kind: "offline" }],
    [api(401), false, { kind: "signed_out" }],
    [api(403, { error: "Verify your email address first." }), false, { kind: "unverified" }],
    [api(429, { code: "client_rate_limited" }), false, { kind: "rate_limited" }],
    [api(404), false, { kind: "unavailable" }],
    [api(404), true, { kind: "not_found" }],
  ] as [ApiError, boolean, object][])("%s (order: %s) → %j", (err, hasOrder, expected) => {
    expect(classifyFailure(err, { hasOrder })).toEqual(expected);
  });

  it("tells the in-app switch (503 with fieldErrors.paymentUi) from card payments off and Stripe being down", () => {
    const off = "Paying in the app isn't available yet.";
    expect(classifyFailure(api(503, { error: off, fieldErrors: { paymentUi: off } }, { paymentUi: off }), { hasOrder: false })).toEqual({ kind: "sheet_off" });
    expect(classifyFailure(api(503, { error: "Card payments aren't available." }), { hasOrder: false })).toEqual({ kind: "card_payments_off" });
    expect(classifyFailure(api(503, { code: "payment_provider_unavailable" }), { hasOrder: false })).toEqual({ kind: "error", message: null });
  });

  it.each([
    ["account_rate_limited", "You've started a lot of checkouts in the last hour. Wait a while, then try again."],
    ["account_declines_limited", "Too many card payments have been declined on your account. Try again later."],
  ])("429 %s (the account's own limit, an hour or a day) keeps the server's words, not \"Wait a minute\"", (code, error) => {
    const failure = classifyFailure(api(429, { code, error }), { hasOrder: false });
    expect(failure).toEqual({ kind: "error", message: error });
    expect(run(START, { type: "failure", failure }).notice?.text).toBe(`${error} You haven’t been charged.`);
  });

  it("Stripe busy (503 payment_provider_unavailable) with an order is busy, with the server's Retry-After", () => {
    const busy = new ApiError(503, "We couldn't reach our payment provider.", undefined, { code: "payment_provider_unavailable" }, 7_000);
    expect(classifyFailure(busy, { hasOrder: true })).toEqual({ kind: "busy", retryAfterMs: 7_000 });
    expect(classifyFailure(api(503, { code: "payment_provider_unavailable" }), { hasOrder: true })).toEqual({ kind: "busy", retryAfterMs: null });
  });

  it.each([
    ["tickets_held", "The rest are in people's baskets."],
    ["ticket_locked", '"Second" opens after "First" sells out.'],
  ])("409 %s is not sold out: the server's own words", (code, error) => {
    expect(classifyFailure(api(409, { code, error }), { hasOrder: false })).toEqual({ kind: "held", message: error });
  });

  it("refused tickets are stock (joined), a refused name is the field's, a refused email is said", () => {
    expect(classifyFailure(api(400, {}, { lineItems: "Only 2 left of Early." }), { hasOrder: false })).toEqual({ kind: "stock", message: "Only 2 left of Early." });
    expect(classifyFailure(api(409, { error: "Only 3 of these tickets are left." }), { hasOrder: false })).toEqual({ kind: "stock", message: "Only 3 of these tickets are left." });
    expect(classifyFailure(api(409, { code: "seats_unavailable" }, { seats: "Those seats were just taken." }), { hasOrder: false })).toEqual({
      kind: "stock",
      message: "Those seats were just taken.",
    });
    expect(classifyFailure(api(400, {}, { buyerName: "Enter your name." }), { hasOrder: false })).toEqual({ kind: "name", message: "Enter your name." });
    expect(classifyFailure(api(400, {}, { buyerEmail: "Use the email address you're signed in with." }), { hasOrder: false })).toEqual({
      kind: "error",
      message: "Use the email address you're signed in with.",
    });
  });

  it("starts a new attempt once for another client's or an expired key; a completed one is said", () => {
    expect(classifyFailure(api(409, { code: "checkout_other_client" }), { hasOrder: false })).toEqual({ kind: "new_attempt" });
    expect(classifyFailure(api(409, { code: "checkout_expired" }), { hasOrder: false })).toEqual({ kind: "new_attempt" });
    expect(classifyFailure(api(409, { code: "checkout_completed", error: "This order has been paid." }), { hasOrder: false })).toEqual({
      kind: "error",
      message: "This order has been paid.",
    });
  });

  it("a cancel is nothing; anything else is the generic line", () => {
    const abort = new Error("cancelled");
    abort.name = "AbortError";
    expect(classifyFailure(abort, { hasOrder: false })).toEqual({ kind: "cancelled" });
    expect(classifyFailure(new TypeError("boom"), { hasOrder: false })).toEqual({ kind: "error", message: null });
    expect(classifyFailure(api(500, { error: "Internal" }), { hasOrder: false })).toEqual({ kind: "error", message: null });
  });
});
