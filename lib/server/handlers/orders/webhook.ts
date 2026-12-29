import type Stripe from "stripe";
import type { Deps } from "../../deps";
import { sendWaitlistEmailsSoon } from "../../email-outbox";
import { HttpError, ok, readText } from "../../http";
import { raiseOpsNotice } from "../../ops-notice";
import { handleSubscriptionEvent, isSubscriptionEvent } from "../../pro-billing";
import type { Handler } from "../../route";
import { webhookModeAction } from "../../stripe-keys";
import { handleDispute, isDisputeEvent } from "../disputes";
import { syncConnectedAccount } from "../organisers";
import { recordRefundStatus } from "./refund-status";
import { recordPaymentRefund } from "./refunds";
import { failPendingOrder, findOrder, handleCompleteSession, handlePaymentIntentEvent } from "./settlement";

/**
 * A signed event of the other Stripe mode (webhookModeAction, ../stripe-keys.ts):
 * nothing is read or changed for it, and the admins are told (at most one
 * email an hour, or a day for test events). A live event is thrown back as a
 * 500 so Stripe keeps delivering it; a test one is acknowledged.
 */
async function refuseOtherMode(deps: Deps, event: Stripe.Event, action: "retry" | "ignore", received: Response): Promise<Response> {
  if (action === "retry") {
    await raiseOpsNotice(deps, "stripe-live-event-test-key", "1 hour", {
      title: "Live payment events can't be processed",
      lead: "Stripe sent a live event, but this deployment has a test secret key. Tickets aren't issued until that's fixed.",
      facts: [`Event type: ${event.type}`],
      todo: [
        "Set STRIPE_SECRET_KEY, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY and STRIPE_WEBHOOK_SECRET to the live ones and redeploy.",
        "Nothing is lost: Stripe sends each event again for up to 3 days. After the redeploy, resend any that are still failing from Stripe, Developers, Webhooks.",
      ],
      stripeEventId: event.id,
      raisedAt: new Date(),
    });
    throw new HttpError(500, "This event can't be processed yet.");
  }
  console.warn(`Stripe ${event.id}: a test-mode ${event.type} event was ignored: only live payments count here.`);
  // A live Connect endpoint is sent its accounts' test events too: expected, so no alert.
  if (!event.account) {
    await raiseOpsNotice(deps, "stripe-test-event-ignored", "1 day", {
      title: "Test payment events are being ignored",
      lead: "A Stripe test-mode event reached a deployment that only takes live payments. No tickets were issued for it.",
      facts: [`Event type: ${event.type}`],
      todo: [
        "Check that STRIPE_WEBHOOK_SECRET is the live endpoint's signing secret and STRIPE_SECRET_KEY the live key: with a test one here, live payments fail their checks.",
        "Delete the test-mode webhook endpoint, or point it only at a site with its own database (previews usually share the live one).",
      ],
      stripeEventId: event.id,
      raisedAt: new Date(),
    });
  }
  return received;
}

/**
 * An event of our own account signed with the connected accounts' secret:
 * nothing is read or changed for it, the admins are told (at most one email
 * an hour), and it's answered with an error so Stripe keeps delivering it
 * until the endpoints are put right.
 */
async function refuseMisrouted(deps: Deps, event: Stripe.Event): Promise<never> {
  await raiseOpsNotice(deps, "stripe-endpoint-mixed-up", "1 hour", {
    title: "Stripe's webhook endpoints are mixed up",
    lead: "An event about our own payments arrived signed for the connected accounts' endpoint. It isn't processed until that's fixed.",
    facts: [`Event type: ${event.type}`],
    todo: [
      "In Stripe, Developers, Webhooks: the endpoint for connected accounts should listen to connected accounts only, the other to your account.",
      "In Vercel, STRIPE_WEBHOOK_SECRET is your account's endpoint's signing secret and STRIPE_CONNECT_WEBHOOK_SECRET the connected accounts' one. Correct them and redeploy.",
      "Stripe sends each event again for up to 3 days. Resend any still failing after that from Developers, Webhooks.",
    ],
    stripeEventId: event.id,
    raisedAt: new Date(),
  });
  throw new HttpError(500, "This event can't be processed yet.");
}

/**
 * The event, when it's signed by our endpoint, or by the one for connected
 * accounts (its own signing secret, when there is one); else undefined.
 */
