import { ApiError } from "~/api/client";
import { checkoutErrorCode } from "~/api/checkout";
import { clockOffsetMs, formatAudExact, formatSeatLine, localDeadline, PROMO_TEXT, type CustomerOrder, type CustomerOrderLookup, type OrderPaymentLookup } from "~/shared";
import {
  alreadyHaveNotice,
  CANCELLED_NOTICE,
  CONFIRM_EMAIL_NOTICE,
  FREE_UNCHECKED_NOTICE,
  FREE_UNKNOWN_NOTICE,
  GENERIC_NOTICE,
  NOT_CHARGED,
  OFFLINE_NOTICE,
  PAYMENT_BUSY_NOTICE,
  PAYMENT_UNKNOWN_NOTICE,
  RATE_LIMITED_NOTICE,
  SIGN_IN_NOTICE,
  failedNotice,
  paymentBackNotice,
  stockNotice,
  totalChangedNotice,
  type TicketHold,
} from "./checkout-copy";
import type { SummaryFigures } from "./checkout-draft";
import type { PayMethod, PayResult } from "./native-pay";

/**
 * The native checkout's phases (docs/design/app-fan-b4.md §6.2, §6.3), as a reducer: every transition is pure and
 * Jest-tested (__tests__/checkout-machine.test.ts). The screen (CheckoutScreen.tsx) runs the calls and feeds their
 * answers in; this decides what's shown. The order id lives here, in memory only (a credential).
 *
 * details → starting → (paying → confirming → done) | open (cancelled, failed, total changed) | an outcome.
 */

export type Phase = "details" | "starting" | "paying" | "open" | "confirming" | "outcome";

export type Outcome =
  | { kind: "done"; order: CustomerOrder }
  | { kind: "processing" }
  | { kind: "time_up" }
  | { kind: "unconfirmed" }
  | { kind: "sold_out"; seated: boolean }
  | { kind: "unavailable" }
  | { kind: "closed"; seated: boolean }
  /** Closed early, after a card was declined here (the server's limit on declines gives no reason of its own). */
  | { kind: "declined" }
  | { kind: "couldnt_reserve"; eventTitle: string }
  | { kind: "order_failed" }
  | { kind: "not_found" }
  | { kind: "card_payments_off" }
  | { kind: "stripe_unavailable" }
  | { kind: "check_inbox"; hours: number }
  /** Paying in the app is switched off (503): said, with the website's checkout as the buyer's own choice. */
  | { kind: "web_only" };

export type NoticeKind =
  | "cancelled"
  | "failed"
  | "total_changed"
  | "stock"
  | "held"
  | "busy"
  /** Stripe's busy spell is over, and the wallet waits for the buyer's press (never opened by itself). */
  | "ready"
  /** The SDK couldn't say how the payment went (PayResult `unknown`), or a free booking's answer was lost. */
  | "unknown"
  | "already"
  | "offline"
  | "rate_limited"
  | "sign_in"
  | "confirm_email"
  | "error";

export interface Notice {
  kind: NoticeKind;
  text: string;
  /** `danger` for a refusal or failure (role alert); `muted` for a cancel, which isn't one. */
  tone: "muted" | "danger" | "foreground";
}

export interface CheckoutState {
  phase: Phase;
  /** The order this checkout made (`ord_…`): a credential, never logged or put in a route. */
  orderId: string | null;
  /** What the summary shows: the draft's figures until the server has priced the order, then the server's. */
  figures: SummaryFigures;
  /** The figures are the server's (`…/payment` answered `open`). */
  serverPriced: boolean;
  /** The pay deadline on this phone's clock (ms), once the server has given it. */
  deadline: number | null;
  /** Whether the tickets are held until then (the server's word); null until it has said. */
  hold: TicketHold | null;
  /** A card or wallet payment was declined on this order. */
  declined: boolean;
  notice: Notice | null;
  nameError: string | null;
  /** Show "Change tickets" (the server refused the tickets). */
  changeTickets: boolean;
  outcome: Outcome | null;
  /** Confirming, and three reads in a row didn't get an answer. */
  confirmOffline: boolean;
  /**
   * The wallet (Apple Pay, Google Pay) refused the payment (App v8 AP3: "Apple Pay didn't go through"): Stripe's words
   * if it gave some. Shown as a dialog until the buyer picks Try again or Pay by card.
   */
  walletFailure: { message: string | null } | null;
}

