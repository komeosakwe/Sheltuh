import Constants, { ExecutionEnvironment } from "expo-constants";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Alert, AppState, BackHandler, type TextInputInstance, type TextInstance } from "react-native";
import { cancelCheckout, checkoutOrderId, getCheckoutPayment, getOrder, startCheckout, type CheckoutInput } from "~/api/checkout";
import { ApiError } from "~/api/client";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { applePayEnv, applePayMerchantId } from "~/config/env";
import { FAN_SIGN_IN, useMember } from "~/fan/member/MemberProvider";
import { CONFIRM_EMAIL_TO_BUY } from "~/fan/member/member-words";
import { deviceTicketsCache } from "~/fan/tickets/device";
import { itemKey, orderView } from "~/fan/tickets/ticket-view";
import { chooseTicket } from "~/fan/tickets/tickets-store";
import { seatCheckout, seatReturnFromCancel, seatReturnFromError, seatReturnFromOutcome, type SeatCheckoutReturn } from "~/fan/seats/handoff";
import { buyerNameError, type CheckoutResult, type CustomerOrder, type MyTicketOrderItem } from "~/shared";
import { announceQueued, focusOn } from "~/ui/announce";
import { CHECKOUT_CLOSED_ANNOUNCEMENT, PAID_WHILE_CLOSING_BODY, PAID_WHILE_CLOSING_TITLE, VIEW_TICKETS } from "./checkout-copy";
import { checkoutDraft, draftFigures, draftLines, draftSeats, isEmptyDraft, type CheckoutDraft, type DraftEvent } from "./checkout-draft";
import { canClose, checkoutReducer, classifyFailure, closeCancels, initialCheckout, isFree, type CheckoutEvent, type CheckoutState } from "./checkout-machine";
import { checkoutSelections } from "./checkout-store";
import { CheckoutView } from "./CheckoutView";
import { isPublishableKey, prepareSheet, presentSheet } from "./payment-sheet";
import { loadStripeModule, type StripeModule } from "./stripe-module";
import { isStripeRedirect, stripeReturnUrl } from "./stripe-redirect";

/** Confirming: the order is read every 2 s, 12 times; 3 unanswered reads in a row show the offline line (§6.3). */
export const CONFIRM_POLL = { everyMs: 2_000, tries: 12, offlineAfter: 3, rateLimitedWaitMs: 10_000 } as const;
/** Unconfirmed: the payment is read again every 10 s, 3 times, as the web does. */
export const UNCONFIRMED_POLL = { everyMs: 10_000, tries: 3 } as const;
/** At the deadline, the payment is read 1 s after it (as the web), for the server's own verdict. */
export const DEADLINE_GRACE_MS = 1_000;
/**
 * Closing a seated checkout waits this long for the cancel's answer before going back to the seat picker, so the
 * picker says what happened to the held seats as it comes into view (otherwise: release_failed, the hold lapses).
 */
export const SEAT_RELEASE_WAIT_MS = 8_000;

