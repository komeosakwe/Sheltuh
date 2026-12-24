import {
  CHECKOUT_CLOSED_LABEL,
  CHECKOUT_TIME_UP_TITLE,
  CHECKOUT_UNAVAILABLE_BODY,
  CHECKOUT_UNCONFIRMED_TITLE,
  checkoutClosedBody,
  checkoutSoldOutBody,
  checkoutSoldOutLabel,
  checkoutTimeUpBody,
} from "~/shared";
import { TICKETS_IN_BASKETS } from "../tickets-held";

/**
 * The native checkout's words (docs/design/app-fan-b4.md §6.2 to §6.4). The web's shared lib/checkout-pay.ts words
 * wherever they fit, so the two never disagree; the app's own where the web's name a page or a Stripe receipt the app
 * doesn't have. Every state that ends a checkout says whether the buyer was charged, and never says "you haven't been
 * charged" where that isn't known (confirming, processing, unconfirmed).
 */

export const NOT_CHARGED = "You haven’t been charged.";

export const CHECKOUT_TITLE = "Checkout";
/** The header's Back (App v8 E4): what it's called, and what it does once tickets are held (the X1 question first). */
export const BACK_LABEL = "Back";
export const YOUR_ORDER = "Your order";
export const FEE_ROW_LABEL = "Booking fee";
export const TOTAL = "Total";
export const YOUR_DETAILS = "Your details";
export const NAME_LABEL = "Name";
export const EMAIL_LABEL = "Email";
export const EMAIL_HINT = "Tickets and the receipt go to this email.";
/** Organisers see buyers' names and emails (docs/PROJECT_CONTEXT.md): buyers are told at checkout, with the policy. */
export const HOST_DETAILS_LEAD = "Your name and email are shared with the host of this event.";
export const PRIVACY_POLICY = "Privacy Policy";

/**
 * App v8 E4's Who's Going switch, done once the tickets are issued (PUT /events/{id}/going/me). On to start with
 * (the owner's decision, as E4 draws it); the help line says who sees what, and the buyer can turn it off.
 */
export const SHOW_GOING_TITLE = "Show me as going";
export const SHOW_GOING_HELP = "Your name and photo appear to other ticket holders, who can send you a message request.";

export const PAYMENT = "Payment";
export const CARD = "Card";
/** The card box's label: Stripe's one field takes the number, expiry and CVC together. */
export const CARD_DETAILS_LABEL = "Card details";
export const CARD_INCOMPLETE = "Enter your card number, expiry and CVC.";

/** The footer's Pay while the order is made and the payment goes through (App v8 C2). */
export const PAY_BUSY = "Paying…";
export const FREE_LABEL = "Get free tickets";
export const FREE_BUSY = "Booking…";
export const CHANGE_TICKETS = "Change tickets";
export const INCL_FEE_LINE = "incl. booking fee";
export const NO_FEE_LINE = "no booking fee";

/** "2 tickets": the footer's count (the people a paid order admits). */
export function ticketCount(people: number): string {
  return `${people} ${people === 1 ? "ticket" : "tickets"}`;
}

/** App v8 E4's terms line: the terms, then what the event's refund policy means for the buyer. */
export const PAID_LEGAL_LEAD = "By paying you agree to the";
export const FREE_LEGAL_LEAD = "By booking you agree to the";
export const TERMS_OF_USE = "Terms of use";
export const PURCHASE_TERMS = "Purchase terms";

/**
 * Whether the open order's tickets are held for the buyer, as the server says (OrderPaymentSummary `ticketsNotHeld`,
 * `seated`): all of them; only its seats (general admission beside them isn't); or none (a very large order, or the
 * holds were released), which go to whoever pays first. Null: the server hasn't said yet, so nothing is claimed.
 */
export type TicketHold = "held" | "seats" | "none";

/** The hold bar's words (App v8 E4), and the line under it for what isn't held (the web's own words). */
export const HOLD_LABELS: Record<TicketHold, string> = { held: "Tickets held for you", seats: "Seats held for you", none: "Time left to pay" };
export function notHeldLine(hold: TicketHold): string | null {
  if (hold === "none") return "These tickets aren’t held for you: they go to whoever pays first.";
  return hold === "seats" ? "Your other tickets aren’t held: they go to whoever pays first." : null;
}