/** Why a call failed, as the screen tells it (classifyFailure). */
export type Failure =
  | { kind: "offline" }
  | { kind: "rate_limited" }
  | { kind: "signed_out" }
  | { kind: "unverified" }
  | { kind: "sheet_off" }
  | { kind: "card_payments_off" }
  | { kind: "unavailable" }
  | { kind: "stock"; message: string }
  /**
   * What's on sale isn't what the buyer chose from, in the server's words: 409 `tickets_held` (enough are unsold, but
   * the rest are in other people's checkouts: general admission holds) or `ticket_locked` (it opens after another).
   */
  | { kind: "held"; message: string }
  /**
   * 503 `payment_provider_unavailable` on the order's payment read (or its cancel): Stripe's busy. Nothing changed;
   * the screen asks again after `retryAfterMs` (the server's Retry-After), and Pay stays.
   */
  | { kind: "busy"; retryAfterMs: number | null }
  /** Free tickets whose answer was lost, and that can't be found in the account's tickets: maybe booked, maybe not. */
  | { kind: "maybe_booked" }
  /** An earlier free booking turned up, and these tickets weren't asked for: how many they have, and how many more these are. */
  /** An earlier free booking may be there, but the account's tickets can't be read: nothing was sent. */
  | { kind: "tickets_unread" }
  | { kind: "already_booked"; have: number; more: number }
  | { kind: "name"; message: string }
  | { kind: "not_found" }
  /** 409 checkout_other_client / checkout_expired: start a new attempt (a new key) once, silently. */
  | { kind: "new_attempt" }
  | { kind: "cancelled" }
  | { kind: "error"; message: string | null };

export type CheckoutEvent =
  | { type: "start" }
  | { type: "name_error"; message: string }
  | { type: "order_created"; orderId: string }
  | { type: "payment"; lookup: OrderPaymentLookup; receivedAt: number }
  /** The wallet's sheet is up, or the card is being confirmed (App v8 C2, "Paying…"). */
  | { type: "presented" }
  | { type: "paid"; result: PayResult; via: PayMethod }
  | { type: "wallet_failure_seen" }
  /** Stripe answered again after `busy`, and the order's still open: the busy notice gives way to `ready`. */
  | { type: "busy_over"; wallet: string }
  | { type: "order"; order: CustomerOrderLookup }
  | { type: "confirm_offline"; offline: boolean }
  /** A free order not issued yet, or processing that resumes: watch the order. */
  | { type: "confirming" }
  | { type: "processing" }
  | { type: "time_up" }
  | { type: "confirmation_sent"; hours: number }
  | { type: "stripe_missing" }
  /** The server can't take the promo code any more: it's gone, and these are the tickets without it. */
  | { type: "promo_removed"; figures: SummaryFigures }
  | { type: "failure"; failure: Failure };

export function initialCheckout(figures: SummaryFigures): CheckoutState {
  return {
    phase: "details",
    orderId: null,
    figures,
    serverPriced: false,
    deadline: null,
    hold: null,
    declined: false,
    notice: null,
    nameError: null,
    changeTickets: false,
    outcome: null,
    confirmOffline: false,
    walletFailure: null,
  };
}

/** Free: nothing to pay, so no sheet and no countdown (§6.4). */
export function isFree(state: CheckoutState): boolean {
  return state.figures.totalCents === 0;
}

/** Back is offered (and Android back works): never while the order is being made or the payment is under way (§6.2). */
export function canClose(state: CheckoutState): boolean {
  return state.phase !== "starting" && state.phase !== "paying";
}

/** Closing cancels the order: it exists, and the buyer hasn't paid or started paying (§6.2). */
export function closeCancels(state: CheckoutState): boolean {
  return state.orderId !== null && (state.phase === "open" || state.phase === "details");
}

/** The countdown shows: an order with a deadline, still payable. */
export function showsCountdown(state: CheckoutState): boolean {
  return state.deadline !== null && (state.phase === "open" || state.phase === "starting" || state.phase === "paying");
}

/** Where a failure while starting leaves the buyer: the order's open checkout, or the details before it. */
function backFromStarting(state: CheckoutState): Phase {
  return state.orderId ? "open" : "details";
}

function outcome(state: CheckoutState, result: Outcome): CheckoutState {
  return { ...state, phase: "outcome", outcome: result, notice: null, changeTickets: false, walletFailure: null };
}

function withNotice(state: CheckoutState, notice: Notice): CheckoutState {
  return { ...state, phase: state.phase === "starting" || state.phase === "paying" ? backFromStarting(state) : state.phase, notice };
}