function verifiedEvent(deps: Deps, rawBody: string, signature: string): (Stripe.Event & { fromConnectEndpoint: boolean }) | undefined {
  const { webhooks } = deps.stripe();
  const connectSecret = deps.stripeConnectWebhookSecret();
  try {
    return { ...webhooks.constructEvent(rawBody, signature, deps.stripeWebhookSecret()), fromConnectEndpoint: false };
  } catch {
    if (!connectSecret) return undefined;
  }
  try {
    return { ...webhooks.constructEvent(rawBody, signature, connectSecret), fromConnectEndpoint: true };
  } catch {
    return undefined;
  }
}

/**
 * The largest webhook body read (bytes): far above any Stripe event (a few
 * KB, the largest tens of KB). Anything bigger is a 413 before its signature
 * is checked.
 */
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

/**
 * POST /api/stripe/webhook — Stripe calls this directly; the signature is
 * the only trust boundary. Payment confirmation is the only point an order
 * becomes paid and inventory is taken, so an abandoned checkout never holds
 * tickets. A paid session (or the app's succeeded payment intent) is
 * fulfilled only when it charged exactly the order's stored total in AUD
 * (moneyMismatch); otherwise nothing is issued, the order fails, an
 * `amount_mismatch` payment exception is opened and the payment is refunded
 * in full. An event of the other Stripe mode (test or live) settles nothing
 * (refuseOtherMode). A connected account's own events settle nothing either:
 * its `account.updated` refreshes that host's payout status
 * (syncConnectedAccount, ./organisers.ts). Nor does a host's Pro subscription
 * (handleSubscriptionEvent, ../pro-billing.ts), whose payments name no order.
 */
export const stripeWebhook: Handler = async (req, _params, deps) => {
  const signature = req.headers.get("stripe-signature");
  if (!signature) throw new HttpError(400, "Missing Stripe-Signature header.");
  const rawBody = await readText(req, MAX_WEBHOOK_BODY_BYTES);

  const event = verifiedEvent(deps, rawBody, signature);
  if (!event) throw new HttpError(400, "Invalid webhook signature.");
  const received = ok({ received: true });

  const action = webhookModeAction(event, deps.stripeKeyMode(), deps.testPaymentsAllowed());
  if (action !== "ok") return refuseOtherMode(deps, event, action, received);

  // A connected account's own event: only ever about that host's account, never one of our orders.
  if (event.account) {
    if (event.type === "account.updated") await syncConnectedAccount(deps, event.account);
    return received;
  }
  // One of ours, signed for the endpoint that only gets theirs: the endpoints or their secrets are set up wrongly.
  if (event.fromConnectEndpoint) return refuseMisrouted(deps, event);

  // A refund's status changed: ours (metadata.orderId) or one made in the Stripe dashboard.
  if (event.type === "refund.updated" || event.type === "refund.failed" || event.type === "charge.refund.updated") {
    const refund = event.data.object as Stripe.Refund;
    await recordRefundStatus(deps, refund, {
      eventId: event.id,
      eventCreated: event.created,
      orderId: refund.metadata?.orderId,
    });
    return received;
  }

  // Any refund of a charge, including ones made in the Stripe dashboard.
  if (event.type === "charge.refunded") {
    const result = await recordPaymentRefund(deps, event.id, event.data.object as Stripe.Charge);
    // The released tickets may have queued waitlist emails (private.notify_waitlist, at commit): send them now.
    if (result === "refunded") sendWaitlistEmailsSoon(deps);
    return received;
  }

  // A buyer's bank disputes a payment: the admins are told (./disputes.ts); the order isn't changed.
  if (isDisputeEvent(event.type)) {
    await handleDispute(deps, event);
    return received;
  }

  // A host's Pro subscription (../pro-billing.ts): never about an order.
  if (isSubscriptionEvent(event.type)) {
    await handleSubscriptionEvent(deps, event);
    return received;
  }

  // The native app's payment sheet: its payment intent's own events (handlePaymentIntentEvent).
  if (event.type === "payment_intent.succeeded" || event.type === "payment_intent.canceled") {
    await handlePaymentIntentEvent(deps, event, event.type, event.data.object as Stripe.PaymentIntent);
    return received;
  }

  const isPaymentEvent =
    event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded";
  const isFailureEvent =
    event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed";
  if (!isPaymentEvent && !isFailureEvent) return received;

  const session = event.data.object as Stripe.Checkout.Session;
  // Pro's checkout: its subscription's own events say what came of it.
  if (session.mode === "subscription") return received;
  const orderId = session.client_reference_id;
  const order = orderId ? await findOrder(deps.db, orderId) : undefined;
  if (!order) return received;
  if (isPaymentEvent) await handleCompleteSession(deps, order, session, event.id);
  else if (order.status === "pending") await failPendingOrder(deps, order);
  return received;
};
