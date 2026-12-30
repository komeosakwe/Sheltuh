"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/Button";
import Flame from "@/components/ui/Flame";
import { Notice } from "@/components/ui/Section";
import { revealTickets, TICKETS_HEADING_ID, useSetBuyBar } from "@/components/checkout/BuyBar";
import { InfoIcon, LockIcon } from "@/components/checkout/icons";
import BuyerEmailField from "@/components/checkout/BuyerEmailField";
import BuyerNameField from "@/components/checkout/BuyerNameField";
import PromoCodeField from "@/components/checkout/PromoCodeField";
import SupportSheltuh, { SupportSummaryLine } from "@/components/checkout/SupportSheltuh";
import { PROMO_TEXT, promoCodeMessage, promoNote, usePromoCode } from "@/components/checkout/usePromoCode";
import WaitlistBlock from "@/components/waitlist/WaitlistBlock";
import { checkoutErrorCode } from "@/lib/api/checkout-attempt";
import { ApiError, isApiConfigured } from "@/lib/api/client";
import { rememberCheckoutStarted, track } from "@/lib/analytics";
import { googleTagCheckoutStarted } from "@/lib/google-tag";
import { createCheckoutSession } from "@/lib/api/orders";
import { MAX_FREE_TICKETS_PER_ORDER, SEAT_HOLD, type PromoCodeLookup } from "@/lib/api/types";
import { buyerNameError } from "@/lib/buyer-details";
import { buyerEmailError, emailSuggestionOf } from "@/lib/buyer-email";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { calculateOrderSummary, describeBookingFee, describeBookingFeeNote, sumOrderSummaries } from "@/lib/fees";
import { formatAud, formatAudExact } from "@/lib/format";
import { formatTicketHeadline, getTicketBuyerTotalCents, hasPaidTicketType, isSoldOut } from "@/lib/pricing";
import { clampFreeTickets, promoDiscountCents, withPromoPrices } from "@/lib/promo-basket";
import { peekPendingCheckout, releasePendingCheckout, rememberHeldCheckout, rememberPendingCheckout } from "@/lib/seating/pending-checkout";
import { rememberSharePrompt } from "@/lib/share-prompt";
import { admitsOf, groupSavingLabel, groupTicketsLabel, isGroupTicket, peopleFor } from "@/lib/ticket-groups";
import {
  FREE_TICKETS_LIMIT_TEXT,
  freeTicketsIn,
  isLow,
  opensWhenText,
  ownLimit,
  ownLimitHint,
  stepperLimit,
  stillBookable,
  takenOutText,
  type Quantities,
} from "@/lib/ticket-limits";
import {
  isEmptyOther,
  NO_SUPPORT,
  supportAddedHint,
  supportCentsOf,
  supportErrorOf,
  totalIncludesWords,
  type SupportChoice,
} from "@/lib/support-choice";
import { isSupportSheltuhEnabled } from "@/lib/support";
import { getTrackingRef } from "@/lib/tracking-ref";
import type { SheltuhEvent, TicketType } from "@/lib/types";

const NAME_FIELD_ID = "buyer-name";

/** Back from the payment page: the tickets the checkout held are free again (lib/seating/pending-checkout.ts). */
const TICKETS_RELEASED = "You left the payment page, so the tickets held for you have been released. You weren’t charged.";
/** …the release couldn't be done yet: it's tried again at Checkout, and the hold lapses anyway. */
const TICKETS_RELEASE_FAILED = `Couldn’t release the tickets from your last checkout. We’ll retry at Checkout, and they’re released within ${SEAT_HOLD.holdMinutes} minutes anyway. You weren’t charged.`;
/** …it failed again at Checkout, and without them there weren't enough tickets left for the new one. */
const TICKETS_STILL_HELD = `Your last checkout is still holding its tickets, and there aren’t enough others left. Try Checkout again in a moment; they’re released within ${SEAT_HOLD.holdMinutes} minutes anyway. You weren’t charged.`;
/** The email was edited while this tab's last checkout was being released: nothing was sent. */
const EMAIL_CHANGED_AT_CHECKOUT = "Your email changed while we were getting your checkout ready. Check it, then press Checkout again.";
/**
 * A row's quantity stepper's − and + (the owner's event reference, 13 Nov 2026): 44px squares joined into one
 * bordered control with the count between them. Fixed in px (size-stepper), so with very large text the stepper
 * still fits a 320px row (only its glyphs grow). aria-disabled (not disabled) keeps focus on them at 0 and at the cap.
 */
const quantityButtonClass =
  "flex size-stepper shrink-0 items-center justify-center bg-card text-xl leading-none text-foreground motion-safe:transition-colors hover:bg-surface aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:hover:bg-card";

/** What a quantity of `ticket` is called to a screen reader: "3", or for a group ticket "2 groups, 8 tickets". */
function quantityWords(ticket: TicketType, quantity: number): string {
  if (!isGroupTicket(ticket)) return String(quantity);
  return `${quantity} ${quantity === 1 ? "group" : "groups"}, ${groupTicketsLabel(peopleFor(ticket, quantity))}`;
}

/** Focus to the tickets section's heading, when what had it has gone from the page. */
function focusTicketsTitle() {
  const heading = document.getElementById(TICKETS_HEADING_ID);
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView?.({ block: "nearest" });
}

function orderTotalCents(ticketTypes: TicketType[], quantities: Quantities): number {
  return sumOrderSummaries(
    ticketTypes.map((t) => calculateOrderSummary(t.priceCents, quantities[t.id] ?? 0, t.feePolicy)),
  ).totalCents;
}

/**
 * The general admission ticket selector. Never sells a seated tier (reserved
 * seating): those are only bought by choosing seats on the seat page, so
 * they're left out here even if an event with a seat map reaches it.
 * `onTicketsReleased`: this buyer's own held tickets were just released, or a
 * checkout was refused because what's on sale has changed, so the event
 * should be read again; false when it couldn't be.
 */
