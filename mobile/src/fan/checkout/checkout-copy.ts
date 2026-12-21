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

/**
 * The native checkout's words (docs/design/app-fan-b4.md §6.2 to §6.4). The web's shared lib/checkout-pay.ts words
 * wherever they fit, so the two never disagree; the app's own where the web's name a page or a Stripe receipt the app
 * doesn't have. Every state that ends a checkout says whether the buyer was charged, and never says "you haven't been
 * charged" where that isn't known (confirming, processing, unconfirmed).
 */

export const NOT_CHARGED = "You haven’t been charged.";

export const CHECKOUT_TITLE = "Checkout";
export const CLOSE_LABEL = "Close checkout";
export const YOUR_ORDER = "Your order";
export const YOUR_DETAILS = "Your details";
export const NAME_LABEL = "Your name";
export const EMAIL_HINT = "Your tickets are sent here and kept in Tickets.";
export const REFUND_POLICY_LABEL = "Refund policy";

export const PAY_BUSY = "Starting checkout…";
export const FREE_LABEL = "Get free tickets";
export const FREE_BUSY = "Booking…";
export const CHANGE_TICKETS = "Change tickets";

export const PAID_LEGAL_LEAD = "By paying you agree to the";
export const FREE_LEGAL_LEAD = "By booking you agree to the";
export const CARD_DETAILS_NOTE = "Card details go to Stripe, not Sheltüh.";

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

/** Shown while paying in the app is switched off and the web's checkout opens instead. */
export const OPENING_WEB_TITLE = "Opening checkout on sheltuh.com.au";
export const OPENING_WEB_BODY = `Paying in the app isn’t available right now, so checkout opens on the website. ${NOT_CHARGED}`;

export interface OutcomeCopy {
  title: string;
  body: string;
}

export const CONFIRMING: OutcomeCopy = { title: "Confirming your payment…", body: "This usually takes a few seconds." };
export const CONFIRMING_OFFLINE = "You’re offline. We’ll keep checking when you’re back.";
export const TRY_AGAIN = "Try again";

/** "You're going" (P4): "2 tickets for Neon Static. We've emailed them to you@example.com too." */
export function doneCopy(people: number, eventTitle: string, email: string | undefined): OutcomeCopy {
  const tickets = `${people} ${people === 1 ? "ticket" : "tickets"} for ${eventTitle}.`;
  return { title: "You’re going", body: email ? `${tickets} We’ve emailed them to ${email} too.` : `${tickets} We’ve emailed them to you too.` };
}

export const PROCESSING: OutcomeCopy = {
  title: "Your payment is processing",
  body: "We’ll email your tickets once it clears, and they’ll show in Tickets. You won’t be charged twice.",
};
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