/**
 * The server's summary as the screen shows it. A line the server priced exactly as the draft did keeps the draft's
 * booking fee (lib/fees.ts, through checkout/selection.ts), so "Your order" can still show it on its own row; the app
 * never works a fee out of a server's price.
 */
function serverFigures(lookup: Extract<OrderPaymentLookup, { status: "open" }>, before: SummaryFigures): SummaryFigures {
  const unused = [...before.lines];
  return {
    lines: lookup.lines.map((line, index) => {
      const same = unused.findIndex(
        (old) => old.feeCents !== undefined && old.name === line.ticketTypeName && old.quantity === line.quantity && old.lineTotalCents === line.lineTotalCents,
      );
      const { feeCents, discountCents } = (same === -1 ? undefined : unused.splice(same, 1)[0]) ?? {};
      return {
        key: `${index}:${line.ticketTypeName}`,
        name: line.ticketTypeName,
        quantity: line.quantity,
        unitTotalCents: line.unitTotalCents,
        lineTotalCents: line.lineTotalCents,
        buyerPaysFee: line.buyerPaysFee,
        ...(feeCents !== undefined ? { feeCents } : {}),
        ...(discountCents !== undefined && lookup.promoCode ? { discountCents } : {}),
        ...(line.admits ? { admits: line.admits } : {}),
        ...(line.seats && line.seats.length > 0 ? { seats: line.seats.map((seat) => formatSeatLine(seat)) } : {}),
      };
    }),
    totalCents: lookup.totalCents,
    buyerFeeCents: lookup.buyerFeeCents,
    ...(lookup.promoCode ? { promoCode: lookup.promoCode } : {}),
  };
}

/** The outcome of a `…/payment` answer that isn't `open`. */
function paymentOutcome(state: CheckoutState, lookup: Exclude<OrderPaymentLookup, { status: "open" }>): CheckoutState {
  switch (lookup.status) {
    case "processing":
      return lookup.delayed ? outcome(state, { kind: "processing" }) : { ...state, phase: "confirming", notice: null, outcome: null, confirmOffline: false };
    case "done":
      return { ...state, phase: "confirming", notice: null, outcome: null, confirmOffline: false };
    case "sold_out":
      return outcome(state, { kind: "sold_out", seated: lookup.seated });
    case "closed":
      switch (lookup.reason) {
        case "time_up":
          return outcome(state, { kind: "time_up" });
        case "unavailable":
          return outcome(state, { kind: "unavailable" });
        case "unconfirmed":
          return outcome(state, { kind: "unconfirmed" });
        default:
          return outcome(state, state.declined ? { kind: "declined" } : { kind: "closed", seated: lookup.seated });
      }
  }
}

/**
 * What the order holds: everything, only its seats, or nothing (OrderPaymentSummary `ticketsHeld`, about its general
 * admission tickets; its seats always are). Null when the server doesn't say: nothing is claimed.
 */
function holdOf(lookup: Extract<OrderPaymentLookup, { status: "open" }>): TicketHold | null {
  if (!lookup.seated) return lookup.ticketsHeld === undefined ? null : lookup.ticketsHeld ? "held" : "none";
  if (lookup.ticketsHeld !== undefined) return lookup.ticketsHeld ? "held" : "seats";
  return lookup.lines.every((line) => line.seats && line.seats.length > 0) ? "held" : null;
}

/** The outcome of a settled order (anything but `pending`). */
export function outcomeOfOrder(order: CustomerOrder): Outcome {
  if (order.status === "paid") return { kind: "done", order };
  if (order.status === "oversold_refund_required" || order.refundReason === "oversold") {
    return { kind: "couldnt_reserve", eventTitle: order.eventTitle };
  }
  return { kind: "order_failed" };
}

/** No checkout on screen: an order looked up after the app was closed on it (check-pending.ts). */
const NO_CHECKOUT = initialCheckout({ lines: [], totalCents: 0, buyerFeeCents: 0 });

/** What a payment that isn't `open` came to; null while only the order can say (paid, or going through). */
export function outcomeOfPayment(lookup: Exclude<OrderPaymentLookup, { status: "open" }>): Outcome | null {
  return paymentOutcome(NO_CHECKOUT, lookup).outcome;
}

