import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { Alert, AppState } from "react-native";
import { joinWhosGoing } from "~/api/going";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { deviceTicketsCache } from "~/fan/tickets/device";
import { orderView } from "~/fan/tickets/ticket-view";
import { checkPending, isSettled } from "./check-pending";
import {
  CANCEL_FAILED_BODY,
  CANCEL_FAILED_TITLE,
  CANCEL_ORDER,
  CHECK_AGAIN,
  NOT_CHARGED,
  NOT_NOW,
  ORDER_CANCELLED_TITLE,
  PAID_WHILE_CLOSING_TITLE,
  PENDING_OPEN_TITLE,
  VIEW_TICKETS,
  paidMeanwhileBody,
  pendingOpenBody,
} from "./checkout-copy";
import { checkoutDraft } from "./checkout-draft";
import type { Outcome } from "./checkout-machine";
import { cancelPatiently } from "./CheckoutScreen";
import { outcomeView } from "./CheckoutView";
import { devicePendingPayments } from "./pending-device";
import type { PendingPayment } from "./pending-payments";

/** Said even to a buyer who chose Leave: they paid, or may have. */
const ABOUT_MONEY = new Set<Outcome["kind"]>(["done", "processing", "unconfirmed", "couldnt_reserve", "order_failed"]);

const nothing = () => undefined;

/**
 * A payment the app was closed on (killed behind the bank's app, say): once the account is signed in at launch, each
 * order still on the phone (pending-payments.ts) is looked up and its outcome said, in an alert over whatever's up.
 * One that couldn't be asked about, or is still going through, is asked about again when the app comes back to the
 * front. One that was paid with "Show me as going" on joins Who's Going, as the checkout would have. One still open is never cancelled without asking: the bank's approval may be on its way. Draws nothing.
 */
export function PendingPaymentCheck() {
  const api = useApiClient();
  const { state } = useAuth();
  const account = state.status === "signed-in" ? state.userId : null;
  const router = useRouter();
  const push = useRef(router.push);
  useEffect(() => {
    push.current = router.push;
  }, [router]);

  useEffect(() => {
    if (!api || !account) return;
    const payments = devicePendingPayments();
    const cache = deviceTicketsCache();
    const since = cache.epoch();
    let live = true;
    let running = false;
    // The orders still to settle: read once, so a checkout made in this run speaks for itself.
    let waiting: PendingPayment[] | null = null;
    const saidProcessing = new Set<string>();
    // The question is still up: not asked twice when the app comes back to the front under it.
    const asking = new Set<string>();
    const answered = (payment: PendingPayment, then: () => void) => () => {
      asking.delete(payment.orderId);
      then();
    };

    const forget = async (payment: PendingPayment) => {
      waiting = (waiting ?? []).filter((other) => other !== payment);
      await payments.remove(payment.orderId);
    };

    const cancelOrder = async (payment: PendingPayment) => {
      try {
        const { status } = await cancelPatiently(api, payment.orderId);
        if (!live) return;
        // Paid after all, or on its way: the next look says which.
        if (status !== "released") return void run();
        Alert.alert(ORDER_CANCELLED_TITLE, NOT_CHARGED);
        await forget(payment);
      } catch {
        if (live) Alert.alert(CANCEL_FAILED_TITLE, CANCEL_FAILED_BODY);
      }
    };

    const say = (payment: PendingPayment, outcome: Outcome) => {
      if (payment.left && !ABOUT_MONEY.has(outcome.kind)) return;
      const viewTickets = { text: VIEW_TICKETS, onPress: () => push.current("/tickets") };
      if (outcome.kind === "done") {
        Alert.alert(PAID_WHILE_CLOSING_TITLE, paidMeanwhileBody(payment.eventTitle), [viewTickets, { text: "OK" }]);
        return;
      }
      const { copy } = outcomeView(outcome, { title: payment.eventTitle }, undefined, { onBackToEvent: nothing, onViewTickets: nothing, onBuyOnWeb: nothing });
      const body = copy.body.includes(payment.eventTitle) ? copy.body : `${payment.eventTitle}: ${copy.body}`;
      Alert.alert(copy.title, body, outcome.kind === "unconfirmed" ? [viewTickets, { text: "OK" }] : [{ text: "OK" }]);
    };

    const settle = async (payment: PendingPayment) => {
      if (asking.has(payment.orderId)) return;
      const standing = await checkPending(api, payment.orderId, () => !live);
      if (!live || standing.kind === "later") return;
      if (standing.kind === "open") {
        // They chose Leave, and its cancel never got through: it's sent again.
        if (payment.left) {
          const { status } = await cancelPatiently(api, payment.orderId);
          if (status === "released") await forget(payment);
          return;
        }
        asking.add(payment.orderId);
        Alert.alert(PENDING_OPEN_TITLE, pendingOpenBody(payment.eventTitle), [
          { text: CHECK_AGAIN, onPress: answered(payment, () => void run()) },
          { text: CANCEL_ORDER, style: "destructive", onPress: answered(payment, () => void cancelOrder(payment)) },
          { text: NOT_NOW, style: "cancel", onPress: answered(payment, nothing) },
        ]);
        return;
      }
      const { outcome } = standing;
      if (!isSettled(outcome)) {
        if (!saidProcessing.has(payment.orderId)) say(payment, outcome);
        saidProcessing.add(payment.orderId);
        return;
      }
      say(payment, outcome);
      if (outcome.kind === "done") await cache.writeView(account, `order:${payment.orderId}`, orderView(outcome.order), since).catch(nothing);
      await forget(payment);
      // Once, and only after it's forgotten, so it never comes back after they've taken it off. Refused or offline, the
      // tickets are theirs all the same, and the event page still offers it.
      if (outcome.kind === "done" && payment.showGoing) await joinWhosGoing(api, payment.eventId).catch(nothing);
    };

    const run = async () => {
      // Never over an open checkout, which tells its own.
      if (running || !live || checkoutDraft.get()) return;
      running = true;
      try {
        waiting ??= await payments.list(account);
        // One at a time; one that fails (the storage, the cancel) is left for the next look.
        for (const payment of [...waiting]) await settle(payment).catch(nothing);
      } catch {
        // The storage couldn't be read: tried again as the app next comes to the front.
      } finally {
        running = false;
      }
    };

    void run();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void run();
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [api, account]);

  return null;
}
