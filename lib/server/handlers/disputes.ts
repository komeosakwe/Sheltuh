import type Stripe from "stripe";
import type { Deps } from "../deps";
import { emailOpsNoticeOnce } from "../ops-notice";
import { minorUnits, type OpsNotice } from "../ops-alert-email";
import { orderReference } from "../order-reference";
import { emailWeekdayTime } from "../ticket-email";

/**
 * Card disputes (docs/architecture.md, "Payment checks and alerts"): a buyer
 * asked their bank for the money back. They're answered in Stripe's
 * dashboard, by a date the bank sets, so the admins are emailed when one
 * opens and when it's decided. Nothing else happens: the order stays as it
 * is, its tickets work, and nothing is refunded or taken from the organiser.
 * A payment no order has on record may be one that was never settled
 * (`payment_disputed`, ./orders.ts), which nothing settles by itself even if
 * it's won: the email says to look for it.
 */

export type DisputeEventType = "charge.dispute.created" | "charge.dispute.closed";

export function isDisputeEvent(type: string): type is DisputeEventType {
  return type === "charge.dispute.created" || type === "charge.dispute.closed";
}

/** Stripe's own short codes only (a reason, a status): anything else isn't repeated. */
const code = (value: unknown) => (typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value.replaceAll("_", " ") : undefined);

/** How long an event that was emailed is remembered (as long as the counters are kept): a repeat within it sends nothing more. */
const REMEMBER = "1 day";

/** The dispute's order, by its payment. */
async function disputedOrder(deps: Deps, dispute: Stripe.Dispute): Promise<{ id: string; status: string } | undefined> {
  const paymentIntentId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
  if (!paymentIntentId) return undefined;
  const [order] = await deps.db.query<{ id: string; status: string }>(
    `select id, status::text as status from public.orders where stripe_payment_intent_id = $1`,
    [paymentIntentId],
  );
  return order;
}

function disputeNotice(event: Stripe.Event, dispute: Stripe.Dispute, order: { id: string; status: string } | undefined): OpsNotice {
  const closed = event.type === "charge.dispute.closed";
  const won = closed && (dispute.status === "won" || dispute.status === "warning_closed");
  const dueBy = dispute.evidence_details?.due_by;
  const reason = code(dispute.reason);
  const status = code(dispute.status);
  const facts = [
    `Order: ${order ? orderReference(order.id) : "not one we have on record"}`,
    ...(order ? [`Order status: ${code(order.status)}`] : []),
    `Amount: ${minorUnits(dispute.amount, dispute.currency)}`,
    ...(reason ? [`Reason: ${reason}`] : []),
    ...(status ? [`Dispute status: ${status}`] : []),
    ...(!closed && dueBy ? [`Answer by: ${emailWeekdayTime(new Date(dueBy * 1000))}`] : []),
  ];
  const base = { facts, stripeEventId: event.id, raisedAt: new Date() };
  if (!closed) {
    return {
      ...base,
      title: "A payment was disputed",
      lead: "A buyer asked their bank to reverse a payment. It has to be answered in Stripe by the date below, or it's lost.",
      todo: [
        "Answer it in Stripe (Payments, Disputes): the order, what was bought, and when the ticket was scanned if it was.",
        "Don't refund the payment as well: Stripe has usually taken the money back already.",
        "The order isn't changed: its tickets still work.",
      ],
    };
  }
  return {
    ...base,
    title: won ? "A dispute was closed in our favour" : "A dispute was lost",
    lead: won ? "The payment stands." : "The buyer keeps the disputed amount, and Stripe's dispute fee is ours.",
    todo: won
      ? order
        ? ["Nothing to do."]
        : [
            "No order here has this payment on record, so its buyer may have paid without getting tickets. Look for an open payment exception about it (Admin, payment exceptions), by the payment in Stripe.",
            "If there is one, resend the payment event in Stripe (Developers, Webhooks) to issue the tickets, or refund the payment in Stripe if they're no use now. Then resolve the exception with a note.",
          ]
      : [
          "The order isn't changed: its tickets still work. If the event hasn't happened, tell the organiser.",
          "To recover the organiser's share, see docs/supabase-setup.md, \"Lost dispute\".",
        ],
  };
}

/**
 * `charge.dispute.created` / `.closed`: emailed to the admins once each. A
 * dispute has a deadline, so a failed email is thrown: the webhook answers
 * 500 and Stripe delivers the event again. With no OPS_ALERT_EMAIL it's
 * logged (and a Sentry issue, when that's on).
 */
export async function handleDispute(deps: Deps, event: Stripe.Event): Promise<void> {
  const dispute = event.data.object as Stripe.Dispute;
  const order = await disputedOrder(deps, dispute);
  const notice = disputeNotice(event, dispute, order);
  console.error(`${notice.title}: order ${order ? orderReference(order.id) : "unknown"}.`);
  await emailOpsNoticeOnce(deps, `dispute:${event.id}`.slice(0, 50), REMEMBER, notice, "payment-dispute");
}
