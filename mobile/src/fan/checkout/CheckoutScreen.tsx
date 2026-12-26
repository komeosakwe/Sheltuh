import * as Clipboard from "expo-clipboard";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Alert, AppState, BackHandler, Platform, StyleSheet, type TextInputInstance, type TextInstance } from "react-native";
import { cancelCheckout, checkoutErrorCode, checkoutOrderId, getCheckoutPayment, getOrder, startCheckout, type CheckoutInput } from "~/api/checkout";
import { ApiError, type ApiClient } from "~/api/client";
import { addYourselfToWhosGoing, joinWhosGoing } from "~/api/going";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { applePayEnv, applePayMerchantId, stripeEnv, stripePublishableKey } from "~/config/env";
import { eventShareContent, openShareSheet, SHARE_FAILED_MESSAGE } from "~/fan/share";
import { FAN_SIGN_IN, useMember } from "~/fan/member/MemberProvider";
import { CONFIRM_EMAIL_TO_BUY } from "~/fan/member/member-words";
import { saleChanged } from "~/fan/sale-changed";
import { deviceTicketsCache } from "~/fan/tickets/device";
import { ADDED, addYourselfFailure } from "~/fan/people/AddYourself";
import { itemKey, orderView } from "~/fan/tickets/ticket-view";
import { chooseTicket } from "~/fan/tickets/tickets-store";
import { seatCheckout, seatReturnFromCancel, seatReturnFromError, seatReturnFromOutcome, type SeatCheckoutReturn } from "~/fan/seats/handoff";
import { buyerNameError, publicEventUrl, TICKETS_STILL_HELD, type CancelOrderResult, type CheckoutResult, type CustomerOrder, type MyTicketOrderItem } from "~/shared";
import { announceQueued, focusOn } from "~/ui/announce";
import { siteUrl } from "~/ui/legal";
import {
  CARD_DETAILS_LABEL,
  CARD_INCOMPLETE,
  CHECKOUT_CLOSED_ANNOUNCEMENT,
  NOT_FREE_ANY_MORE,
  PAID_WHILE_CLOSING_BODY,
  PAID_WHILE_CLOSING_TITLE,
  PAYMENT_STILL_BUSY,
  VIEW_TICKETS,
} from "./checkout-copy";
import { checkoutDraft, checkoutOpened, draftFigures, draftLines, draftPromoCode, draftSeats, isEmptyDraft, type CheckoutDraft, type DraftEvent } from "./checkout-draft";
import { canClose, checkoutReducer, classifyFailure, closeCancels, initialCheckout, isFree, type CheckoutEvent, type CheckoutState, type Failure } from "./checkout-machine";
import { checkoutPromos, checkoutReleases, checkoutSelections } from "./checkout-store";
import { bookFree } from "./free-booking";
import { holdTime } from "./CheckoutCountdown";
import { CheckoutView, peopleIn } from "./CheckoutView";
import { calendarUrl, shareStoryCard, storyCardUrl } from "./done-share";
import {
  BANK_CHECK_POLL_MS,
  CARD_PLACEHOLDERS,
  WALLET_BUTTON_RADIUS,
  bankIsChecking,
  cardFieldStyle,
  confirmCard,
  confirmWallet,
  isPublishableKey,
  setUpStripe,
  walletName,
  walletSupported,
  type PayMethod,
  type PayResult,
} from "./native-pay";
import { CARD_FIELD_HEIGHT } from "./PaymentOptions";
import { loadStripeModule, type CardFieldInput, type StripeModule } from "./stripe-module";
import { goingNoteFor, readShowGoing, showGoingUnavailable, type GoingNote, type ShowGoingCheck } from "./show-going";
import { isSettled } from "./check-pending";
import { deviceLostBookings, devicePendingPayments } from "./pending-device";
import { stripeReturnUrl } from "./stripe-redirect";

/** Confirming: the order is read every 2 s, 12 times; 3 unanswered reads in a row show the offline line (§6.3). */
export const CONFIRM_POLL = { everyMs: 2_000, tries: 12, offlineAfter: 3, rateLimitedWaitMs: 10_000 } as const;
/** Unconfirmed: the payment is read again every 10 s, 3 times, as the web does. */
export const UNCONFIRMED_POLL = { everyMs: 10_000, tries: 3 } as const;
/** With no deadline known yet, the bank's check (App v8 C3) is looked for at most this long. */
export const BANK_CHECK_MAX_MS = 15 * 60_000;
/** At the deadline, the payment is read 1 s after it (as the web), for the server's own verdict. */
export const DEADLINE_GRACE_MS = 1_000;
/**
 * Closing a seated checkout waits this long for the cancel's answer before going back to the seat picker, so the
 * picker says what happened to the held seats as it comes into view (otherwise: release_failed, the hold lapses).
 */
export const SEAT_RELEASE_WAIT_MS = 8_000;

/**
 * Stripe busy (503 `payment_provider_unavailable` on the payment read or the cancel): asked again after the server's
 * Retry-After, or `defaultMs` when it didn't say, never sooner than `minMs` or later than `maxMs`. A cancel is tried
 * `cancelTries` times in all; the deadline's read `deadlineTries`; Pay is pressed again by itself `autoPays` times
 * after one press of the buyer's, then the footer says to try again later (Pay stays). With the wallet chosen, the
 * screen only reads the payment again: Apple Pay's or Google Pay's sheet opens only on the buyer's own press. Never
 * while "Leave checkout?" is up or the checkout is closing.
 */
export const BUSY_RETRY = { defaultMs: 5_000, minMs: 1_000, maxMs: 60_000, cancelTries: 3, deadlineTries: 3, autoPays: 3 } as const;