export default function TicketSelector({
  event,
  onTicketsReleased,
  now,
}: {
  event: SheltuhEvent;
  onTicketsReleased?: () => Promise<boolean>;
  /** The time "ended" is read against (ms since the epoch); absent: now. See EventDetailsView's `now`. */
  now?: number;
}) {
  // Without a promo code: only the code's box, the Tickets lines and the discount line are about these prices.
  const fullPriceTypes = useMemo(() => event.ticketTypes.filter((ticket) => !ticket.seated), [event.ticketTypes]);
  // The promo code in use, with the server's prices for it, so every figure below follows (components/checkout/usePromoCode.ts).
  const [promo, setPromo] = useState<PromoCodeLookup | null>(null);
  const promoBox = usePromoCode(event);
  const ticketTypes = useMemo(() => withPromoPrices(fullPriceTypes, promo), [fullPriceTypes, promo]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  // The event read again under the choice: a ticket type that can't be booked any more leaves it, said in the status.
  const [shownTypes, setShownTypes] = useState(fullPriceTypes);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Back from the payment page: the held tickets were released (shown under Checkout, said in the panel's status).
  const [releasedNote, setReleasedNote] = useState<string | null>(null);
  // The panel's one live region: each change to the selection, and why a
  // stepper at its limit didn't change it (brand-direction-one.md §6.9).
  const [announcement, setAnnouncement] = useState("");
  // The phone bar's Choose tickets was pressed with nothing chosen: a visible hint over the rows, until a quantity
  // changes. No outline round a row (owner, 25 Nov 2026): the scroll to the tickets and the hint show where to go.
  const [nudged, setNudged] = useState(false);
  // The Booking fees (i): its short explanation, shown under the row once asked for.
  const [feeOpen, setFeeOpen] = useState(false);
  const idPrefix = useId();
  // Every checkout's ticket email (paid and free). Signed in: the account's email is the default, since a ticket
  // booked with it is also what lets them add themselves to Who's Going. Whatever they type replaces it. (Read
  // optionally: this also renders without auth.)
  const auth = useOptionalAuth();
  const accountEmail = auth?.status === "signed-in" ? auth.email : undefined;
  const [typedEmail, setTypedEmail] = useState<string | null>(null);
  const buyerEmail = typedEmail ?? accountEmail ?? "";
  const [emailError, setEmailError] = useState<string | null>(null);
  // The server's "Did you mean …?" for a refused address (400 email_typo / email_no_mail), until it changes.
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  // Bumped on every edit of the address (and on sign-out, which can change it): a checkout's refusal of the
  // address is shown only if this is still what it was when that checkout was sent, so a late answer about an
  // address the buyer has since replaced can't mark the new one wrong, or offer to put the old one's fix back.
  const emailRevision = useRef(0);
  // The address the field shows now (the account's prefill can change without an edit: a sign-in elsewhere, a
  // token refresh): a refusal is shown only if it's still the address that was sent.
  const shownEmail = useRef(buyerEmail.trim());
  useEffect(() => {
    shownEmail.current = buyerEmail.trim();
  });
  // The name shared with the organiser (lib/buyer-details.ts): every checkout, paid or free. Not prefilled.
  const [buyerName, setBuyerName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  // Bumped with every email error (even the same words again), so focus can
  // follow each one to the field once it's rendered.
  const [emailErrorCount, setEmailErrorCount] = useState(0);
  // A free order waiting on its emailed confirmation link: the address it went to.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const sentHeadingRef = useRef<HTMLHeadingElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  // Set by "Use a different email": once the email field is back, focus it.
  const focusEmailField = useRef(false);
  // Support Sheltüh (components/checkout/SupportSheltuh.tsx): nothing until the buyer picks an amount.
  const [support, setSupport] = useState<SupportChoice>(NO_SUPPORT);
  // Checkout was pressed with an Other amount that can't be sent: its error shows at once.
  const [revealSupportError, setRevealSupportError] = useState(false);
  // The API's refusal of the amount (400 fieldErrors.supportCents), shown by the chips.
  const [supportServerError, setSupportServerError] = useState<string | null>(null);
  const supportInputRef = useRef<HTMLInputElement>(null);
  if (shownTypes !== fullPriceTypes) {
    setShownTypes(fullPriceTypes);
    const { selection, gone } = stillBookable(fullPriceTypes, quantities);
    if (gone.length > 0) {
      setQuantities(selection);
      setAnnouncement(takenOutText(gone));
      // Support Sheltüh is for paid orders only: with no paid ticket left it goes, as when the buyer takes them out.
      if (!fullPriceTypes.some((t) => t.priceCents > 0 && (selection[t.id] ?? 0) > 0)) {
        setSupport(NO_SUPPORT);
        setRevealSupportError(false);
        setSupportServerError(null);
      }
    }
  }
  // The event page's phone buy bar (null where there's none): once it exists, it is the phone's one Checkout.
  const setBuyBar = useSetBuyBar();
  // True from the press until the checkout has an answer: a second tap (the bar's or the panel's) in the
  // same moment, before the busy state has rendered, must not start another order.
  const submitting = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  // Focus is somewhere in the order's details (its summary, fields or Checkout), which go with the last ticket.
  const orderFocused = useRef(false);
  // The summary's Total row: the phone bar stays while it's out of sight (GaBuyBar).
  const totalRowRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (sentTo) {
      sentHeadingRef.current?.focus();
    } else if (focusEmailField.current) {
      focusEmailField.current = false;
      // No email field if the tickets have since gone (the event read again): the tickets are what's left to do.
      if (emailInputRef.current) emailInputRef.current.focus();
      else focusTicketsTitle();
    }
  }, [sentTo]);

  // Back from the payment page (the browser's Back, restoring this page from the back/forward cache):
  // the checkout this button started is over here, so it's no longer "Opening checkout…".
  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) {
        submitting.current = false;
        setLoading(false);
      }
    }
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const latest = useRef({ onTicketsReleased, ticketTypes: fullPriceTypes });
  useEffect(() => {
    latest.current = { onTicketsReleased, ticketTypes: fullPriceTypes };
  });
  // Back from the payment page (its "Back to the event" link, or the browser's Back: a page restored from
  // the back/forward cache, or loaded afresh): release the tickets the checkout this tab started holds, rather
  // than leave them held for the full SEAT_HOLD.holdMinutes, as the seat page does for seats. A release that
  // fails is kept and tried again at the next chance: the next pageshow, a reload, or pressing Checkout.
  const releasePending = useCallback(async () => {
    if (!peekPendingCheckout()?.held) return;
    const outcome = await releasePendingCheckout();
    if (outcome.kind === "failed") {
      setReleasedNote(null);
      setError(TICKETS_RELEASE_FAILED);
      return;
    }
    // Paid or being confirmed meanwhile: nothing was held for nothing, so nothing to say.
    if (outcome.kind !== "done" || outcome.status !== "released") return;
    // What's left may count those tickets as held: read again first, so the note never stands beside "the rest are in
    // other people's baskets" about the buyer's own.
    const refreshed = (await latest.current.onTicketsReleased?.()) ?? false;
    // They pressed Checkout meanwhile: that speaks for itself now.
    if (submitting.current) return;
    // An earlier message here (a release that failed, a refused checkout) is out of date.
    setError(null);
    if (!refreshed && latest.current.ticketTypes.some((t) => t.remaining === 0 && t.soldOut !== true)) return;
    setReleasedNote(TICKETS_RELEASED);
    setAnnouncement(TICKETS_RELEASED);
  }, []);
  useEffect(() => {
    if (!isApiConfigured) return;
    let disposed = false;
    // Deferred, so the effect body itself never sets state.
    queueMicrotask(() => {
      if (!disposed) void releasePending();
    });
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) void releasePending();
    }
    window.addEventListener("pageshow", onPageShow);
    return () => {
      disposed = true;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [releasePending]);

  // An email error (ours or the API's) puts focus on the field it's about,
  // after the message is in the field's description.
  useEffect(() => {
    if (emailErrorCount > 0) emailInputRef.current?.focus();
  }, [emailErrorCount]);

  function showEmailError(message: string) {
    setEmailError(message);
    setEmailErrorCount((n) => n + 1);
  }

  // Only live events (which carry an organiserId) can be checked out —
  // demo sample events never have one, since there's no backend to check
  // out against.
  const canCheckout = isApiConfigured && Boolean(event.organiserId);

  // Every tier sold out (the server's `soldOut`): no order summary or
  // checkout, the waitlist instead (brand-direction-one.md §6.11). While the
  // event hasn't ended; after that the waitlist is closed.
  const soldOut = isSoldOut(event);
  const ended = Date.parse(event.endsAt ?? event.startsAt) <= (now ?? new Date().getTime());

  // Free tickets: at most MAX_FREE_TICKETS_PER_ORDER in total per booking,
  // across every free type, whether or not paid tickets are in it too (the
  // checkout API refuses anything more with a 400). Sold-out types, and ones not open yet, don't count.
  const freeTypeCount = ticketTypes.filter((t) => t.priceCents === 0 && !t.soldOut && !t.opensAfter).length;
  const freeLimitReached = freeTicketsIn(ticketTypes, quantities) >= MAX_FREE_TICKETS_PER_ORDER;

  /** How many of `ticket` this selection can hold, and why no more (lib/ticket-limits.ts, shared with the app). */
  function limitFor(ticket: TicketType, selection: Quantities) {
    return stepperLimit(ticket, ticketTypes, selection);
  }

  function announce(text: string) {
    // The same words again (another press at a limit) must still be read out:
    // a trailing no-break space changes the region's text.
    setAnnouncement((prev) => (prev === text ? `${text}\u00a0` : text));
  }

  /** "Second release × 1, Third release × 1": what the order holds, for the status message. */
  function describeOrder(selection: Quantities): string {
    return ticketTypes
      .filter((t) => (selection[t.id] ?? 0) > 0)
      .map((t) => {
        const units = selection[t.id] ?? 0;
        return `${t.name} × ${units}${isGroupTicket(t) ? (units === 1 ? " group" : " groups") : ""}`;
      })
      .join(", ");
  }

  function setQuantity(ticket: TicketType, value: number) {
    const current = quantities[ticket.id] ?? 0;
    const { cap, reason } = limitFor(ticket, quantities);
    const clamped = Math.max(0, Math.min(value, cap));
    // A press on a stepper that's at its limit (aria-disabled, so still
    // clickable) changes nothing, and keeps any message on screen. At the
    // top, it says why.
    if (clamped === current) {
      if (value > current) announce(`${ticket.name}: ${quantityWords(ticket, current)}. ${reason}`);
      return;
    }
    const next = { ...quantities, [ticket.id]: clamped };
    setQuantities(next);
    setNudged(false);
    // A refusal was about the old selection.
    setError(null);
    // Support Sheltüh is for paid orders only: with no paid ticket left, it goes (and isn't
    // pre-selected when one comes back).
    const total = settledTotal(ticketTypes, next);
    const reachedLimit = clamped > current && clamped >= limitFor(ticket, next).cap;
    // With more than one ticket type in the order, say what changed and what the order now holds (each stepper
    // is for its own row, so "Third release: 1" alone wouldn't say what the order is). Back to nothing: says so.
    const chosenReleases = ticketTypes.filter((t) => (next[t.id] ?? 0) > 0).length;
    const what =
      chosenReleases > 1
        ? `${clamped > current ? "Added" : "Removed"} ${Math.abs(clamped - current)} ${ticket.name}. Your order: ${describeOrder(next)}. ${total}`
        : chosenReleases === 0
          ? `${ticket.name}: 0. No tickets chosen.`
          : `${ticket.name}: ${quantityWords(ticket, clamped)}. ${total}`;
    const note = promo && promoNote(promo.code, fullPriceTypes, ticketTypes, next);
    // What the checkout said about the code in use was about the tickets before.
    if (promo) promoBox.basketChanged();
    announce(
      what +
        (reachedLimit ? ` ${limitFor(ticket, next).reason}` : "") +
        (note ? ` ${note}` : ""),
    );
  }

  /** The new total in words, for the status message, once a selection's prices have changed; Support Sheltüh goes if nothing in it is paid. */
  function settledTotal(tickets: TicketType[], selection: Quantities): string {
    const hasPaid = tickets.some((t) => t.priceCents > 0 && (selection[t.id] ?? 0) > 0);
    const supported = hasPaid ? supportCentsOf(support) : 0;
    if (!hasPaid) clearSupport();
    const totalCents = orderTotalCents(tickets, selection) + supported;
    // A free order's total is said as "Free", never "A$0".
    return totalCents > 0 ? `Total ${formatAud(totalCents)} incl. ${totalIncludesWords(supported)}.` : "Total: Free.";
  }

  function clearSupport() {
    setSupport(NO_SUPPORT);
    setRevealSupportError(false);
    setSupportServerError(null);
  }

  function changeSupport(next: SupportChoice) {
    setSupport(next);
    setRevealSupportError(false);
    setSupportServerError(null);
    // A refusal may have been about the amount.
    setError(null);
    // Each pick says the new total; typing an Other amount doesn't (its field has the value).
    if (next.option === "other" && support.option === "other") return;
    const cents = supportCentsOf(next);
    const total = ticketsTotal.totalCents + cents;
    const what =
      next.option === "none"
        ? "Support Sheltüh removed."
        : next.option === "other"
          ? "Other amount for Support Sheltüh: enter an amount."
          : `Support Sheltüh: ${formatAud(cents)} added.`;
    announce(`${what} Total ${formatAud(total)} incl. ${totalIncludesWords(cents)}.${supportAddedHint(next)}`);
  }

  const lineSummaries = useMemo(
    () =>
      ticketTypes.map((ticket) => {
        const quantity = quantities[ticket.id] ?? 0;
        return {
          ticket,
          quantity,
          summary: calculateOrderSummary(ticket.priceCents, quantity, ticket.feePolicy),
        };
      }),
    [ticketTypes, quantities],
  );

  const ticketsTotal = sumOrderSummaries(lineSummaries.map((line) => line.summary));
  // What the code takes off these tickets: it's sent (and has its own line) only when that's something.
  const discountCents = promoDiscountCents(fullPriceTypes, ticketTypes, quantities);
  const promoCode = promo && discountCents > 0 ? promo.code : undefined;
  const fullPriceOf = (ticket: TicketType) => fullPriceTypes.find((t) => t.id === ticket.id)?.priceCents ?? ticket.priceCents;

  const hasAnyTickets = lineSummaries.some((line) => line.quantity > 0);
  // Tickets as people get them: a group of 4 is 4 tickets (the order summary says so once a group is chosen).
  const ticketCount = lineSummaries.reduce((n, line) => n + peopleFor(line.ticket, line.quantity), 0);
  const hasGroupSelected = lineSummaries.some((line) => line.quantity > 0 && isGroupTicket(line.ticket));
  // Support Sheltüh: offered (and sent) only with a paid ticket in the order, and only while it's
  // switched on (isSupportSheltuhEnabled; paused by default); it's in the total the buyer sees
  // (all-inclusive), but never in the tickets' subtotal or booking fees.
  const hasPaidTickets = ticketsTotal.subtotalCents > 0;
  const offerSupport = hasPaidTickets && isSupportSheltuhEnabled();
  const supportCents = offerSupport ? supportCentsOf(support) : 0;
  const orderTotal = { ...ticketsTotal, totalCents: ticketsTotal.totalCents + supportCents };
  const buyerPaysAFee = ticketTypes.some((t) => t.priceCents > 0 && t.feePolicy === "buyer-pays");
  // Every order asks for the ticket email (owner decision): a paid one's is checked here and prefilled into
  // Stripe's form, and a free one's is the only way its tickets reach the buyer.
  const needsEmail = canCheckout && hasAnyTickets;
  // No payment step, but an emailed confirmation link.
  const freeOrder = hasAnyTickets && orderTotal.totalCents === 0;
  // Every ticket type is free: no Order summary of zeros and no fee to explain, and the bar says just "Free"
  // (minimalism audit, fan #9). An event with any paid tier (on sale or not: lib/pricing.ts hasPaidTicketType, as the
  // price note) keeps them, a free order by promo code too.
  const freeOnly = !hasPaidTicketType(event);

  // The order's details go when its last ticket does. The buyer's own − keeps focus, but the event read again can
  // take the tickets out while they're typing: focus then goes to the tickets' heading, never nowhere.
  useEffect(() => {
    if (hasAnyTickets || !orderFocused.current) return;
    orderFocused.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    focusTicketsTitle();
  }, [hasAnyTickets]);

  /** A promo code was just accepted: a basket it makes free keeps at most 4 free tickets, and the new total is said. */
  function startPromo(lookup: PromoCodeLookup) {
    const priced = withPromoPrices(fullPriceTypes, lookup);
    const kept = clampFreeTickets(priced, quantities);
    setPromo(lookup);
    setQuantities(kept);
    // A refusal was about the old prices.
    setError(null);
    const said = ["Promo code applied."];
    if (hasAnyTickets) {
      const note = promoNote(lookup.code, fullPriceTypes, priced, kept);
      if (note) said.push(note);
      if (kept !== quantities) said.push(FREE_TICKETS_LIMIT_TEXT);
      said.push(settledTotal(priced, kept));
    }
    announce(said.join(" "));
  }
  // As last rendered: the basket can change while the code is being checked.
  const startPromoRef = useRef(startPromo);
  useEffect(() => {
    startPromoRef.current = startPromo;
  });

  async function applyPromo() {
    // Not under a checkout that's on its way.
    if (submitting.current) return;
    const lookup = await promoBox.apply();
    if (lookup) startPromoRef.current(lookup);
  }

  function removePromo() {
    if (submitting.current) return;
    setPromo(null);
    setError(null);
    promoBox.removed();
    announce(hasAnyTickets ? `Promo code removed. ${settledTotal(fullPriceTypes, quantities)}` : "Promo code removed.");
  }

  async function handleCheckout() {
    if (!event.organiserId || submitting.current) return;
    setError(null);
    setReleasedNote(null);
    setEmailError(null);
    setEmailSuggestion(null);
    setNameError(null);
    setSupportServerError(null);
    if (promoBox.stopsCheckout()) {
      if (promoBox.checking) announce("Checking…");
      return;
    }
    const nameProblem = buyerNameError(buyerName);
    if (nameProblem) {
      setNameError(nameProblem);
      nameInputRef.current?.focus();
      return;
    }
    const emailProblem = needsEmail ? buyerEmailError(buyerEmail) : null;
    if (emailProblem) {
      showEmailError(emailProblem);
      return;
    }
    const sentRevision = emailRevision.current;
    const sentEmail = buyerEmail.trim();
    const stillSentEmail = () => emailRevision.current === sentRevision && shownEmail.current === sentEmail;
    // An Other amount that can't be sent: say why, by its field, rather than checking out without it.
    if (offerSupport && supportErrorOf(support)) {
      setRevealSupportError(true);
      supportInputRef.current?.focus();
      return;
    }
    // Other chosen but left empty is no support: shown as nothing chosen, and nothing sent.
    if (isEmptyOther(support)) setSupport(NO_SUPPORT);
    submitting.current = true;
    setLoading(true);
    // This tab's last checkout, if the buyer came back from paying: it may still hold its tickets (a release on
    // coming back failed), or a use of the code (perhaps the last). A release that fails doesn't stop this one.
    // (Nothing stored: no wait at all.)
    let stillHeld = false;
    const pending = peekPendingCheckout();
    if (pending && (pending.held || pending.slug === event.slug)) {
      const release = await releasePendingCheckout();
      stillHeld = pending.held === true && release.kind === "failed";
      // The address was edited while that was under way: nothing is sent with the old one.
      if (!stillSentEmail()) {
        submitting.current = false;
        setLoading(false);
        setError(EMAIL_CHANGED_AT_CHECKOUT);
        return;
      }
    }
    try {
      const lineItems = lineSummaries
        .filter((line) => line.quantity > 0)
        .map((line) => ({ ticketTypeId: line.ticket.id, quantity: line.quantity }));
      // The email typed (or prefilled from the account) above, paid or free: Stripe's form is prefilled with it.
      const email = buyerEmail.trim();
      // The tracking link they arrived through, if any (attribution only).
      // A free order sends the account's token when signed in: booked with
      // the account's own verified email, the API can issue the tickets
      // without a confirmation link (it decides; we handle both outcomes).
      const result = await createCheckoutSession(
        event.id,
        lineItems,
        email,
        getTrackingRef(event.id),
        freeOrder && auth?.status === "signed-in" ? auth.getAccessToken : undefined,
        // Paid orders only, and only when there is some (lib/api/orders.ts leaves 0 out). Part
        // of the checkout attempt's basket, so a changed amount gets a new idempotency key.
        supportCents > 0 ? supportCents : undefined,
        buyerName.trim(),
        ...(promoCode ? ([promoCode] as const) : ([] as const)),
      );
      track("checkout_started", {
        event_slug: event.slug,
        ticket_count: lineItems.reduce((total, line) => total + line.quantity, 0),
        has_support: supportCents > 0,
        free: freeOrder,
      });
      if ("url" in result) {
        // Its tickets are held (or a use of the code is): coming Back releases them.
        if (result.orderId && result.ticketsHeld) rememberHeldCheckout(result.orderId, event.slug);
        else if (promoCode && result.orderId) rememberPendingCheckout(result.orderId, event.slug);
        rememberCheckoutStarted(result);
        googleTagCheckoutStarted(result, event, lineItems.reduce((total, line) => total + line.quantity, 0), freeOrder);
        rememberSharePrompt(result);
        window.location.href = result.url;
        // Deliberately no setLoading(false) here — the page is navigating
        // away, and re-enabling the button would just invite a double-click.
        // Coming Back to this page resets it (the pageshow listener above).
        return;
      }
      setSentTo(email);
      submitting.current = false;
      setLoading(false);
    } catch (err) {
      // What's on sale isn't what this page shows: read again (past the shared copy) beside the message, so the
      // buyer isn't left choosing the same tickets again.
      const code = checkoutErrorCode(err);
      if (code === "tickets_held" || code === "ticket_locked") void onTicketsReleased?.();
      if (promoCode && code === "promo_code_invalid") {
        // Off it comes, at full prices again: the buyer sees the new total before pressing Checkout themselves.
        setPromo(null);
        promoBox.refused();
      } else if (promoCode && promoCodeMessage(err)) {
        // Not refused for good: the code and the basket stay, to try again or to take the code off.
        promoBox.heldUp(`${promoCodeMessage(err)} ${PROMO_TEXT.goWithout}`);
      } else if (stillHeld && code === "tickets_held") {
        // The buyer's own tickets, not "other people's".
        setError(TICKETS_STILL_HELD);
      } else if (err instanceof ApiError && err.fieldErrors) {
        // The email has its own field; anything else (such as too many free
        // tickets in `lineItems`) has no field to highlight, so it's said in
        // full rather than as "fix the highlighted fields".
        // Support Sheltüh's is said by its chips (with the rest while they aren't offered, so it's never lost).
        const { buyerName: nameMessage, buyerEmail: emailMessage, supportCents: supportMessage, ...others } = err.fieldErrors;
        const supportByChips = Boolean(supportMessage) && offerSupport;
        if (nameMessage) {
          setNameError(nameMessage);
          nameInputRef.current?.focus();
        }
        // About the address as it was sent: dropped if the buyer has edited it since (they're checking it again).
        if (emailMessage && stillSentEmail()) {
          setEmailSuggestion(emailSuggestionOf(err));
          showEmailError(emailMessage);
        }
        if (supportByChips && supportMessage) setSupportServerError(supportMessage);
        const otherMessages = [...Object.values(others), supportByChips ? undefined : supportMessage].filter(Boolean).join(" ");
        if (otherMessages || (!nameMessage && !emailMessage && !supportByChips)) setError(otherMessages || err.message);
      } else {
        setError(err instanceof Error ? err.message : "Couldn't start checkout. Try again.");
      }
      submitting.current = false;
      setLoading(false);
    }
  }

  // The one submit, for the panel's Checkout and the phone buy bar alike (the bar calls it through this ref).
  const handleCheckoutRef = useRef(handleCheckout);
  useEffect(() => {
    handleCheckoutRef.current = handleCheckout;
  });
  const pressBuyBar = useCallback(() => {
    void handleCheckoutRef.current();
  }, []);

  // The bar's link when nothing is chosen: the tickets are scrolled to and focus goes to the first ticket type's "+",
  // and if that is already on screen, where a jump would show nothing, it says what to do. For everyone, a hint shows
  // over the rows. The hint is rendered first (flushSync), so the scroll is measured with it in place.
  function chooseATicket() {
    const root = rootRef.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>("[data-quantity-increase]");
    if (!target) return;
    const box = target.getBoundingClientRect();
    if (box.top >= 0 && box.bottom <= window.innerHeight) announce("Choose a ticket first.");
    flushSync(() => setNudged(true));
    revealTickets(target);
  }
  const chooseRef = useRef(chooseATicket);
  useEffect(() => {
    chooseRef.current = chooseATicket;
  });
  const pressChoose = useCallback(() => {
    chooseRef.current();
  }, []);

  // The desktop ticket panel's Review order: focus goes to the first field still to fill in (the name, the
  // email, an Other amount that can't be sent), else to Checkout. Nothing is checked out from there.
  const checkoutButtonRef = useRef<HTMLButtonElement>(null);
  function reviewOrder() {
    if (buyerNameError(buyerName)) {
      nameInputRef.current?.focus();
    } else if (needsEmail && buyerEmailError(buyerEmail)) {
      emailInputRef.current?.focus();
    } else if (offerSupport && supportErrorOf(support)) {
      supportInputRef.current?.focus();
    } else {
      checkoutButtonRef.current?.focus();
    }
  }
  const reviewRef = useRef(reviewOrder);
  useEffect(() => {
    reviewRef.current = reviewOrder;
  });
  const pressReview = useCallback(() => {
    reviewRef.current();
  }, []);

  // The phone buy bar mirrors this panel: its total is the Order summary's own figure, and its
  // button is Checkout. Until something is chosen it is the link that takes you to the first ticket
  // ("choose"); while it can't be bought at all (sold out, the demo) nothing is registered and it stays
  // the plain link to the tickets.
  const barTotalCents = orderTotal.totalCents;
  // A free-only event's bar says "Free" and nothing else (there's no total or fee to explain).
  const barFree = freeOnly && freeOrder;
  const barLabel = freeOrder ? "Free tickets" : "Buy tickets";
  const barBusyLabel = freeOrder ? "Booking…" : "Opening…";
  // What the total includes, from the summary's own figures: a booking fee only where there is one (an organiser who
  // absorbs it, or a free order, has none), and Support Sheltüh where it's added.
  const barNote = barFree
    ? ""
    : orderTotal.buyerFeeCents > 0
      ? supportCents > 0
        ? "incl. booking fee + Support Sheltüh"
        : "incl. booking fee"
      : supportCents > 0
        ? "incl. Support Sheltüh"
        : "No booking fee";
  const barAmount = barFree ? "Free" : formatAudExact(barTotalCents);
  const barActive = canCheckout && !soldOut;
  useEffect(() => {
    if (!setBuyBar) return;
    if (!barActive) {
      // Sold out: the waitlist form tells the bar about itself (components/waitlist/WaitlistBlock.tsx).
      if (!soldOut) setBuyBar(null);
    } else if (sentTo !== null) {
      setBuyBar({ kind: "status", amount: "Check your inbox", note: "Press Confirm in the email", label: "View" });
    } else if (!hasAnyTickets) {
      setBuyBar({ kind: "choose", onPress: pressChoose });
    } else {
      setBuyBar({
        kind: "checkout",
        amount: barAmount,
        note: barNote,
        label: barLabel,
        busy: loading,
        busyLabel: barBusyLabel,
        onPress: pressBuyBar,
        ticketCount,
        onReview: pressReview,
        panelCheckout: checkoutButtonRef,
        // A free-only event has no Total in the panel: its Checkout alone is what the bar gives way to.
        panelTotal: freeOnly ? null : totalRowRef,
      });
    }
  }, [setBuyBar, barActive, sentTo, hasAnyTickets, barAmount, barNote, barLabel, barBusyLabel, loading, pressBuyBar, pressChoose, ticketCount, pressReview, freeOnly, soldOut]);
  useEffect(() => () => setBuyBar?.(null), [setBuyBar]);

  // A refusal (or a field's error) is said where the buyer is looking: on a phone Checkout is the bar's, so the
  // panel can be out of sight. Only if it's not already in view; the page's scroll-padding clears the bar.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  useEffect(() => {
    if (nameError) document.getElementById(`${NAME_FIELD_ID}-error`)?.scrollIntoView?.({ block: "nearest" });
  }, [nameError]);

  // Support Sheltüh, right above Checkout: paid orders only, while it's offered.
  const supportBlock = offerSupport ? (
    <div className="mt-5 border-t border-surface-border pt-5">
      <SupportSheltuh
        choice={support}
        onChange={changeSupport}
        revealError={revealSupportError}
        serverError={supportServerError}
        otherInputRef={supportInputRef}
      />
    </div>
  ) : null;

  // The booking fee, explained once, small, under Checkout (with the owner's (i) mark); only where a buyer
  // pays it (not for free-only events, or ones whose organiser absorbs every fee).
  const feeNote = buyerPaysAFee ? (
    <p className="mt-3 flex items-start gap-2 text-sm text-muted">
      <InfoIcon className="mt-0.5 size-4 shrink-0" />
      <span>{describeBookingFeeNote()}</span>
    </p>
  ) : null;

  // "Not you?": ends this browser's session only (as "wrong account" does elsewhere). The selection stays and the
  // order goes the guest way: the account's address leaves the field (unless they'd typed their own), said, and
  // focus goes to the email field.
  function signOutHere() {
    void auth?.signOut("local");
    emailRevision.current += 1;
    // The account's address leaves the field: so does anything said about it (a "Use this" would put it back).
    setEmailError(null);
    setEmailSuggestion(null);
    announce("Signed out. Enter the email for your tickets.");
    emailInputRef.current?.focus();
  }

  // One tier selected, as singles: "(2 × A$24.00)" says what the Tickets line is made of.
  const selectedLines = lineSummaries.filter((line) => line.quantity > 0);
  const onlyLine = selectedLines.length === 1 ? selectedLines[0] : undefined;
  const ticketsFormula =
    onlyLine && !isGroupTicket(onlyLine.ticket) && fullPriceOf(onlyLine.ticket) > 0
      ? `(${onlyLine.quantity} × ${formatAudExact(fullPriceOf(onlyLine.ticket))})`
      : null;
  const feeInfoId = `${idPrefix}-fee-info`;
  const totalLabelId = `${idPrefix}-total-label`;
  const totalId = `${idPrefix}-total`;
  const feeText = `Booking fee: ${describeBookingFee()}.`;
  // The first ticket type on sale (not sold out, not waiting): the one Choose tickets takes you to.
  const firstOnSaleId = soldOut ? undefined : ticketTypes.find((t) => t.soldOut !== true && opensWhenText(t) === null)?.id;
  // What the last checkout left to say: under Checkout, or where it would be while nothing's chosen (back from the
  // payment page, the count is 0 again).
  const messages =
    releasedNote || error ? (
      <>
        {releasedNote && <p className="text-sm text-foreground">{releasedNote}</p>}
        {error && (
          <div ref={errorRef}>
            <Notice tone="danger" role="alert">
              {error}
            </Notice>
          </div>
        )}
      </>
    ) : null;
  const showChooseHint = nudged && !hasAnyTickets && firstOnSaleId !== undefined;

  return (
    <div ref={rootRef} className="flex flex-col gap-4">
      {/* Before the tickets, so the limit is known before choosing. Not a live
          region: the panel's status below says when a limit is reached. */}
      {freeTypeCount > 0 && !soldOut && (
        <p id="free-ticket-limit" className={freeLimitReached ? "text-xs text-muted" : "sr-only"}>
          {freeLimitReached
            ? `Up to ${MAX_FREE_TICKETS_PER_ORDER} free tickets per booking.`
            : FREE_TICKETS_LIMIT_TEXT}
        </p>
      )}

      {/* One bordered row per ticket type (the owner's event reference, 13 Nov 2026): its name, its all-inclusive price
          ("A$25.94 incl. booking fee") and its own − n + stepper. Sold out (or not open yet): sunken and muted, with
          words in place of the stepper, nothing to press. Chosen (some of it in the order): cream with an orange
          border, and the count says so too (never colour alone). Where a row is too narrow for both, the stepper
          drops under the name. */}
      {showChooseHint && (
        // Seen, not announced (the live region below says "Choose a ticket first." where that's needed).
        <p data-choose-hint="" className="body-s font-medium text-foreground">
          Use + to add a ticket.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {lineSummaries.map(({ ticket, quantity }, index) => {
          const showOwnLimit =
            ticket.priceCents > 0 || ownLimit(ticket) < MAX_FREE_TICKETS_PER_ORDER || isLow(ticket);
          const ownLimitId = `${idPrefix}-limit-${index}`;
          const group = isGroupTicket(ticket);
          const groupLineId = `${idPrefix}-group-${index}`;
          const descId = `${idPrefix}-desc-${index}`;
          const countId = `${idPrefix}-count-${index}`;
          // "save A$20": only when the group is really cheaper than the same number of singles.
          const saving = group ? groupSavingLabel(ticket, ticketTypes) : null;
          const tierSoldOut = ticket.soldOut === true;
          // Waiting for the tier above to sell out: shown, muted, with words instead of a stepper.
          // A tier that sold out before it was set to wait says "Sold out", not "Opens when…".
          const waitingText = tierSoldOut ? null : opensWhenText(ticket);
          const dimmed = tierSoldOut || waitingText !== null;
          const chosen = quantity > 0;
          const rowClass = dimmed
            ? "border-surface-border bg-surface"
            : chosen
              ? "border-signal bg-hover ring-1 ring-signal"
              : "border-foreground bg-card";
          // The all-inclusive price per ticket (ACCC: brand-direction-one.md §6.8): the amount in 500, the rest
          // ("incl. booking fee") lighter. A sold-out or not-yet-open tier keeps its total (it's still advertised), muted.
          const headline = formatTicketHeadline(ticket);
          const amount = ticket.priceCents === 0 ? headline : formatAud(getTicketBuyerTotalCents(ticket));
          const rest = headline.slice(amount.length);
          const { cap } = limitFor(ticket, quantities);
          // What the + needs said before it's pressed: the per-booking limit (or "Only N left"), what one group
          // admits, the ticket's own description, and the free-ticket limit.
          // The count first ("Increase quantity for General admission, 1"), then the rest.
          const describedBy =
            [
              countId,
              showOwnLimit ? ownLimitId : null,
              group ? groupLineId : null,
              ticket.description ? descId : null,
              ticket.priceCents === 0 ? "free-ticket-limit" : null,
            ]
              .filter(Boolean)
              .join(" ");
          return (
            <li key={ticket.id} data-ticket-card="" className={`rounded-card border ${rowClass}`}>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-3 sm:px-4">
                <div className="flex min-w-0 flex-1 basis-28 flex-col">
                  <p className={`body-m font-semibold break-words hyphens-auto ${dimmed ? "text-muted" : "text-foreground"}`}>{ticket.name}</p>
                  <p
                    data-ticket-price=""
                    className={`body-s flex flex-wrap items-baseline gap-x-1 tabular-nums ${dimmed ? "text-muted" : "text-foreground"}`}
                  >
                    {/* Never broken mid-phrase: where it's tight, "incl. booking fee" drops under the amount whole. */}
                    <span className="font-medium whitespace-nowrap">{amount}</span>
                    {rest && <span className={`whitespace-nowrap ${dimmed ? "" : "text-muted"}`}>{rest}</span>}
                  </p>
                </div>
                {tierSoldOut ? (
                  // Words, not colour alone, in place of the stepper.
                  <span className="label-tag shrink-0 rounded-badge bg-surface-border px-2 py-1 text-foreground">Sold out</span>
                ) : dimmed || soldOut ? null : (
                  // Wraps inside the row rather than overflowing when large text makes it wider than the row.
                  <div
                    role="group"
                    aria-label={`Quantity for ${ticket.name}`}
                    className="flex shrink-0 items-stretch rounded-control border border-foreground bg-card"
                  >
                    <button
                      type="button"
                      onClick={() => setQuantity(ticket, quantity - 1)}
                      aria-disabled={quantity <= 0}
                      aria-label={`Decrease quantity for ${ticket.name}`}
                      aria-describedby={countId}
                      className={`${quantityButtonClass} rounded-l-control`}
                    >
                      &minus;
                    </button>
                    <span
                      id={countId}
                      data-quantity=""
                      className="flex min-w-stepper items-center justify-center border-x border-foreground px-1 text-base leading-6 font-semibold tabular-nums text-foreground"
                    >
                      {/* A group's count is said whole, in one run ("1 group"): a space split off into its own
                          element can be dropped. */}
                      {group ? (
                        <>
                          <span aria-hidden="true">{quantity}</span>
                          <span className="sr-only">{`${quantity} ${quantity === 1 ? "group" : "groups"}`}</span>
                        </>
                      ) : (
                        quantity
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuantity(ticket, quantity + 1)}
                      aria-disabled={quantity >= cap}
                      aria-label={`Increase quantity for ${ticket.name}`}
                      data-quantity-increase=""
                      aria-describedby={describedBy}
                      className={`${quantityButtonClass} rounded-r-control`}
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
              {/* Only for the plain per-booking limit: heard, not seen (the stepper's + is aria-disabled at it). */}
              {showOwnLimit && !dimmed && !isLow(ticket) && (
                <p id={ownLimitId} className="sr-only">
                  {ownLimitHint(ticket)}
                </p>
              )}
              {(group || ticket.description || waitingText || (isLow(ticket) && !dimmed)) && (
                <div className="-mt-1 flex flex-col gap-1 px-3 pb-3 sm:px-4">
                  {group && (
                    // What one group gets, and what it saves: words, not colour.
                    <p id={groupLineId} className="text-sm text-foreground">
                      {groupTicketsLabel(admitsOf(ticket))}
                      {saving && (
                        <>
                          {" · "}
                          <span className="font-semibold">{saving}</span>
                        </>
                      )}
                    </p>
                  )}
                  {ticket.description && (
                    <p id={descId} className="text-sm text-muted">
                      {ticket.description}
                    </p>
                  )}
                  {waitingText && (
                    // Words in place of the stepper: never a colour alone. Nothing here can be chosen.
                    <p className="text-sm font-medium text-foreground">{waitingText}</p>
                  )}
                  {showOwnLimit && !dimmed && isLow(ticket) && (
                    // "Only N left" is the server's own count (10 or fewer), in black, never orange. The
                    // 🔥 is decorative: hidden, so the + button's description is still the words alone.
                    <p id={ownLimitId} className="text-xs font-semibold text-foreground">
                      <Flame />
                      {ownLimitHint(ticket)}
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {/* Each change to the selection, with the new total (and, at a limit, why). The phone buy bar's
          total is the same figure, and is not a live region of its own. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {/* Whether or not the organiser has made any codes; not once the link to confirm a free booking has been sent. */}
      {canCheckout && !soldOut && sentTo === null && fullPriceTypes.some((t) => t.priceCents > 0) && (
        <PromoCodeField
          applied={promo?.code ?? null}
          box={promoBox}
          note={promo && promoNote(promo.code, fullPriceTypes, ticketTypes, quantities)}
          busy={loading}
          onApply={() => void applyPromo()}
          onRemove={removePromo}
        />
      )}

      {soldOut ? (
        <WaitlistBlock eventId={event.id} closed={ended} demo={!canCheckout} />
      ) : !hasAnyTickets && sentTo === null ? (
        // Nothing chosen: no summary of zeros, no fields and no Checkout. They come with the first ticket (what was
        // typed is kept if the count goes back to 0), and only what's already been said stays here.
        canCheckout ? (
          messages
        ) : (
          <p className="text-xs text-muted">Demo only. Nothing is charged or issued.</p>
        )
      ) : (
        <div
          data-order-details=""
          className="border-t border-surface-border pt-5"
          onFocus={() => {
            orderFocused.current = true;
          }}
          onBlur={() => {
            orderFocused.current = false;
          }}
        >
          {hasAnyTickets && !freeOnly && (
            <>
              <h3 className="text-lg leading-6 font-semibold">Order summary</h3>
              <dl className="mt-3 flex flex-col gap-2 text-base">
                {selectedLines.length > 1 ? (
                  // Several releases in one order: one row each, so the order reads as what was chosen.
                  selectedLines.map((line) => (
                    <div key={line.ticket.id} className="flex justify-between gap-4">
                      <dt className="min-w-0 break-words text-foreground">
                        {line.ticket.name} <span className="tabular-nums">× {line.quantity}</span>
                        {isGroupTicket(line.ticket) && (
                          <span className="text-muted"> ({groupTicketsLabel(peopleFor(line.ticket, line.quantity))})</span>
                        )}
                      </dt>
                      <dd className="tabular-nums text-foreground">{formatAudExact(fullPriceOf(line.ticket) * line.quantity)}</dd>
                    </div>
                  ))
                ) : (
                  <div className="flex justify-between gap-4">
                    <dt className="text-foreground">
                      {hasGroupSelected ? `Tickets (${ticketCount})` : "Tickets"}
                      {ticketsFormula && (
                        <>
                          {" "}
                          <span className="tabular-nums">{ticketsFormula}</span>
                        </>
                      )}
                    </dt>
                    <dd className="tabular-nums text-foreground">{formatAudExact(orderTotal.subtotalCents + discountCents)}</dd>
                  </div>
                )}
                {promoCode && (
                  <div data-promo-line="" className="flex justify-between gap-4">
                    <dt className="min-w-0 text-foreground wrap-anywhere">
                      Promo code <span className="font-mono">{promoCode}</span>
                    </dt>
                    <dd className="whitespace-nowrap tabular-nums text-foreground">&minus;{formatAudExact(discountCents)}</dd>
                  </div>
                )}
                <div className="flex flex-wrap justify-between gap-x-4">
                  <dt className="flex items-center text-foreground">
                    Booking fees
                    {/* A toggletip: pressed, it says what the fee is, in a polite status under the row. A 44px
                        target that doesn't make the row taller. */}
                    <button
                      type="button"
                      onClick={() => {
                        // Said by the panel's one live region too, the moment it opens.
                        if (!feeOpen) announce(feeText);
                        setFeeOpen(!feeOpen);
                      }}
                      // Closes with Escape, or when focus leaves it.
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setFeeOpen(false);
                      }}
                      onBlur={() => setFeeOpen(false)}
                      aria-expanded={feeOpen}
                      aria-controls={feeOpen ? feeInfoId : undefined}
                      aria-label="About the booking fee"
                      className="-my-3 -ml-0.5 inline-flex size-11 shrink-0 items-center justify-center text-muted"
                    >
                      <InfoIcon className="size-5" />
                    </button>
                  </dt>
                  <dd className="tabular-nums text-foreground">{formatAudExact(orderTotal.buyerFeeCents)}</dd>
                  {feeOpen && (
                    <dd id={feeInfoId} className="basis-full text-sm text-muted">
                      {feeText}
                    </dd>
                  )}
                </div>
                <SupportSummaryLine cents={supportCents} />
                {/* The total is the largest number in the panel, in a grey box. */}
                <div ref={totalRowRef} className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 rounded-card bg-surface px-4 py-3">
                  <dt id={totalLabelId} className="text-lg leading-6 font-semibold text-foreground">
                    Total
                  </dt>
                  <dd id={totalId} className="min-w-0 text-2xl leading-8 font-semibold tabular-nums text-foreground">
                    {formatAudExact(orderTotal.totalCents)}
                  </dd>
                </div>
              </dl>
            </>
          )}

          {canCheckout && sentTo !== null ? (
            <div className={`flex flex-col gap-2 ${hasAnyTickets && !freeOnly ? "mt-5 border-t border-surface-border pt-5" : ""}`}>
              <h4 ref={sentHeadingRef} tabIndex={-1} className="font-heading text-xl text-foreground outline-offset-2">
                Check your inbox
              </h4>
              <p role="status" className="text-sm text-foreground">
                Link sent to <span className="break-all font-semibold">{sentTo}</span>. Press Confirm in the email
                within 24 hours.
              </p>
              <p className="text-xs text-muted">
                Not there? Check spam. Tickets aren&rsquo;t held until you confirm.
              </p>
              <button
                type="button"
                onClick={() => {
                  focusEmailField.current = true;
                  setSentTo(null);
                }}
                className="btn btn-outline mt-2 min-h-11 w-full lg:w-auto"
              >
                Use a different email
              </button>
            </div>
          ) : canCheckout ? (
            <>
              <div className={freeOnly ? undefined : "mt-5 border-t border-surface-border pt-5"}>
                <h3 className="text-lg leading-6 font-semibold">Your details</h3>
                <div className="mt-3">
                  <BuyerNameField
                    id={NAME_FIELD_ID}
                    value={buyerName}
                    onChange={(value) => {
                      setBuyerName(value);
                      setNameError(null);
                    }}
                    error={nameError}
                    inputRef={nameInputRef}
                    placeholderLabel
                    notice={false}
                  />
                </div>
                <div className="mt-4">
                  <BuyerEmailField
                    id="buyer-email"
                    value={buyerEmail}
                    onChange={(value) => {
                      emailRevision.current += 1;
                      setTypedEmail(value);
                      setEmailError(null);
                      setEmailSuggestion(null);
                    }}
                    error={emailError}
                    suggestion={emailSuggestion}
                    inputRef={emailInputRef}
                    look="panel"
                    onSignOut={auth?.status === "signed-in" ? signOutHere : undefined}
                    detailsNotice
                  />
                </div>
              </div>
              {/* Right above Checkout, for paid orders only (the owner's placement). */}
              {supportBlock}
              {/* The panel's Checkout, orange with a lock, at every width (owner: show it on phones too, as in the
                  mockup). On phones the sticky buy bar (components/checkout/BuyBar.tsx) presses this same
                  handler, so both start one checkout. Busy, not disabled, while it works: focus
                  stays on it. The rules' Primary at size L: a black label on orange (6.18:1), radius 8. */}
              <Button
                ref={checkoutButtonRef}
                variant="signal"
                size="lg"
                onClick={handleCheckout}
                busy={loading}
                // The total is part of what the button does (the bar's button says it too): "Total A$25.94".
                aria-describedby={freeOnly ? undefined : `${totalLabelId} ${totalId}`}
                className="mt-5 w-full gap-3"
              >
                {!loading && <LockIcon className="size-6 shrink-0" />}
                {loading
                  ? freeOrder
                    ? "Booking…"
                    : "Opening checkout…"
                  : freeOrder
                    ? "Free tickets"
                    : "Checkout"}
              </Button>
              {feeNote}
              {messages && <div className="mt-3 flex flex-col gap-3">{messages}</div>}
              <p className="mt-3 text-xs text-muted">
                By booking you agree to the{" "}
                <Link href="/purchase-terms" className="text-foreground underline underline-offset-2">
                  Purchase Terms
                </Link>
                . See our{" "}
                <Link href="/privacy" className="text-foreground underline underline-offset-2">
                  Privacy Policy
                </Link>
                .
              </p>
              {/* A paid order's next page is headed "Pay for your tickets", so it isn't explained here (minimalism audit, fan #14). */}
              {freeOrder && <p className="mt-2 text-xs text-muted">We&rsquo;ll email a link to confirm your tickets.</p>}
            </>
          ) : (
            <>
              {/* The demo previews it too (its total is a preview only). */}
              {supportBlock}
              <button type="button" disabled aria-disabled="true" className="btn btn-lg mt-5 w-full rounded-card">
                Checkout unavailable in this demo
              </button>
              {feeNote}
              <p className="mt-2 text-xs text-muted">
                Demo only. Nothing is charged or issued.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