/** Where Me → Tickets and a ticket are. */
const TICKETS = "/tickets";
const TICKET = "/tickets/view";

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
  const [pollRound, setPollRound] = useState(0);
  const latest = useRef<CheckoutState>(state);
  const mounted = useRef(true);
  const stripe = useRef<StripeModule | null>(null);
  // The Tickets cache's wipe count when this checkout started: a sign-out since then means nothing is written.
  const cacheEpoch = useRef<number | null>(null);
  const titleRef = useRef<TextInstance>(null);
  const nameRef = useRef<TextInputInstance>(null);
  const noticeRef = useRef<TextInstance>(null);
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

  const leave = useCallback(() => {
    checkoutDraft.clear();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [router]);

  const ensureStripe = useCallback(async (): Promise<StripeModule | null> => {
    stripe.current ??= await loadStripeModule();
    return stripe.current;
  }, []);

  const input = useCallback(
    (buyerName: string): CheckoutInput => ({
      lineItems: draftLines(draft),
      ...(draft.seats ? { seats: draftSeats(draft) } : {}),
      buyerEmail: email ?? "",
      buyerName,
      ...(draft.trackingCode ? { trackingCode: draft.trackingCode } : {}),
    }),
    [draft, email],
  );

  /** A failure, told: sign-in, the email alert, or the web's checkout when paying in the app is off. */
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
      const failure = classifyFailure(err, { hasOrder: latest.current.orderId !== null });
      dispatch({ type: "failure", failure });
      if (failure.kind === "signed_out") router.push(FAN_SIGN_IN);
      if (failure.kind === "unverified") member.askToConfirmEmail(CONFIRM_EMAIL_TO_BUY);
      if (failure.kind === "sheet_off") {
        leave();
        WebBrowser.openBrowserAsync(draft.webCheckoutUrl).catch(() => undefined);
      }
    },
    [dispatch, router, member, leave, draft.webCheckoutUrl, seated, handBack],
  );

  /** POST …/checkout, once more with a new key when the server ended the attempt (409 other client or expired). */
  const start = useCallback(
    async (buyerName: string): Promise<CheckoutResult> => {
      if (!api) throw new ApiError(0, "No API.");
      try {
        return await startCheckout(api, eventId, input(buyerName));
      } catch (err) {
        if (classifyFailure(err, { hasOrder: false }).kind !== "new_attempt") throw err;
        return startCheckout(api, eventId, input(buyerName));
      }
    },
    [api, eventId, input],
  );

  /** Reads the order's payment, then sets up and presents the sheet (unless the total changed, or it's settled). */
  const payOrder = useCallback(
    async (orderId: string, buyerName: string) => {
      if (!api) return;
      const shownTotal = latest.current.figures.totalCents;
      const lookup = await getCheckoutPayment(api, orderId);
      dispatch({ type: "payment", lookup, receivedAt: Date.now() });
      if (lookup.status !== "open" || !lookup.paymentSheet || lookup.totalCents !== shownTotal) return;
      if (!isPublishableKey(lookup.paymentSheet.publishableKey)) {
        dispatch({ type: "failure", failure: { kind: "error", message: null } });
        return;
      }
      const sdk = await ensureStripe();
      if (!sdk) {
        cancelCheckout(api, orderId).then(
          (result) => handBack(seatReturnFromCancel(result)),
          () => handBack(seatReturnFromCancel(null)),
        );
        dispatch({ type: "stripe_missing" });
        return;
      }
      const sheet = {
        clientSecret: lookup.clientSecret,
        publishableKey: lookup.paymentSheet.publishableKey,
        totalCents: lookup.totalCents,
        buyerName,
        email,
        merchantId: applePayMerchantId(applePayEnv.merchantId),
        expoGo: isExpoGo(),
        returnURL: stripeReturnUrl(),
      };
      const prepared = await prepareSheet(sdk, sheet);
      if (prepared) {
        dispatch({ type: "sheet", result: prepared });
        return;
      }
      dispatch({ type: "presented" });
      dispatch({ type: "sheet", result: await presentSheet(sdk) });
    },
    [api, dispatch, ensureStripe, email, handBack],
  );

  const pay = useCallback(async () => {
    const now = latest.current;
    if (now.phase === "starting" || now.phase === "paying" || !api) return;
    const buyerName = name.trim();
    if (!now.orderId) {
      const problem = buyerNameError(name);
      if (problem) {
        dispatch({ type: "name_error", message: problem });
        nameRef.current?.focus();
        return;
      }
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
    try {
      let orderId = now.orderId;
      if (!orderId) {
        // A paid checkout needs Stripe's module: find out before an order is made for nothing.
        if (!isFree(now) && !(await ensureStripe())) {
          dispatch({ type: "stripe_missing" });
          return;
        }
        const result = await start(buyerName);
        if ("status" in result) {
          dispatch({ type: "confirmation_sent", hours: result.expiresInHours });
          return;
        }
        orderId = checkoutOrderId(result);
        if (!orderId) {
          dispatch({ type: "failure", failure: { kind: "not_found" } });
          return;
        }
        dispatch({ type: "order_created", orderId });
        if (result.orderId === undefined) {
          // A free order: issued already (its confirmation page's id). One read, then Done.
          const order = await getOrder(api, orderId);
          dispatch(order.status === "pending" ? { type: "confirming" } : { type: "order", order });
          return;
        }
      }
      await payOrder(orderId, buyerName);
    } catch (err) {
      fail(err);
    }
  }, [name, auth, dispatch, router, member, ensureStripe, start, api, payOrder, fail]);

  const close = useCallback(() => {
    const now = latest.current;
    if (!canClose(now) || closing.current) return;
    if (closeCancels(now) && api && now.orderId) {
      const cancel = cancelCheckout(api, now.orderId);
      cancel
        .then((result) => {
          if (result.status !== "paid") return;
          Alert.alert(PAID_WHILE_CLOSING_TITLE, PAID_WHILE_CLOSING_BODY, [{ text: VIEW_TICKETS, onPress: () => router.push(TICKETS) }, { text: "OK" }]);
        })
        .catch(() => undefined);
      announceQueued(CHECKOUT_CLOSED_ANNOUNCEMENT);
      if (seated) {
        // The picker reads how it ended as it comes back into view: wait (a little) for the cancel's answer first.
        closing.current = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const gaveUp = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), SEAT_RELEASE_WAIT_MS);
        });
        Promise.race([cancel.catch(() => null), gaveUp]).then((result) => {
          clearTimeout(timer);
          handBack(seatReturnFromCancel(result));
          closing.current = false;
          leave();
        });
        return;
      }
    }
    leave();
  }, [api, router, leave, seated, handBack]);

  const viewTickets = useCallback(() => {
    const now = latest.current;
    leave();
    router.push(TICKETS);
    if (now.outcome?.kind === "done" && now.orderId && account) {
      chooseTicket(account, doneTicketItem(now.orderId, now.outcome.order, draft.event));
      router.push(TICKET);
    }
  }, [leave, router, account, draft.event]);

  // Android back does what Close does, and nothing while the order is being made or the sheet is up.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close]);

  // A bank's page sends the buyer back to the app: Stripe's return goes to Stripe (iOS), while this screen is open.
  useEffect(() => {
    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (isStripeRedirect(url)) stripe.current?.handleURLCallback(url).catch(() => undefined);
    });
    return () => subscription.remove();
  }, []);

  // A notice moves focus to itself (a cancel, a decline, a refusal, a total that changed).
  useEffect(() => {
    if (state.notice) return focusOn(noticeRef);
  }, [state.notice]);

  // A seated checkout's ending, for the seat picker: tickets issued, or the time to pay ran out.
  const ending = state.phase === "outcome" ? state.outcome : null;
  useEffect(() => {
    if (ending) handBack(seatReturnFromOutcome(ending));
  }, [ending, handBack]);

  // Done: the selection starts again, and the tickets are kept on this phone for the door (the encrypted cache).
  const done = state.outcome?.kind === "done" ? state.outcome.order : null;
  useEffect(() => {
    if (!done) return;
    checkoutSelections.clear(eventId);
    const orderId = latest.current.orderId;
    if (account && orderId && cacheEpoch.current !== null) {
      const item = doneTicketItem(orderId, done, draft.event);
      deviceTicketsCache()
        .writeView(account, itemKey(item), orderView(done), cacheEpoch.current)
        .catch(() => undefined);
    }
  }, [done, eventId, account, draft.event]);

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
  const expire = useCallback(() => {
    setTimeout(() => {
      const now = latest.current;
      if (now.phase !== "open" || !now.orderId || !api) return;
      getCheckoutPayment(api, now.orderId)
        .then((lookup) => dispatch(lookup.status === "open" ? { type: "time_up" } : { type: "payment", lookup, receivedAt: Date.now() }))
        .catch(() => dispatch({ type: "time_up" }));
    }, DEADLINE_GRACE_MS);
  }, [api, dispatch]);

  return (
    <CheckoutView
      event={draft.event}
      email={email}
      state={state}
      name={name}
      titleRef={titleRef}
      nameRef={nameRef}
      noticeRef={noticeRef}
      onPay={pay}
      onClose={close}
      onNameChange={setName}
      onBackToEvent={leave}
      onViewTickets={viewTickets}
      onRetryConfirm={() => {
        dispatch({ type: "confirm_offline", offline: false });
        setPollRound((round) => round + 1);
      }}
      onExpire={expire}
    />
  );
}