/** App v8 X1: Back with an order open. Leaving cancels it, so anything held goes back on sale at once. */
export const LEAVE_TITLE = "Leave checkout?";
export const LEAVE = "Leave";
export const KEEP_BUYING = "Keep buying";
export function leaveBody(people: number, timeLeft: string, hold: TicketHold | null): string {
  if (timeLeft === "" || hold === null) return `If you leave, this order is cancelled. ${NOT_CHARGED}`;
  switch (hold) {
    case "held":
      return `We’re holding your ${ticketCount(people)} for ${timeLeft} more. If you leave, they go back on sale.`;
    case "seats":
      return `We’re holding your seats for ${timeLeft} more. If you leave, they go back on sale.`;
    case "none":
      return `Your tickets aren’t held, and you have ${timeLeft} left to pay. If you leave, this order is cancelled.`;
  }
}
/** What Leave does, for a screen reader. */
export function leaveHint(hold: TicketHold | null): string {
  if (hold === "held") return "Cancels the order. The tickets go back on sale.";
  return hold === "seats" ? "Cancels the order. The seats go back on sale." : "Cancels the order.";
}

/** App v8 AP3: the wallet refused the payment. */
export function walletFailedTitle(wallet: string): string {
  return `${wallet} didn’t go through`;
}
export function walletFailedBody(stripeMessage: string | null): string {
  const lead = stripeMessage?.trim();
  return `${lead ? `${/[.!?]$/.test(lead) ? lead : `${lead}.`} ` : ""}${NOT_CHARGED} Try again, or pay by card.`;
}
export const PAY_BY_CARD = "Pay by card";

/** App v8 C3: the bank's own check (3-D Secure), shown by Stripe while the payment waits on it. */
export const BANK_TITLE = "Check with your bank";
export function bankBody(total: string): string {
  return `Your bank wants to confirm this ${total} payment. Approve it in your banking app, or enter the code they sent you.`;
}
export const YOUR_BANK = "YOUR BANK";
export const BANK_WAITING = "Waiting for your bank…";

/** Said on the event page once an open order was cancelled by closing (§6.1). */
export const CHECKOUT_CLOSED_ANNOUNCEMENT = `Checkout closed. ${NOT_CHARGED}`;

/** The footer's notices (§6.3). */
export const CANCELLED_NOTICE = `Payment not completed. ${NOT_CHARGED}`;
export const FAILED_FALLBACK = "Payment didn’t go through.";
export const OFFLINE_NOTICE = `You’re offline. Check your connection, then try again. ${NOT_CHARGED}`;
export const RATE_LIMITED_NOTICE = `Too many tries. Wait a minute, then try again. ${NOT_CHARGED}`;
export const GENERIC_NOTICE = `Couldn’t start checkout. Try again. ${NOT_CHARGED}`;
export const SIGN_IN_NOTICE = `Sign in, then try again. ${NOT_CHARGED}`;
export const CONFIRM_EMAIL_NOTICE = `Confirm your email, then try again. ${NOT_CHARGED}`;

/** 409 `tickets_held` (general admission holds): the rest are in other people's checkouts, back if they don't buy. */
export const TICKETS_HELD_NOTICE = TICKETS_IN_BASKETS;
/** 503 `payment_provider_unavailable` on the payment read: nothing changed, and the screen asks again by itself. */
export const PAYMENT_BUSY_NOTICE = `Our payment provider’s busy. Trying again in a moment. ${NOT_CHARGED}`;
/** Still busy after the screen's own tries (the footer adds NOT_CHARGED). */
export const PAYMENT_STILL_BUSY = "Our payment provider’s still busy. Try again in a few minutes.";

/** Back after Stripe was busy, with the wallet chosen: the wallet's sheet waits for the buyer's own press. */
export function paymentBackNotice(wallet: string): string {
  return `Our payment provider’s back. Press ${wallet} to pay. ${NOT_CHARGED}`;
}

/**
 * Stripe's SDK threw, or couldn't say how the payment went: it may have gone through, so never "not charged". The
 * next press reads the payment again before anything else.
 */
export const PAYMENT_UNKNOWN_NOTICE = "We couldn’t confirm your payment. Check Tickets before trying again.";

/** A free booking's answer was lost, and it isn't clearly in Tickets: never "not booked". */
export const FREE_UNKNOWN_NOTICE = "We couldn’t tell if your booking went through. Check Tickets before you try again.";

/** An earlier free booking's answer was lost, and Tickets can't be read to look for it: nothing was sent this time. */
export const FREE_UNCHECKED_NOTICE = "We can’t check your tickets right now. Try again soon.";