/** How long to wait before asking again, for Stripe busy (BUSY_RETRY); null for any other failure. */
export function busyRetryMs(err: unknown): number | null {
  if (!(err instanceof ApiError) || err.status !== 503 || checkoutErrorCode(err) !== "payment_provider_unavailable") return null;
  return busyWaitMs(err.retryAfterMs);
}

export function busyWaitMs(retryAfterMs: number | null): number {
  return Math.min(Math.max(retryAfterMs ?? BUSY_RETRY.defaultMs, BUSY_RETRY.minMs), BUSY_RETRY.maxMs);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Cancels the order (POST …/cancel), asking again after Retry-After while Stripe's busy (nothing is released until
 * Stripe confirms the payment is closed), up to BUSY_RETRY.cancelTries in all. Runs on after the screen has gone.
 */
export async function cancelPatiently(api: ApiClient, orderId: string): Promise<CancelOrderResult> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await cancelCheckout(api, orderId);
    } catch (err) {
      const wait = busyRetryMs(err);
      if (wait === null || attempt >= BUSY_RETRY.cancelTries) throw err;
      await sleep(wait);
    }
  }
}

/** What became of a seated order's seats: the cancel's answer, or null (it failed, or took SEAT_RELEASE_WAIT_MS). */
async function seatsReleased(cancel: Promise<CancelOrderResult>): Promise<CancelOrderResult | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SEAT_RELEASE_WAIT_MS);
  });
  const result = await Promise.race([cancel.catch(() => null), gaveUp]);
  clearTimeout(timer);
  return result;
}

/** Where Me → Tickets and a ticket are. */
const TICKETS = "/tickets";
const TICKET = "/tickets/view";

/** App v8 E4's wallet button: 186 by 48, in the footer's place for Pay. */
const WALLET_BUTTON = { width: 186, height: 48 } as const;