export function checkoutReducer(state: CheckoutState, event: CheckoutEvent): CheckoutState {
  switch (event.type) {
    case "start":
      return { ...state, phase: "starting", notice: null, nameError: null, changeTickets: false, walletFailure: null };
    case "name_error":
      return { ...state, phase: backFromStarting(state), nameError: event.message };
    case "order_created":
      return { ...state, orderId: event.orderId };
    case "payment": {
      const { lookup } = event;
      if (lookup.status !== "open") return paymentOutcome(state, lookup);
      const deadline = localDeadline(lookup.expiresAt, clockOffsetMs(lookup.serverTime, event.receivedAt));
      const figures = serverFigures(lookup, state.figures);
      const next = { ...state, figures, serverPriced: true, deadline: Number.isFinite(deadline) ? deadline : state.deadline, hold: holdOf(lookup) };
      if (!lookup.paymentSheet) return withNotice(next, { kind: "error", text: GENERIC_NOTICE, tone: "danger" });
      // The total isn't the one shown: the buyer sees the new one first, and the next Pay press presents (ACL).
      if (lookup.totalCents !== state.figures.totalCents) {
        return {
          ...next,
          phase: state.phase === "starting" ? "open" : state.phase,
          notice: { kind: "total_changed", text: totalChangedNotice(formatAudExact(lookup.totalCents)), tone: "foreground" },
        };
      }
      return next;
    }
    case "presented":
      return { ...state, phase: "paying" };
    case "paid":
      switch (event.result.kind) {
        case "completed":
          return { ...state, phase: "confirming", notice: null, confirmOffline: false, walletFailure: null };
        case "canceled":
          return { ...state, phase: "open", notice: { kind: "cancelled", text: CANCELLED_NOTICE, tone: "muted" } };
        case "failed":
          // The wallet's refusal is AP3's dialog; a card's is the footer's notice.
          if (event.via === "wallet") return { ...state, phase: "open", declined: true, notice: null, walletFailure: { message: event.result.message } };
          return { ...state, phase: "open", declined: true, notice: { kind: "failed", text: failedNotice(event.result.message), tone: "danger" } };
        case "unknown":
          // Not AP3's dialog either way: it says "not charged", which isn't known here.
          return { ...state, phase: "open", walletFailure: null, notice: { kind: "unknown", text: PAYMENT_UNKNOWN_NOTICE, tone: "danger" } };
      }
      return state;
    case "busy_over":
      return state.phase === "open" && state.notice?.kind === "busy"
        ? { ...state, notice: { kind: "ready", text: paymentBackNotice(event.wallet), tone: "foreground" } }
        : state;
    case "wallet_failure_seen":
      return { ...state, walletFailure: null };
    case "order":
      if (event.order.status === "pending") return state.phase === "confirming" ? { ...state, confirmOffline: false } : state;
      return outcome(state, outcomeOfOrder(event.order));
    case "confirm_offline":
      return state.phase === "confirming" ? { ...state, confirmOffline: event.offline } : state;
    case "confirming":
      return { ...state, phase: "confirming", notice: null, outcome: null, confirmOffline: false };
    case "processing":
      return outcome(state, { kind: "processing" });
    case "time_up":
      return outcome(state, { kind: "time_up" });
    case "confirmation_sent":
      return outcome(state, { kind: "check_inbox", hours: event.hours });
    case "stripe_missing":
      return outcome(state, { kind: "stripe_unavailable" });
    case "promo_removed":
      return withNotice({ ...state, figures: event.figures }, { kind: "total_changed", text: PROMO_TEXT.removed, tone: "danger" });
    case "failure":
      return applyFailure(state, event.failure);
  }
}