/** Tickets from an earlier try turned up, and nothing was sent for these: what they have, and how to book these too. */
export function alreadyHaveNotice(have: number, more: number): string {
  return `You already have ${ticketCount(have)} for this event. To book ${more} more, press ${FREE_LABEL} again.`;
}

/** A declined card or a failed check: Stripe's own words, then the money. */
export function failedNotice(stripeMessage: string | null): string {
  const lead = stripeMessage?.trim() || FAILED_FALLBACK;
  return `${/[.!?]$/.test(lead) ? lead : `${lead}.`} ${NOT_CHARGED}`;
}

/** The server refused the tickets (stock, seats): its words, then what to do. */
export function stockNotice(serverMessage: string): string {
  const lead = serverMessage.trim();
  return `${/[.!?]$/.test(lead) ? lead : `${lead}.`} Change your tickets and try again.`;
}

/** The server's total differs from the one shown: the summary swaps, and the next Pay press presents the sheet. */
export function totalChangedNotice(total: string): string {
  return `The total is now ${total}.`;
}

/** The tickets were free when they were chosen, and the server says there's something to pay now (the order's cancelled). */
export const NOT_FREE_ANY_MORE = `These tickets aren’t free any more. ${NOT_CHARGED}`;

export interface OutcomeCopy {
  title: string;
  body: string;
}

/** Paying in the app is switched off (503): never the browser by itself, only on the buyer's press. */
export const WEB_ONLY: OutcomeCopy = {
  title: "You can’t pay in the app yet",
  body: `Paid tickets are sold on sheltuh.com.au for now. You’ll choose your tickets again there. ${NOT_CHARGED}`,
};
export const BUY_ON_WEB = "Buy on the website";

/** A free order made, its tickets not read yet. */
export const CONFIRMING_FREE: OutcomeCopy = { title: "Getting your tickets…", body: "This usually takes a few seconds." };
export const CONFIRMING: OutcomeCopy = { title: "Confirming your payment…", body: "This usually takes a few seconds." };
export const CONFIRMING_OFFLINE = "You’re offline. We’ll keep checking when you’re back.";
export const TRY_AGAIN = "Try again";

/**
 * App v8 E5: "You’re going." (the web's "Share that you’re going." when there's a card to share) and "2 tickets are in Tickets. Tell people — that’s how they find the night." (n counts
 * people). The Figma's "and your Wallet" waits for wallet passes in the app (the app can't sign one).
 */
export function doneCopy(people: number, shareable = true): OutcomeCopy {
  const tickets = `${people === 1 ? "1 ticket is" : `${people} tickets are`} in Tickets.`;
  return shareable
    ? { title: "Share that you’re going.", body: `${tickets} Tell people — that’s how they find the night.` }
    : { title: "You’re going.", body: tickets };
}

/** The moment before E5, as the web's BookedSharePrompt: what they've booked, and where the tickets went. */
export const YOURE_IN = "You’re in.";
export const CONTINUE = "Continue";
export function ticketsSentTo(people: number, email: string): string {
  return `${people === 1 ? "Ticket" : "Tickets"} sent to ${email}.`;
}

/** E5's actions. */
export const SHARE_TO_STORY = "Share to story";
export const OPENING_STORY = "Opening…";
export const COPY_LINK = "Copy event link";
export const LINK_COPIED = "Link copied.";
export const COPY_FAILED = "Couldn’t copy the link. Try again.";
export const SHARE_EVENT = "Share event";
export const ADD_TO_CALENDAR = "Add to calendar";
export const CLOSE = "Close";