function isExpoGo(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

/** Tickets' row for the order just paid, so "View in Tickets" can open its ticket at once (no id in the route). */
export function doneTicketItem(orderId: string, order: CustomerOrder, event: DraftEvent): MyTicketOrderItem {
  const types = new Set(order.tickets.map((ticket) => ticket.ticketTypeName));
  const [only] = [...types];
  return {
    kind: "order",
    section: "upcoming",
    orderId,
    status: "paid",
    totalCents: order.totalCents,
    ticketCount: order.tickets.length,
    heldCount: order.tickets.length,
    pendingCount: 0,
    checkedInCount: 0,
    ...(types.size === 1 && only ? { ticketTypeName: only } : {}),
    eventTitle: order.eventTitle || event.title,
    eventListed: order.eventListed !== false,
    eventSlug: order.eventSlug ?? event.slug,
    eventStartsAt: order.eventStartsAt ?? event.startsAt,
    ...(order.eventEndsAt ?? event.endsAt ? { eventEndsAt: order.eventEndsAt ?? event.endsAt } : {}),
    ...(event.timeZone ? { eventTimeZone: event.timeZone } : {}),
    ...(order.venueName ?? event.venueName ? { venueName: order.venueName ?? event.venueName } : {}),
    ...(order.suburb ?? event.suburb ? { suburb: order.suburb ?? event.suburb } : {}),
    ...(event.imageUrl ? { imageUrl: event.imageUrl } : {}),
  };
}

/**
 * The native checkout screen (docs/design/app-fan-b4.md §6.2; route `(fan)/checkout.tsx`, a full-screen modal). It
 * reads the event page's draft (checkout-draft.ts); with none (a restored route), it closes at once.
 */
export function CheckoutScreen() {
  const router = useRouter();
  const [draft] = useState(() => checkoutDraft.get());
  const usable = draft !== null && !isEmptyDraft(draft);
  // On screen: the event page's Checkout can open one again (a double tap's second press opened nothing).
  useEffect(checkoutOpened, []);
  useEffect(() => {
    if (usable) return;
    checkoutDraft.clear();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [usable, router]);
  return usable && draft ? <ActiveCheckout draft={draft} /> : null;
}

function ActiveCheckout({ draft }: { draft: CheckoutDraft }) {
  const router = useRouter();
  const api = useApiClient();
  const { state: auth } = useAuth();
  const member = useMember();
  const [state, rawDispatch] = useReducer(checkoutReducer, draft, (d) => initialCheckout(draftFigures(d)));
  const [name, setName] = useState("");
  // This opening of the checkout: pressing again on it is trying again; on another, it may be for more tickets.
  const [visit] = useState(() => Symbol("checkout"));
  const [pollRound, setPollRound] = useState(0);
  const latest = useRef<CheckoutState>(state);
  const mounted = useRef(true);
  const stripe = useRef<StripeModule | null>(null);
  // The Tickets cache's wipe count when this checkout started: a sign-out since then means nothing is written.
  const cacheEpoch = useRef<number | null>(null);
  // The same for the unsettled orders kept on the phone.
  const pendingEpoch = useRef<number | null>(null);
  // Time's up was decided here without the server's word: the next launch still asks how the payment went.
  const unsure = useRef(false);
  const titleRef = useRef<TextInstance>(null);
  const nameRef = useRef<TextInputInstance>(null);
  const noticeRef = useRef<TextInstance>(null);
  const cardRef = useRef<CardFieldInput.Methods>(null);
  // How the buyer pays: the wallet by default once it's known to work here, else Card; `methodRef` for a press's steps.
  const [method, setMethodState] = useState<PayMethod>("card");
  const methodRef = useRef<PayMethod>("card");
  const methodChosen = useRef(false);
  // The key Stripe was set up with (null: not yet), and whether the wallet works on this phone.
  const stripeKey = useRef<string | null>(null);
  // Stripe's module once it's set up (for its card field and wallet button).
  const [sdk, setSdk] = useState<StripeModule | null>(null);
  const [wallet, setWallet] = useState(false);
  const cardComplete = useRef(false);
  const [cardFocused, setCardFocused] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const [leaving, setLeavingState] = useState<string | null>(null);
  // X1 ("Leave checkout?") is up: read by the busy retry's timer, which never pays under it.
  const leavingUp = useRef(false);
  const setLeaving = useCallback((next: string | null) => {
    leavingUp.current = next !== null;
    setLeavingState(next);
  }, []);
  const [bankCheck, setBankCheck] = useState(false);
  // On by default (owner's decision, as App v8 E4 draws it); the buyer can untick it. Turned off, and locked, when it
  // can't work (no Who's Going profile, or Who's Going off for the event). Their name and photo go to other members.
  const [showGoing, setShowGoing] = useState(true);
  const showGoingRef = useRef(true);
  // Whether "Show me as going" can work (read before Pay), and what E5 says when joining Who's Going was refused.
  const [goingCheck, setGoingCheck] = useState<ShowGoingCheck>("unknown");
  const [goingRefused, setGoingRefused] = useState<GoingNote | null>(null);
  // Stripe busy on the payment read: Pay, pressed again by itself after Retry-After (the buyer can press it sooner).
  const busyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const payAgain = useRef<() => void>(() => undefined);
  const autoPress = useRef(false);
  const autoPays = useRef(0);
  const [shareFailed, setShareFailed] = useState<string | null>(null);
  const merchantId = applePayMerchantId(applePayEnv.merchantId);
  const [expoGo] = useState(isExpoGo);
  const email = auth.status === "signed-in" ? auth.email : undefined;
  const account = auth.status === "signed-in" ? auth.userId : null;
  const eventId = draft.event.id;
  // A seated checkout (the seat picker's Continue): how it ends goes back to the picker (src/fan/seats/handoff.ts).
  const seated = draft.seats !== undefined;
  const closing = useRef(false);
  const handBack = useCallback(
    (outcome: SeatCheckoutReturn | null) => {
      if (seated && outcome) seatCheckout.finish(eventId, outcome);
    },
    [seated, eventId],
  );

  // Every dispatch updates `latest` at once, so a press's later steps read what the earlier ones did.
  const dispatch = useCallback((event: CheckoutEvent) => {
    latest.current = checkoutReducer(latest.current, event);
    if (mounted.current) rawDispatch(event);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const cancelFocus = focusOn(titleRef);
    return () => {
      mounted.current = false;
      cancelFocus();
    };
  }, []);

  /** Keeps the paid order on the phone until it's settled, so a payment the app was closed on is told at the next launch. */
  const keepPending = useCallback(
    async (orderId: string, left = false) => {
      if (!account || pendingEpoch.current === null) return;
      // Not kept (the keychain or the disk refused): the payment goes on, and Tickets and the email still have it.
      await devicePendingPayments()
        .save({ orderId, eventId, eventTitle: draft.event.title, account, ...(left ? { left } : {}), ...(showGoingRef.current ? { showGoing: true } : {}) }, pendingEpoch.current)
        .catch(() => undefined);
    },
    [account, eventId, draft.event.title],
  );
  const forgetPending = useCallback((orderId: string) => void devicePendingPayments().remove(orderId).catch(() => undefined), []);

  const leave = useCallback(() => {
    // An order was made: what it held is free again (once its cancel has answered), or it's bought.
    if (latest.current.orderId !== null) saleChanged.mark(draft.event.slug, checkoutReleases.settled(eventId));
    checkoutDraft.clear();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [router, draft.event.slug, eventId]);

  const ensureStripe = useCallback(async (): Promise<StripeModule | null> => {
    stripe.current ??= await loadStripeModule();
    return stripe.current;
  }, []);

  const chooseMethod = useCallback((next: PayMethod, byBuyer: boolean) => {
    if (byBuyer) methodChosen.current = true;
    methodRef.current = next;
    setMethodState(next);
    setCardError(null);
  }, []);

  /**
   * Sets Stripe up with `key` (unless it is already), then asks whether the wallet works here. `asDefault`: the wallet,
   * if it does, becomes the chosen way to pay (only before the buyer has chosen). False when Stripe refused the key.
   */
  const prepareStripe = useCallback(
    async (sdk: StripeModule, key: string, asDefault: boolean): Promise<boolean> => {
      if (stripeKey.current === key) return true;
      if (!(await setUpStripe(sdk, { publishableKey: key, merchantId, expoGo, returnURL: stripeReturnUrl() }))) return false;
      stripeKey.current = key;
      if (mounted.current) setSdk(sdk);
      const supported = await walletSupported(sdk, { os: Platform.OS, merchantId, expoGo, publishableKey: key });
      if (!mounted.current) return true;
      setWallet(supported);
      if (supported && asDefault && !methodChosen.current) chooseMethod("wallet", false);
      if (!supported && methodRef.current === "wallet") chooseMethod("card", false);
      return true;
    },
    [merchantId, expoGo, chooseMethod],
  );

  // A paid checkout with the app's own publishable key: Stripe is set up at once, so the card field and the wallet are
  // there before Pay. Without one (EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY unset), they come with the order's key, at Pay.
  const free = isFree(state);
  useEffect(() => {
    const key = stripePublishableKey(stripeEnv.publishableKey);
    if (!key || free) return;
    ensureStripe()
      .then((sdk) => (sdk ? prepareStripe(sdk, key, true) : false))
      .catch(() => undefined);
  }, [free, ensureStripe, prepareStripe]);

  /** Runs a card payment, showing App v8 C3 ("Check with your bank") while Stripe has the bank's check up. */
  const withBankCheck = useCallback(async (sdk: StripeModule, clientSecret: string, run: () => Promise<PayResult>): Promise<PayResult> => {
    let stopped = false;
    // Never past the time to pay (or, with none known yet, BANK_CHECK_MAX_MS): Stripe's client-secret reads stop then.
    const until = latest.current.deadline ?? Date.now() + BANK_CHECK_MAX_MS;
    const timer = setInterval(() => {
      // The screen gone (the app closed it under a pending payment), or the time to pay is up: no more reads.
      if (!mounted.current || Date.now() >= until) {
        clearInterval(timer);
        return;
      }
      bankIsChecking(sdk, clientSecret).then((checking) => {
        if (!stopped && mounted.current) setBankCheck(checking);
      });
    }, BANK_CHECK_POLL_MS);
    try {
      return await run();
    } finally {
      stopped = true;
      clearInterval(timer);
      if (mounted.current) setBankCheck(false);
    }
  }, []);

  // The promo code, until the server says it can't be used any more (fail).
  const promo = useRef(draft.promo);
  const input = useCallback(
    (buyerName: string): CheckoutInput => {
      const promoCode = draftPromoCode({ ...draft, promo: promo.current });
      return {
        lineItems: draftLines(draft),
        ...(draft.seats ? { seats: draftSeats(draft) } : {}),
        buyerEmail: email ?? "",
        buyerName,
        ...(draft.trackingCode ? { trackingCode: draft.trackingCode } : {}),
        ...(promoCode ? { promoCode } : {}),
        ...(isFree(latest.current) ? { free: true } : {}),
      };
    },
    [draft, email],
  );

  const clearBusyRetry = useCallback(() => {
    if (busyTimer.current) clearTimeout(busyTimer.current);
    busyTimer.current = null;
  }, []);

  /**
   * Stripe busy: Pay's step again by itself after `ms` (payAgain), only if the order's still open with the busy notice,
   * the screen's still here, X1 isn't up and the checkout isn't closing.
   */
  const armBusyRetry = useCallback(
    (ms: number) => {
      clearBusyRetry();
      busyTimer.current = setTimeout(() => {
        busyTimer.current = null;
        const now = latest.current;
        if (!mounted.current || closing.current || leavingUp.current) return;
        if (now.phase === "open" && now.notice?.kind === "busy") payAgain.current();
      }, ms);
    },
    [clearBusyRetry],
  );

  /** A failure, told: sign-in and the email alert open; the rest is said on this screen. */
  const fail = useCallback(
    (err: unknown) => {
      // Seats taken, a replaced map or too busy, before any order: back to the picker, which says it and acts on it.
      const seatReturn = seated && latest.current.orderId === null ? seatReturnFromError(err) : null;
      if (seatReturn) {
        handBack(seatReturn);
        dispatch({ type: "failure", failure: { kind: "cancelled" } });
        leave();
        return;
      }
      // The code can't be used any more (ended, or its last use went): taken off here and in the Tickets sheet, and the
      // full total shown before the next press.
      if (promo.current && latest.current.orderId === null && checkoutErrorCode(err) === "promo_code_invalid") {
        promo.current = undefined;
        checkoutPromos.set(eventId, null);
        dispatch({ type: "promo_removed", figures: draftFigures({ ...draft, promo: undefined }) });
        return;
      }
      const refusal = classifyFailure(err, { hasOrder: latest.current.orderId !== null });
      // What's on sale has changed: the event is read again, past any shared copy, as the buyer goes back to it.
      if (refusal.kind === "held") saleChanged.mark(draft.event.slug);
      // The buyer's own last checkout still has them, not "other people's" (the web's words).
      const ownHold = refusal.kind === "held" && checkoutErrorCode(err) === "tickets_held" && checkoutReleases.stillHeld(eventId);
      const classified: Failure = ownHold ? { kind: "held", message: TICKETS_STILL_HELD } : refusal;
      // Still busy after the screen's own tries: said, and left to the buyer's next press.
      const failure: Failure =
        classified.kind === "busy" && autoPays.current >= BUSY_RETRY.autoPays ? { kind: "error", message: PAYMENT_STILL_BUSY } : classified;
      dispatch({ type: "failure", failure });
      if (failure.kind === "busy") {
        autoPays.current += 1;
        armBusyRetry(busyWaitMs(failure.retryAfterMs));
      }
      if (failure.kind === "signed_out") router.push(FAN_SIGN_IN);
      if (failure.kind === "unverified") member.askToConfirmEmail(CONFIRM_EMAIL_TO_BUY);
    },
    [dispatch, router, member, leave, seated, handBack, armBusyRetry, draft, eventId],
  );

  /** POST …/checkout, once more with a new key when the server ended the attempt (409 other client or expired). */
  const start = useCallback(
    async (buyerName: string): Promise<CheckoutResult> => {
      if (!api) throw new ApiError(0, "No API.");
      // A checkout of this buyer's for the event that's still being cancelled holds its tickets and its promo code.
      await checkoutReleases.settled(eventId);
      try {
        return await startCheckout(api, eventId, input(buyerName));
      } catch (err) {
        if (classifyFailure(err, { hasOrder: false }).kind !== "new_attempt") throw err;
        return startCheckout(api, eventId, input(buyerName));
      }
    },
    [api, eventId, input],
  );

  /**
   * Reads the order's payment, then pays it the chosen way: the wallet's sheet, or the card in Stripe's field (unless
   * the total changed, or it's settled). The order's own publishable key is the one used.
   */
  const payOrder = useCallback(
    async (orderId: string, buyerName: string) => {
      if (!api) return;
      const shownTotal = latest.current.figures.totalCents;
      const lookup = await getCheckoutPayment(api, orderId);
      dispatch({ type: "payment", lookup, receivedAt: Date.now() });
      if (lookup.status !== "open" || !lookup.paymentSheet || lookup.totalCents !== shownTotal) return;
      const key = lookup.paymentSheet.publishableKey;
      if (!isPublishableKey(key)) {
        dispatch({ type: "failure", failure: { kind: "error", message: null } });
        return;
      }
      const sdk = await ensureStripe();
      if (!sdk) {
        cancelPatiently(api, orderId).then(
          (result) => handBack(seatReturnFromCancel(result)),
          () => handBack(seatReturnFromCancel(null)),
        );
        dispatch({ type: "stripe_missing" });
        return;
      }
      const fieldsShown = stripeKey.current !== null;
      if (!(await prepareStripe(sdk, key, false))) {
        dispatch({ type: "failure", failure: { kind: "error", message: null } });
        return;
      }
      const via = methodRef.current === "wallet" && wallet ? "wallet" : "card";
      if (via === "card" && (!fieldsShown || !cardComplete.current)) {
        // The card field has only just appeared (Stripe set up with the order's key), or isn't filled in: the order
        // stays open, and the buyer types the card in, then presses Pay again.
        if (mounted.current) setCardError(CARD_INCOMPLETE);
        dispatch({ type: "failure", failure: { kind: "cancelled" } });
        return;
      }
      dispatch({ type: "presented" });
      const result =
        via === "wallet"
          ? await confirmWallet(sdk, { clientSecret: lookup.clientSecret, totalCents: lookup.totalCents, publishableKey: key })
          : await withBankCheck(sdk, lookup.clientSecret, () => confirmCard(sdk, { clientSecret: lookup.clientSecret, buyerName, email }));
      dispatch({ type: "paid", result, via });
    },
    [api, dispatch, ensureStripe, email, handBack, prepareStripe, wallet, withBankCheck],
  );

  /**
   * A free order: issued already (its confirmation page's id), so the basket is done with now, whatever Back does next.
   * One read, then Done; a read that fails is tried again (Confirming), as the tickets are theirs either way.
   */
  const freeBooked = useCallback(
    async (orderId: string) => {
      if (!api) return;
      dispatch({ type: "order_created", orderId });
      checkoutSelections.clear(eventId);
      handBack({ kind: "done" });
      const order = await getOrder(api, orderId).catch(() => null);
      dispatch(order === null || order.status === "pending" ? { type: "confirming" } : { type: "order", order });
    },
    [api, dispatch, eventId, handBack],
  );

  const pay = useCallback(async () => {
    const now = latest.current;
    if (now.phase === "starting" || now.phase === "paying" || !api) return;
    clearBusyRetry();
    // The buyer's own press starts the screen's tries again.
    if (!autoPress.current) autoPays.current = 0;
    autoPress.current = false;
    const buyerName = name.trim();
    if (!now.orderId) {
      const problem = buyerNameError(name);
      if (problem) {
        dispatch({ type: "name_error", message: problem });
        nameRef.current?.focus();
        return;
      }
    }
    // Card, with Stripe's field on screen: it's filled in before anything is held or charged.
    if (!isFree(now) && methodRef.current === "card" && stripeKey.current !== null && !cardComplete.current) {
      setCardError(CARD_INCOMPLETE);
      cardRef.current?.focus();
      return;
    }
    if (auth.status === "offline") {
      dispatch({ type: "failure", failure: { kind: "offline" } });
      return;
    }
    if (auth.status !== "signed-in") {
      dispatch({ type: "failure", failure: { kind: "signed_out" } });
      router.push(FAN_SIGN_IN);
      return;
    }
    // Client-side first (§5.6): the session says the email isn't confirmed, so the alert, not the call.
    if (!auth.emailConfirmed) {
      dispatch({ type: "failure", failure: { kind: "unverified" } });
      member.askToConfirmEmail(CONFIRM_EMAIL_TO_BUY);
      return;
    }
    dispatch({ type: "start" });
    cacheEpoch.current ??= deviceTicketsCache().epoch();
    pendingEpoch.current ??= devicePendingPayments().epoch();
    try {
      let orderId = now.orderId;
      if (!orderId) {
        // A paid checkout needs Stripe's module: find out before an order is made for nothing.
        if (!isFree(now) && !(await ensureStripe())) {
          dispatch({ type: "stripe_missing" });
          return;
        }
        let result: CheckoutResult;
        if (isFree(now)) {
          // Looked for before and after, so a lost answer never books them twice (free-booking.ts).
          const seatIds = draft.seats?.seats.map((seat) => seat.seatId) ?? [];
          const request = { account: auth.userId, eventId, event: draft.event, figures: now.figures, seatIds, visit };
          const booking = await bookFree(api, deviceLostBookings(), request, () => start(buyerName));
          if (booking.kind === "already") {
            dispatch({ type: "failure", failure: { kind: "already_booked", have: booking.have, more: peopleIn(now.figures) } });
            return;
          }
          if (booking.kind === "unchecked") {
            dispatch({ type: "failure", failure: { kind: "tickets_unread" } });
            return;
          }
          if (booking.kind === "unknown") {
            dispatch({ type: "failure", failure: { kind: "maybe_booked" } });
            return;
          }
          if (booking.kind === "booked") {
            await freeBooked(booking.orderId);
            return;
          }
          result = booking.result;
        } else result = await start(buyerName);
        if ("status" in result) {
          dispatch({ type: "confirmation_sent", hours: result.expiresInHours });
          return;
        }
        orderId = checkoutOrderId(result);
        if (!orderId) {
          dispatch({ type: "failure", failure: { kind: "not_found" } });
          return;
        }
        if (isFree(now) && result.orderId !== undefined) {
          // Priced since the tickets were chosen: the buyer was told it's free, so the order goes and they choose again.
          const cancel = cancelPatiently(api, orderId);
          // Seats are held for it: back in the picker, the buyer hears whether they were released.
          if (seated) handBack(seatReturnFromCancel(await seatsReleased(cancel)));
          else cancel.catch(() => undefined);
          dispatch({ type: "failure", failure: { kind: "stock", message: NOT_FREE_ANY_MORE } });
          return;
        }
        if (result.orderId === undefined) {
          await freeBooked(orderId);
          return;
        }
        dispatch({ type: "order_created", orderId });
        await keepPending(orderId);
      }
      await payOrder(orderId, buyerName);
    } catch (err) {
      fail(err);
    }
  }, [name, auth, dispatch, router, member, ensureStripe, start, api, payOrder, fail, clearBusyRetry, keepPending, freeBooked, eventId, draft, seated, handBack, visit]);

  /**
   * The busy retry with the wallet chosen: the payment read again, nothing more. Apple Pay's and Google Pay's sheets open
   * only on the buyer's own press, so the footer then says the wallet's ready.
   */
  const recheckPayment = useCallback(async () => {
    const orderId = latest.current.orderId;
    if (!api || !orderId) return;
    try {
      const lookup = await getCheckoutPayment(api, orderId);
      dispatch({ type: "payment", lookup, receivedAt: Date.now() });
      dispatch({ type: "busy_over", wallet: walletName(Platform.OS) });
    } catch (err) {
      fail(err);
    }
  }, [api, dispatch, fail]);

  useEffect(() => {
    payAgain.current = () => {
      if (methodRef.current === "wallet" && wallet) {
        recheckPayment();
        return;
      }
      autoPress.current = true;
      pay();
    };
  }, [pay, recheckPayment, wallet]);

  // Gone: no press of Pay by itself after.
  useEffect(
    () => () => {
      if (busyTimer.current) clearTimeout(busyTimer.current);
    },
    [],
  );

  // "Show me as going" (App v8 E4, on by default): read before Pay whether it can work. It can't
  // without a Who's Going profile, or with Who's Going off for the event: then it's off, can't be turned on, and says
  // why (show-going.ts).
  useEffect(() => {
    if (!api || !account) return;
    const controller = new AbortController();
    readShowGoing(api, eventId, controller.signal).then(
      (check) => {
        if (controller.signal.aborted || !mounted.current) return;
        setGoingCheck(check);
        if (showGoingUnavailable(check) !== null) {
          showGoingRef.current = false;
          setShowGoing(false);
        }
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api, account, eventId]);

  const close = useCallback(() => {
    setLeaving(null);
    const now = latest.current;
    if (!canClose(now) || closing.current) return;
    // Leaving: Pay is never pressed by itself after this.
    clearBusyRetry();
    if (closeCancels(now) && api && now.orderId) {
      const { orderId } = now;
      void keepPending(orderId, true);
      const cancel = cancelPatiently(api, orderId);
      checkoutReleases.add(eventId, cancel);
      cancel
        .then((result) => {
          // Still processing (or no answer): kept, and asked about at the next launch.
          if (result.status !== "processing") forgetPending(orderId);
          if (result.status !== "paid") return;
          Alert.alert(PAID_WHILE_CLOSING_TITLE, PAID_WHILE_CLOSING_BODY, [{ text: VIEW_TICKETS, onPress: () => router.push(TICKETS) }, { text: "OK" }]);
        })
        .catch(() => undefined);
      announceQueued(CHECKOUT_CLOSED_ANNOUNCEMENT);
      if (seated) {
        // The picker reads how it ended as it comes back into view: wait (a little) for the cancel's answer first.
        closing.current = true;
        seatsReleased(cancel).then((result) => {
          handBack(seatReturnFromCancel(result));
          closing.current = false;
          leave();
        });
        return;
      }
    }
    leave();
  }, [api, router, leave, seated, handBack, setLeaving, clearBusyRetry, keepPending, forgetPending, eventId]);

  const viewTickets = useCallback(() => {
    const now = latest.current;
    leave();
    router.push(TICKETS);
    if (now.outcome?.kind === "done" && now.orderId && account) {
      chooseTicket(account, doneTicketItem(now.orderId, now.outcome.order, draft.event));
      router.push(TICKET);
    }
  }, [leave, router, account, draft.event]);

  /**
   * The header's Back: with tickets held (an open order), "Leave checkout?" (App v8 X1) first, whose Leave cancels the
   * order; before any order, straight back to the event. Nothing while the order is being made or paid.
   */
  const back = useCallback(() => {
    const now = latest.current;
    if (!canClose(now) || closing.current) return;
    // No Pay by itself under X1: Keep buying starts the wait again (keepBuying).
    clearBusyRetry();
    if (closeCancels(now) && now.orderId) {
      setLeaving(now.deadline === null ? "" : holdTime(Math.max(0, now.deadline - Date.now())));
      return;
    }
    close();
  }, [close, setLeaving, clearBusyRetry]);

  /** X1's Keep buying (or Android back over it): the dialog goes, and a busy retry that Back stopped waits again. */
  const keepBuying = useCallback(() => {
    setLeaving(null);
    const now = latest.current;
    if (!busyTimer.current && now.phase === "open" && now.notice?.kind === "busy") armBusyRetry(BUSY_RETRY.minMs);
  }, [setLeaving, armBusyRetry]);

  // Android back does what Back does (and puts X1 away when it's up), and nothing while the order is being made or paid.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (leaving !== null) keepBuying();
      else back();
      return true;
    });
    return () => subscription.remove();
  }, [back, keepBuying, leaving]);

  // A bank's page sends the buyer back to the app: the root layout hands Stripe's return to Stripe (stripe-redirect.ts).

  // A notice moves focus to itself (a cancel, a decline, a refusal, a total that changed).
  useEffect(() => {
    if (state.notice) return focusOn(noticeRef);
  }, [state.notice]);

  // The ending: for a seated checkout's picker (tickets issued, or the time to pay ran out), and the order is settled.
  const ending = state.phase === "outcome" ? state.outcome : null;
  useEffect(() => {
    if (!ending) return;
    handBack(seatReturnFromOutcome(ending));
    const { orderId } = latest.current;
    if (orderId && isSettled(ending) && !unsure.current) forgetPending(orderId);
  }, [ending, handBack, forgetPending]);

  // Done: the selection starts again, and the tickets are kept on this phone for the door (the encrypted cache). With
  // "Show me as going" on, the buyer joins Who's Going. A refusal changes nothing about the tickets, but it's never
  // silent: E5 says so, with Add yourself for the 409 (no Who's Going profile).
  const done = state.outcome?.kind === "done" ? state.outcome.order : null;
  const goingSent = useRef(false);
  useEffect(() => {
    if (!done) return;
    if (showGoingRef.current && api && !goingSent.current) {
      goingSent.current = true;
      // Only this: a ticketless "I'm going" the buyer tapped earlier stays as it is. Withdrawing it now would move the
      // two public counts in step and so name their tap (docs/architecture.md, "Counted separately").
      joinWhosGoing(api, eventId).catch((err: unknown) => {
        if (mounted.current) setGoingRefused(goingNoteFor(err));
      });
    }
    checkoutSelections.clear(eventId);
    const orderId = latest.current.orderId;
    if (account && orderId && cacheEpoch.current !== null) {
      const item = doneTicketItem(orderId, done, draft.event);
      deviceTicketsCache()
        .writeView(account, itemKey(item), orderView(done), cacheEpoch.current)
        .catch(() => undefined);
    }
  }, [done, eventId, account, draft.event, api]);

  // Back to the front while the order is open: what the server says now (paid elsewhere, closed, still open).
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active" || !api) return;
      const now = latest.current;
      if (now.phase === "open" && now.orderId) {
        getCheckoutPayment(api, now.orderId)
          .then((lookup) => dispatch({ type: "payment", lookup, receivedAt: Date.now() }))
          .catch(() => undefined);
      }
      // Processing: polling resumes once.
      if (now.phase === "outcome" && now.outcome?.kind === "processing") {
        dispatch({ type: "confirming" });
        setPollRound((round) => round + 1);
      }
    });
    return () => subscription.remove();
  }, [api, dispatch]);

  // Confirming: read the order until it's settled (the webhook fulfils it; the phone only watches).
  const confirming = state.phase === "confirming" && state.orderId !== null && !state.confirmOffline;
  useEffect(() => {
    const orderId = latest.current.orderId;
    if (!confirming || !api || !orderId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let unanswered = 0;
    const later = (ms: number) => {
      if (!stopped) timer = setTimeout(tick, ms);
    };
    const tick = async () => {
      try {
        const order = await getOrder(api, orderId);
        if (stopped) return;
        unanswered = 0;
        dispatch({ type: "order", order });
        if (order.status !== "pending") return;
        tries += 1;
      } catch (err) {
        if (stopped) return;
        if (err instanceof ApiError && err.status === 404) return dispatch({ type: "failure", failure: { kind: "not_found" } });
        if (err instanceof ApiError && err.status === 429) return later(CONFIRM_POLL.rateLimitedWaitMs);
        if (err instanceof ApiError && err.status === 0) {
          unanswered += 1;
          if (unanswered >= CONFIRM_POLL.offlineAfter) return dispatch({ type: "confirm_offline", offline: true });
          return later(CONFIRM_POLL.everyMs);
        }
        tries += 1;
      }
      if (tries < CONFIRM_POLL.tries) return later(CONFIRM_POLL.everyMs);
      // A free order has no payment to ask about.
      if (isFree(latest.current)) return dispatch({ type: "processing" });
      // Out of tries: what the payment says (Stripe still processing, or the webhook is late).
      try {
        const lookup = await getCheckoutPayment(api, orderId);
        if (stopped) return;
        if (lookup.status === "processing" || lookup.status === "done") dispatch({ type: "processing" });
        else dispatch({ type: "payment", lookup, receivedAt: Date.now() });
      } catch {
        if (!stopped) dispatch({ type: "processing" });
      }
    };
    tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [confirming, api, dispatch, pollRound]);

  // Unconfirmed: read the payment again a few times, as the web does; a payment Stripe has goes back to confirming.
  const unconfirmed = state.phase === "outcome" && state.outcome?.kind === "unconfirmed";
  useEffect(() => {
    const orderId = latest.current.orderId;
    if (!unconfirmed || !api || !orderId) return;
    let stopped = false;
    let reads = 0;
    const timer = setInterval(() => {
      reads += 1;
      if (reads >= UNCONFIRMED_POLL.tries) clearInterval(timer);
      getCheckoutPayment(api, orderId)
        .then((lookup) => {
          if (!stopped && (lookup.status === "processing" || lookup.status === "done")) dispatch({ type: "payment", lookup, receivedAt: Date.now() });
        })
        .catch(() => undefined);
    }, UNCONFIRMED_POLL.everyMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [unconfirmed, api, dispatch]);

  // The countdown ran out with the order open: the server's verdict a second later (time's up, or paid in time).
  // Stripe busy: asked again after Retry-After (BUSY_RETRY.deadlineTries in all), then time's up.
  const expiring = useRef(false);
  const expire = useCallback(() => {
    if (expiring.current) return;
    expiring.current = true;
    const read = (attempt: number) => {
      const now = latest.current;
      if (now.phase !== "open" || !now.orderId || !api || !mounted.current) {
        // Paying: asked when that ends with the order still open (below).
        expiring.current = false;
        return;
      }
      getCheckoutPayment(api, now.orderId)
        .then((lookup) => dispatch(lookup.status === "open" ? { type: "time_up" } : { type: "payment", lookup, receivedAt: Date.now() }))
        .catch((err: unknown) => {
          const wait = busyRetryMs(err);
          if (wait !== null && attempt < BUSY_RETRY.deadlineTries) setTimeout(() => read(attempt + 1), wait);
          else {
            unsure.current = true;
            dispatch({ type: "time_up" });
          }
        });
    };
    setTimeout(() => read(1), DEADLINE_GRACE_MS);
  }, [api, dispatch]);

  // The time ran out while paying (the countdown says so once, and a payment under way isn't cut short), and the
  // payment was then cancelled or declined: the same verdict, not a checkout left open at 0:00.
  const { phase, deadline } = state;
  useEffect(() => {
    if (phase === "open" && deadline !== null && deadline <= Date.now()) expire();
  }, [phase, deadline, expire]);

  const busy = state.phase === "starting" || state.phase === "paying";
  const StripeCardField = sdk?.CardField;
  const cardField = StripeCardField ? (
    <StripeCardField
      ref={cardRef}
      testID="card-field"
      accessibilityLabel={CARD_DETAILS_LABEL}
      postalCodeEnabled={false}
      cardStyle={cardFieldStyle()}
      placeholders={CARD_PLACEHOLDERS}
      disabled={busy}
      onCardChange={(card) => {
        cardComplete.current = card.complete;
        if (card.complete) setCardError(null);
      }}
      onFocus={() => setCardFocused(true)}
      onBlur={() => setCardFocused(false)}
      style={styles.cardField}
    />
  ) : null;
  const StripeWalletButton = wallet ? sdk?.PlatformPayButton : undefined;
  const walletButton =
    StripeWalletButton && sdk ? (
      // Apple's and Google's own buttons (Apple's guidelines: never a custom one saying "Apple Pay").
      <StripeWalletButton
        testID="wallet-button"
        type={Platform.OS === "ios" ? sdk.PlatformPay.ButtonType.Buy : sdk.PlatformPay.ButtonType.Pay}
        appearance={sdk.PlatformPay.ButtonStyle.White}
        borderRadius={WALLET_BUTTON_RADIUS}
        disabled={busy}
        onPress={pay}
        style={styles.walletButton}
      />
    ) : null;
  const slug = draft.event.slug;
  const shareContent = useMemo(() => eventShareContent(draft.event, siteUrl("")), [draft.event]);

  return (
    <CheckoutView
      event={draft.event}
      email={email}
      state={state}
      name={name}
      imageUrl={api?.assetUrl(draft.event.imageUrl)}
      walletName={walletName(Platform.OS)}
      pay={{
        method: wallet ? method : "card",
        onMethod: (next) => {
          chooseMethod(next, true);
          if (next === "card") setTimeout(() => cardRef.current?.focus(), 0);
        },
        wallet: wallet ? walletName(Platform.OS) : null,
        cardField,
        onCardBoxPress: () => cardRef.current?.focus(),
        cardFocused,
        cardError,
        walletButton,
      }}
      showGoing={showGoing}
      showGoingUnavailable={showGoingUnavailable(goingCheck)}
      onShowGoing={(value) => {
        showGoingRef.current = value;
        setShowGoing(value);
      }}
      dialogs={{
        leaving: leaving !== null,
        timeLeft: leaving ?? "",
        onKeepBuying: keepBuying,
        onLeave: close,
        onWalletRetry: () => {
          dispatch({ type: "wallet_failure_seen" });
          pay();
        },
        onWalletToCard: () => {
          dispatch({ type: "wallet_failure_seen" });
          chooseMethod("card", true);
        },
        onWalletDismiss: () => dispatch({ type: "wallet_failure_seen" }),
        bankCheck,
      }}
      done={{
        storyCardUrl: storyCardUrl(slug),
        imageUrl: api?.assetUrl(draft.event.imageUrl),
        shareFailed,
        onShareStory: async () => {
          setShareFailed(null);
          await shareStoryCard({ slug, os: Platform.OS, fallback: shareContent }).catch(() => setShareFailed(SHARE_FAILED_MESSAGE));
        },
        onShareEvent: () => {
          setShareFailed(null);
          openShareSheet(shareContent).catch(() => setShareFailed(SHARE_FAILED_MESSAGE));
        },
        onCopyLink: () => {
          setShareFailed(null);
          return Clipboard.setStringAsync(publicEventUrl(slug, siteUrl(""))).catch(() => false);
        },
        // The in-app browser, not openURL: the site's links open the app itself (app links), which would loop back here.
        onAddToCalendar: () => {
          WebBrowser.openBrowserAsync(calendarUrl(slug)).catch(() => undefined);
        },
        // Not shown on Who's Going: the 409 (no profile) or, with the toggle off for want of one, Add yourself, right
        // there; any other refusal, a line. Nothing when the buyer turned it off, or Who's Going is off.
        goingNote: goingRefused ?? (goingCheck === "no_profile" ? "profile" : null),
        onAddYourself: async (displayName) => {
          if (!api) return addYourselfFailure(null);
          try {
            await addYourselfToWhosGoing(api, eventId, displayName);
            if (mounted.current) setGoingRefused("added");
            announceQueued(ADDED);
            return null;
          } catch (err) {
            return addYourselfFailure(err);
          }
        },
      }}
      titleRef={titleRef}
      nameRef={nameRef}
      noticeRef={noticeRef}
      onPay={pay}
      onClose={back}
      onNameChange={setName}
      onBackToEvent={leave}
      onViewTickets={viewTickets}
      onBuyOnWeb={() => {
        WebBrowser.openBrowserAsync(draft.webCheckoutUrl).catch(() => undefined);
      }}
      onRetryConfirm={() => {
        dispatch({ type: "confirm_offline", offline: false });
        setPollRound((round) => round + 1);
      }}
      onExpire={expire}
    />
  );
}

const styles = StyleSheet.create({
  cardField: { width: "100%", height: CARD_FIELD_HEIGHT },
  walletButton: WALLET_BUTTON,
});