function applyFailure(state: CheckoutState, failure: Failure): CheckoutState {
  switch (failure.kind) {
    case "offline":
      return withNotice(state, { kind: "offline", text: OFFLINE_NOTICE, tone: "danger" });
    case "rate_limited":
      return withNotice(state, { kind: "rate_limited", text: RATE_LIMITED_NOTICE, tone: "danger" });
    case "signed_out":
      return withNotice(state, { kind: "sign_in", text: SIGN_IN_NOTICE, tone: "foreground" });
    case "unverified":
      return withNotice(state, { kind: "confirm_email", text: CONFIRM_EMAIL_NOTICE, tone: "foreground" });
    case "sheet_off":
      return outcome(state, { kind: "web_only" });
    case "card_payments_off":
      return outcome(state, { kind: "card_payments_off" });
    case "unavailable":
      return outcome(state, { kind: "unavailable" });
    case "not_found":
      return outcome(state, { kind: "not_found" });
    case "stock":
      return { ...withNotice(state, { kind: "stock", text: stockNotice(failure.message), tone: "danger" }), changeTickets: true };
    case "held":
      return { ...withNotice(state, { kind: "held", text: failure.message, tone: "foreground" }), changeTickets: true };
    case "busy":
      return withNotice(state, { kind: "busy", text: PAYMENT_BUSY_NOTICE, tone: "foreground" });
    case "maybe_booked":
      return withNotice(state, { kind: "unknown", text: FREE_UNKNOWN_NOTICE, tone: "danger" });
    case "tickets_unread":
      return withNotice(state, { kind: "unknown", text: FREE_UNCHECKED_NOTICE, tone: "danger" });
    case "already_booked":
      return withNotice(state, { kind: "already", text: alreadyHaveNotice(failure.have, failure.more), tone: "foreground" });
    case "name":
      return { ...state, phase: backFromStarting(state), nameError: failure.message };
    case "cancelled":
      return { ...state, phase: backFromStarting(state) };
    case "new_attempt":
    case "error":
      return withNotice(state, {
        kind: "error",
        text: failure.kind === "error" && failure.message ? `${/[.!?]$/.test(failure.message) ? failure.message : `${failure.message}.`} ${NOT_CHARGED}` : GENERIC_NOTICE,
        tone: "danger",
      });
  }
}

/** The fields whose refusal is about the tickets chosen (stock, limits, seats), not the buyer. */
const BUYER_FIELDS = new Set(["buyerName", "buyerEmail", "paymentUi", "trackingCode", "supportCents"]);

/**
 * What a failed call means for the buyer (§6.3's table): ApiError's status, `code` and `fieldErrors`. A 503 with
 * `fieldErrors.paymentUi` is the server's switch for paying in the app (APP_PAYMENT_SHEET off): said, with the
 * website's checkout offered. Any other 503 without a code is card payments not configured; `payment_provider_unavailable` (Stripe
 * didn't answer) is worth another press, or with an order, `busy`: asked again after the server's Retry-After. A 409
 * `tickets_held` (general admission holds) or `ticket_locked` keeps the server's words, which say what to do: try again in
 * a few minutes, or change the tickets.
 */
export function classifyFailure(err: unknown, { hasOrder }: { hasOrder: boolean }): Failure {
  if (!(err instanceof ApiError)) {
    return err instanceof Error && err.name === "AbortError" ? { kind: "cancelled" } : { kind: "error", message: null };
  }
  const code = checkoutErrorCode(err);
  const fields = err.fieldErrors ?? {};
  switch (err.status) {
    case 0:
      return { kind: "offline" };
    case 401:
      return { kind: "signed_out" };
    case 403:
      return { kind: "unverified" };
    case 404:
      return hasOrder ? { kind: "not_found" } : { kind: "unavailable" };
    case 429:
      // The account's own app checkout limits last an hour or a day, so the server's words, not "Wait a minute".
      if (code === "account_rate_limited" || code === "account_declines_limited") return { kind: "error", message: err.message };
      return { kind: "rate_limited" };
    case 503:
      if (fields.paymentUi) return { kind: "sheet_off" };
      // With an order: its payment read (or cancel) found Stripe busy, so the screen asks again after Retry-After.
      if (code === "payment_provider_unavailable") return hasOrder ? { kind: "busy", retryAfterMs: err.retryAfterMs } : { kind: "error", message: null };
      return { kind: "card_payments_off" };
  }
  if (err.status === 409 && (code === "checkout_other_client" || code === "checkout_expired")) return { kind: "new_attempt" };
  if (err.status === 409 && (code === "tickets_held" || code === "ticket_locked")) return { kind: "held", message: err.message };
  if (fields.buyerName) return { kind: "name", message: fields.buyerName };
  const ticketMessages = Object.entries(fields)
    .filter(([field]) => !BUYER_FIELDS.has(field))
    .map(([, message]) => message);
  // The code is good, but not for this basket, or not just now: the server's words, and the way on without it.
  if (fields.promoCode && code !== "promo_code_invalid") return { kind: "stock", message: `${fields.promoCode} ${PROMO_TEXT.goWithout}` };
  if (ticketMessages.length > 0) return { kind: "stock", message: ticketMessages.join(" ") };
  if (err.status === 409 && code !== "checkout_completed" && code !== "checkout_in_progress") return { kind: "stock", message: err.message };
  if (fields.buyerEmail) return { kind: "error", message: fields.buyerEmail };
  return { kind: "error", message: err.status >= 500 ? null : err.message };
}