export const PROCESSING: OutcomeCopy = {
  title: "Your payment is processing",
  body: "We’ll email your tickets once it clears, and they’ll show in Tickets. You won’t be charged twice.",
};
/** A free order made, whose tickets still can't be shown: nothing was paid, so nothing about a payment. */
export const BOOKED_FREE: OutcomeCopy = { title: "Your tickets are booked", body: "We couldn’t show them here just now. Look in Tickets, and we’ll email them too." };
export const TIME_UP: OutcomeCopy = { title: CHECKOUT_TIME_UP_TITLE, body: checkoutTimeUpBody(false) };
/** The app's wording of CHECKOUT_UNCONFIRMED_BODY: there's no Stripe receipt, so Tickets and the email. Never "not charged". */
export const UNCONFIRMED: OutcomeCopy = { title: CHECKOUT_UNCONFIRMED_TITLE, body: "Check Tickets and your email before trying again." };
export function soldOutCopy(seated: boolean): OutcomeCopy {
  return { title: "These tickets have just sold out", body: checkoutSoldOutBody(seated) };
}
export const UNAVAILABLE: OutcomeCopy = { title: "This checkout has closed", body: CHECKOUT_UNAVAILABLE_BODY };
export function closedCopy(seated: boolean): OutcomeCopy {
  return { title: "This checkout has closed", body: checkoutClosedBody(seated) };
}
/**
 * Closed (reason `ended`) after a card was declined here: the server closes a checkout after too many declines
 * (lib/server/handlers/orders.ts APP_DECLINE_LIMITS) without saying that's why. So this says only what's known, the
 * decline and the closing, never "your time ran out", and holds true if it closed for another reason too.
 */
export const CARD_DECLINED: OutcomeCopy = {
  title: "Your card was declined",
  body: `This checkout has closed after a declined card. ${NOT_CHARGED} Try another card, or ask your bank why.`,
};
export function couldntReserveCopy(eventTitle: string): OutcomeCopy {
  return {
    title: "We couldn’t reserve your tickets",
    body: `${eventTitle} sold out or stopped taking bookings before your payment was confirmed. You’re being refunded in full. No tickets were issued.`,
  };
}
export const ORDER_FAILED: OutcomeCopy = {
  title: "Something went wrong",
  body: "This order couldn’t be completed. If you were charged, you’ll be refunded in full.",
};
export const NOT_FOUND: OutcomeCopy = { title: "We couldn’t find that order", body: "If you were charged, check Tickets and your email." };
/** The same two for a free order. */
export const ORDER_FAILED_FREE: OutcomeCopy = { title: "Something went wrong", body: "This booking couldn’t be completed. Check Tickets and your email before booking again." };
export const NOT_FOUND_FREE: OutcomeCopy = { title: "We couldn’t find that booking", body: "Check Tickets and your email before booking again." };
export const CARD_PAYMENTS_OFF: OutcomeCopy = { title: "Card payments aren’t available right now", body: `${NOT_CHARGED} Try again later.` };
/** This build can't load Stripe's module (an Expo Go without it, the web): said instead of crashing. */
export const CARD_PAYMENTS_UNAVAILABLE: OutcomeCopy = {
  title: "Card payments aren’t available",
  body: `This version of the app can’t take payments. ${NOT_CHARGED}`,
};
export function checkInboxCopy(email: string | undefined, hours: number): OutcomeCopy {
  const to = email ? `to ${email}` : "to your email";
  return {
    title: "Check your inbox",
    body: `We sent a link ${to}. Press Confirm in the email within ${hours} ${hours === 1 ? "hour" : "hours"}. Tickets aren’t held until you confirm.`,
  };
}

export const BACK_TO_EVENT = CHECKOUT_CLOSED_LABEL;
export const START_AGAIN = "Start again";
export const VIEW_IN_TICKETS = "View in Tickets";
export const VIEW_TICKETS = "View tickets";
export const DONE = "Done";
export { checkoutSoldOutLabel };

/** The alert when closing found the order already paid (§6.2). */
export const PAID_WHILE_CLOSING_TITLE = "Your payment went through";
export const PAID_WHILE_CLOSING_BODY = "Your tickets are in Tickets.";

/**
 * At the next launch, an order the app was closed on (PendingPaymentCheck.tsx): paid after all, or still open. Open, a
 * bank's approval may still be on its way, so it's never "not charged".
 */
export function paidMeanwhileBody(eventTitle: string): string {
  return `Your tickets for ${eventTitle} are in Tickets.`;
}
export const PENDING_OPEN_TITLE = "Your payment didn’t finish";
export function pendingOpenBody(eventTitle: string): string {
  return `We haven’t received a payment for ${eventTitle}. If your bank asked you to approve it, do that, then check again. If not, cancel the order and start again.`;
}
export const CHECK_AGAIN = "Check again";
export const CANCEL_ORDER = "Cancel order";
export const NOT_NOW = "Not now";
export const ORDER_CANCELLED_TITLE = "Order cancelled";
export const CANCEL_FAILED_TITLE = "Couldn’t cancel the order";
export const CANCEL_FAILED_BODY = "Check your connection, then try again. An order that isn’t paid closes by itself.";
