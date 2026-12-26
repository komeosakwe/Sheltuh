import type Stripe from "stripe";
import { calculateBookingFeeCents, calculateOrderSummary } from "@/lib/fees";
import type { RefundPolicy } from "@/lib/refund-policy";
import { requireVerifiedCaller } from "../auth";
import { PG_CHECK_VIOLATION, pgConstraint, pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import { queueNotReservedEmail, sendOpsAlertsSoon, sendOrderEmailsSoon, sendWaitlistEmailsSoon } from "../email-outbox";
import { MAX_SEATS_PER_ORDER } from "@/lib/seating/template";
import { remainingShownAtMost } from "@/lib/api/public-events";
import { MAX_PEOPLE_PER_TYPE } from "@/lib/ticket-limits";
import { CHECKOUT_PAY_MINUTES, SEAT_HOLD } from "@/lib/api/types";
import {
  CHECKOUT_LIMITS,
  checkoutFingerprint,
  hasIdempotencyKey,
  idempotencyKey,
  isPaymentIntentId,
  paymentProviderUnavailable,
  peekCheckoutAttempt,
  requestClientKey,
  runPaidCheckout,
  stripeErrorLabel,
  stripeOutcomeUnknown,
  stripeUnavailable,
} from "../checkout-attempts";
import { accountKey, orderKey, PLATFORM_KEY, stripeEventKey } from "../client-key";
import { countedIfDone, giveBackKeyedLimit, keyedLimitOver, type KeyedLimit, rateLimitSecret, takeClientLimit, takeKeyedLimit } from "../client-limits";
import { refuseUndeliverableEmail } from "../email-domain";
import { HttpError, ok, okPrivate, type RateWindow, readJson, tooManyRequests, windowSeconds } from "../http";
import { changeLogMissing, withOrderEmail } from "../order-email-view";
import { accountControl, type OrderControl, orderControl, orderFacts, type OrderFacts, withTicketTransfers } from "../ticket-transfers";
import {
  PAYMENT_SHEET_OFF,
  parseBuyerName,
  parseCheckoutLineItems,
  parsePaymentUi,
  parseSupportCents,
  refuseSupportOnFreeOrder,
  requirePaymentSheetDetails,
} from "../order-input";
import {
  applyPromoCode,
  clientHoldsItsShare,
  countWrongCode,
  findPromoCode,
  parseCheckoutPromoCode,
  promoCodeBusy,
  promoCodeInvalid,
  promoCodeOf,
  refuseFreeBesidePaid,
  takePromoCodeTry,
} from "../promo-codes";
import { parseCheckoutSeats } from "../seat-map-input";
import { raiseOpsNotice } from "../ops-notice";
import { ORDER_ID_PATTERN, orderReference } from "../order-reference";
import { payoutsSchemaMissing } from "../payout-schema";
import { handleSubscriptionEvent, isSubscriptionEvent } from "../pro-billing";
import { CUSTOMER_ORDER_SELECT, eventPlaceOf, ORDER_SELECT, toCustomerOrder, toOrder } from "../records";
import type { Handler } from "../route";
import { orBeforeTicketHolds, TICKETS_HELD_CODE } from "../ticket-holds";
import { webhookModeAction } from "../stripe-keys";
import { parseTrackingCode } from "../tracking-codes";
import type {
  CancelOrderResult,
  CheckoutClosedReason,
  CustomerOrder,
  CustomerOrderLookup,
  EventRecord,
  OrderLineItem,
  OrderPaymentLine,
  OrderPaymentLookup,
  OrderPaymentSheet,
  OrderRecord,
  OrderStatus,
  SeatErrorDetails,
  TicketSeat,
} from "../types";
import { fail, requireEmail } from "../validation";
import { handleDispute, isDisputeEvent } from "./disputes";
import { EVENT_ENDED, findEventById, refuseEndedEvent } from "./event-queries";
import { recordOrderAccountSoon } from "../order-account";
import { answerFromAttempt, assertFreeTicketsPerOrder, createFreeOrder, optionalCaller, orTwinsAnswer, withTicketCodes } from "./free-orders";
import { findOrganiserById } from "./organiser-guard";
import { syncConnectedAccount } from "./organisers";

/**
 * The platform's cut is the booking fee whoever nominally pays it: a
 * buyer-pays ticket adds it to the buyer's total, an organiser-absorbed one
 * comes out of the organiser's proceeds instead.
 */
export function orderTotals(lineItems: OrderLineItem[]) {
  let subtotalCents = 0;
  let buyerFeeCents = 0;
  let applicationFeeCents = 0;
  for (const line of lineItems) {
    const summary = calculateOrderSummary(line.unitPriceCents, line.quantity, line.feePolicy);
    subtotalCents += summary.subtotalCents;
    buyerFeeCents += summary.buyerFeeCents;
    applicationFeeCents += calculateBookingFeeCents(line.unitPriceCents) * line.quantity;
  }
  return { subtotalCents, buyerFeeCents, totalCents: subtotalCents + buyerFeeCents, applicationFeeCents };
}

async function findOrder(db: Db, orderId: string): Promise<OrderRecord | undefined> {
  const [row] = await db.query(`${ORDER_SELECT} where o.id = $1`, [orderId]);
  return row ? toOrder(row) : undefined;
}

/** The error code of a 409 for a ticket type that isn't on sale yet (sequential release). */
export const TICKET_LOCKED_CODE = "ticket_locked";

/** Kept with the holds' own code (../ticket-holds.ts); re-exported for this handler's callers. */
export { TICKETS_HELD_CODE };

const TICKET_NOT_ON_SALE = "A ticket in your order isn't on sale yet. Reload and choose again.";

/** A 409 for a ticket type that waits for another to sell out. */
function ticketLocked(ticketTypeName: string, blockerName: string): HttpError {
  return new HttpError(409, `"${ticketTypeName}" opens after "${blockerName}" sells out.`, undefined, {
    code: TICKET_LOCKED_CODE,
  });
}

/**
 * A 409 for a line that would fit if other checkouts' holds were released: the
 * tickets left (`freeNow`, people, after those holds) are fewer than asked
 * for. An exact count only when the UNSOLD stock (`unsold`, people, holds
 * included) is small enough for public payloads to show one too
 * (remainingShownAtMost), as for sold out. `code: "tickets_held"`: try again in a few
 * minutes, when those checkouts are paid for or end.
 */
function ticketsHeld(line: OrderLineItem, freeNow: number, unsold: number): HttpError {
  const admits = line.admits ?? 1;
  const groups = Math.floor(Math.max(freeNow, 0) / admits);
  const message =
    groups <= 0
      ? `The rest of the "${line.ticketTypeName}" tickets are in other people's baskets right now. Try again in a few minutes: any they don't buy come back.`
      : unsold <= remainingShownAtMost(admits)
        ? `Only ${groups} of "${line.ticketTypeName}" left right now (others are in people's baskets). Choose fewer, or try again in a few minutes.`
        : `There aren't that many "${line.ticketTypeName}" tickets left right now (others are in people's baskets). Choose fewer, or try again in a few minutes.`;
  return new HttpError(409, message, undefined, { code: TICKETS_HELD_CODE });
}

/**
 * Friendly early rejection. The binding checks are the database's: the
 * checkout's general admission holds (private.hold_order_tickets, in
 * private.create_ga_order and private.hold_seats) and private.fulfil_order at
 * payment time, for stock, and the orders_tiers_open trigger, when the order
 * is made, for a ticket type that waits for the one above it
 * (private.ticket_type_locks; sequential release). Sold out (fewer left than
 * asked for, even if every hold were released) is a plain 409; enough left
 * but not beside other checkouts' live holds is 409 `tickets_held`.
 * `exceptOrderId`: the request's own earlier order (a retry with the same
 * Idempotency-Key), whose hold isn't someone else's. While that order is
 * pending the sequential release isn't asked again: a ticket type can wait
 * again when a hold on the one above ends, and an order already made keeps
 * going. (Should the retry need a new order after all, the trigger decides.)
 */
async function assertAvailable(db: Db, eventId: string, lineItems: OrderLineItem[], exceptOrderId: string | null = null) {
  const locks = await db.query<{ ticket_type_id: string; blocker_name: string }>(
    `select ticket_type_id, blocker_name from private.ticket_type_locks($1)
      where not exists (select 1 from public.orders o where o.id = $2 and o.status = 'pending')`,
    [eventId, exceptOrderId],
  );
  if (locks.length > 0) {
    const waiting = new Map(locks.map((l) => [l.ticket_type_id, l.blocker_name]));
    for (const line of lineItems) {
      const blocker = waiting.get(line.ticketTypeId);
      if (blocker !== undefined) throw ticketLocked(line.ticketTypeName, blocker);
    }
  }
  // Only the order's ticket types (ticket_types_pkey); the held count is one ticket_holds_tier_idx range each.
  const tierIds = lineItems.map((line) => line.ticketTypeId);
  type Stock = { id: string; remaining: number; held: number };
  const rows = await orBeforeTicketHolds(
    db,
    () =>
      db.query<Stock>(
        `select t.id, t.quantity_available - t.quantity_sold as remaining,
                private.ticket_type_held(t.event_id, t.id, $3) as held
           from public.ticket_types t
          where t.event_id = $1 and t.id = any($2::text[])`,
        [eventId, tierIds, exceptOrderId],
      ),
    () =>
      db.query<Stock>(
        `select t.id, t.quantity_available - t.quantity_sold as remaining, 0 as held
           from public.ticket_types t
          where t.event_id = $1 and t.id = any($2::text[])`,
        [eventId, tierIds],
      ),
  );
  const stock = new Map(rows.map((r) => [r.id, r]));
  for (const line of lineItems) {
    // Stock is in people; a group ticket's line takes quantity x admits of it (and says what's left in groups).
    const admits = line.admits ?? 1;
    const remaining = stock.get(line.ticketTypeId)?.remaining ?? 0;
    if (line.quantity * admits > remaining) {
      // An exact count only when public payloads show one too (remainingShownAtMost, in people): a large
      // stock, and through it sales, is never given away by asking for more than there is.
      const groups = Math.floor(remaining / admits);
      throw new HttpError(
        409,
        groups <= 0
          ? `"${line.ticketTypeName}" is sold out.`
          : remaining <= remainingShownAtMost(admits)
            ? `Only ${groups} of "${line.ticketTypeName}" left.`
            : `There aren't that many "${line.ticketTypeName}" tickets left. Choose fewer.`,
      );
    }
    const freeNow = remaining - (stock.get(line.ticketTypeId)?.held ?? 0);
    if (line.quantity * admits > freeNow) throw ticketsHeld(line, freeNow, remaining);
  }
}

/**
 * The 409 for a checkout private.hold_order_tickets refused for `ticketTypeId`
 * (sold out, or held by other checkouts) after the early check passed: the
 * stock moved in between. The early check's own wording, read again now;
 * if it passes again (the stock moved back), the plain "in baskets" 409.
 */
async function ticketsRefused(db: Db, eventId: string, lineItems: OrderLineItem[], ticketTypeId: string | null): Promise<HttpError> {
  try {
    await assertAvailable(db, eventId, lineItems);
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  const line = lineItems.find((l) => l.ticketTypeId === ticketTypeId) ?? lineItems[0];
  return ticketsHeld(line, 0, 0);
}

/**
 * private.fulfil_order_detailed: the order's status afterwards, and whether
 * fulfilling it queued an ops alert (an early partial refund applied).
 */
async function fulfilOrder(
  db: Db,
  order: OrderRecord,
  payment: { buyerEmail?: string | null; paymentIntentId?: string | null } = {},
): Promise<{ status: OrderStatus | null; alertQueued: boolean }> {
  return withTicketCodes(order.lineItems, async (tickets) => {
    const [row] = await db.query<{ status: OrderStatus | null; alert_queued: boolean }>(
      `select f.order_status::text as status, f.alert_queued
         from private.fulfil_order_detailed($1, $2, $3, $4::text::jsonb) f`,
      [order.orderId, payment.buyerEmail ?? null, payment.paymentIntentId ?? null, JSON.stringify(tickets)],
    );
    return { status: row.status, alertQueued: row.alert_queued === true };
  });
}

/** Postgres `integer`: an amount beyond it can't be a real charge's. */
const MAX_INT4 = 2_147_483_647;

/** A Stripe id we store (refund, payment intent, charge, account, event): a non-empty string of at most 255 characters. */
function stripeId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 255 ? value : undefined;
}

/** An id or an expanded object's id. */
function expandableId(value: unknown): string | undefined {
  if (typeof value === "string") return stripeId(value);
  if (value && typeof value === "object" && "id" in value) return stripeId((value as { id: unknown }).id);
  return undefined;
}

/**
 * Stripe's answer to refunding a charge that's already refunded in full
 * (someone refunded it in the dashboard first, or an earlier attempt of ours
 * did). Nothing more can be refunded, so it's done: not an error to retry.
 */
function isChargeAlreadyRefunded(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "charge_already_refunded";
}

type RefundStatusResult = "opened" | "reopened" | "updated" | "unchanged" | "stale" | "resolved" | "not_found";

/** Where a refund's status came from: a webhook event (its id and creation time), or our own refund call (neither). */
interface RefundStatusSource {
  eventId?: string;
  /** Stripe's event `created` (Unix seconds): events older than the last applied are ignored. */
  eventCreated?: number;
  /** Our automatic refunds carry the order id in their metadata. */
  orderId?: string;
  /**
   * Our own refund call: the payment intent we asked Stripe to refund, used
   * only if the refund object doesn't name one (Stripe's always does).
   */
  paymentIntentId?: string;
  /** Bounds the status check's Stripe call, for a caller with a time limit of its own. */
  request?: Stripe.RequestOptions;
}

/** A refund status that needs a person: the refund didn't (or hasn't yet) gone through. */
const REFUND_NEEDS_PERSON = new Set(["failed", "canceled", "requires_action"]);

function refundStatusOf(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^a-z_]/g, "").slice(0, 40) || "unknown" : "unknown";
}

function refundAmountOf(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_INT4 ? value : null;
}

/**
 * Before a refund is reported as not completed, its current status from
 * Stripe: events arrive out of order (a `succeeded` can come before the
 * older `requires_action` it replaced), and our own refund call's answer can
 * be a stored replay (Stripe's idempotency) of an older state. When Stripe
 * says the refund is fine now, that's what's recorded. When Stripe can't be
 * asked (or says something unusable), the reported status stands: the
 * database still drops an event older than the newest one it has for the
 * refund (private.refund_status_marks), and otherwise a person checks.
 * Logged by Stripe's error type and code only.
 */
async function confirmRefundStatus(deps: Deps, refundId: string, reported: string, label: string, request?: Stripe.RequestOptions) {
  try {
    const { refunds } = deps.stripe();
    const current = await (request ? refunds.retrieve(refundId, {}, request) : refunds.retrieve(refundId));
    if (current && current.id === refundId && typeof current.status === "string") {
      return { status: refundStatusOf(current.status), amount: refundAmountOf(current.amount) };
    }
    console.warn(`${label}: Stripe's answer for the refund had no usable status; acting on the reported ${reported}.`);
  } catch (err) {
    console.warn(`${label}: couldn't confirm the refund's status with Stripe (${stripeErrorLabel(err)}); acting on the reported ${reported}.`);
  }
  return undefined;
}

/**
 * A refund's status (refund.updated, refund.failed, charge.refund.updated, or
 * what our own refund call returned): private.record_refund_status records
 * our automatic refund on its oversold order (refunded once it succeeded),
 * then opens a payment exception for a refund that failed, was canceled or
 * requires action (above all a refund that failed after its order was
 * already voided: the buyer has neither tickets nor their money), and
 * resolves it if the same refund later succeeds. Nothing is ever restored or
 * refunded again automatically. An opened exception queues an ops alert.
 * A refund of a payment that isn't ours writes nothing. Logged by Stripe's
 * event id and the order's short reference: never the order id, the buyer or
 * the payment intent. Never throws for a payment that isn't ours.
 */
async function recordRefundStatus(deps: Deps, refund: Stripe.Refund, source: RefundStatusSource) {
  const label = source.eventId ? `Stripe ${source.eventId}` : "Our refund call";
  const refundId = stripeId(refund.id);
  if (!refundId) {
    console.warn(`${label}: a refund without a usable id; ignored.`);
    return;
  }
  const paymentIntentId = expandableId(refund.payment_intent) ?? (source.eventId ? undefined : source.paymentIntentId);
  let status = refundStatusOf(refund.status);
  let amount = refundAmountOf(refund.amount);
  if (REFUND_NEEDS_PERSON.has(status)) {
    const confirmed = await confirmRefundStatus(deps, refundId, status, label, source.request);
    if (confirmed) {
      status = confirmed.status;
      amount = confirmed.amount ?? amount;
    }
  }
  const metadataOrderId = source.orderId && ORDER_ID_PATTERN.test(source.orderId) ? source.orderId : null;
  const created =
    source.eventCreated !== undefined && Number.isSafeInteger(source.eventCreated) && source.eventCreated > 0
      ? new Date(source.eventCreated * 1000).toISOString()
      : null;
  const [row] = await deps.db.query<{
    result: RefundStatusResult;
    order_id: string | null;
    order_status: OrderStatus | null;
    alert_queued: boolean;
  }>(
    `select result, order_id, order_status, alert_queued
       from private.record_refund_status($1, $2, $3, $4, $5, $6, $7::text::timestamptz)`,
    [refundId, paymentIntentId ?? null, metadataOrderId, status, amount, source.eventId ?? null, created],
  );
  if (row.result === "stale") {
    console.info(`${label}: an older refund status (${status}) than one already recorded for the refund; ignored.`);
    return;
  }
  const needsPerson = REFUND_NEEDS_PERSON.has(status);
  const exception =
    row.result === "opened" || row.result === "reopened" ? ` Payment exception ${row.result}.` : "";
  if (row.alert_queued) sendOpsAlertsSoon(deps);

  if (metadataOrderId) {
    // Our own automatic refund.
    if (needsPerson) {
      console.error(`${label}: refund for order ${orderReference(metadataOrderId)} ${status} — refund it manually.${exception}`);
    }
    return;
  }
  const reference = row.order_id ? orderReference(row.order_id) : undefined;
  const subject = reference
    ? `a refund of order ${reference}`
    : row.result === "not_found"
      ? "a refund of a payment with no order on record"
      : "a refund of a payment not yet matched to an order";
  if (needsPerson) {
    const voided = row.order_status === "refunded" ? " The order was already voided: the buyer has neither tickets nor their money." : "";
    console.error(
      `${label}: ${subject} (made outside Sheltüh) has status ${status}. Check it in the Stripe dashboard.${voided}${exception}`,
    );
  } else {
    console.info(`${label}: ${subject} (made outside Sheltüh) has status ${status}; charge.refunded records it.`);
  }
}

/**
 * Why a payment needs refunding by hand (raiseManualRefund), stored as the
 * exception's `details.reason`:
 * - `no_payment_intent`: an automatic refund we couldn't even ask for (no
 *   payment intent on record);
 * - `unrecorded_payment_intent`: the app's payment intent succeeded, naming
 *   one of our orders in its metadata, but isn't the one recorded on that
 *   order (handlePaymentIntentEvent): nothing is fulfilled or refunded
 *   automatically for it;
 * - `refund_refused`: Stripe refused our automatic refund (refundRefused);
 * - `refund_unconfirmed`: our automatic refund still hasn't gone through a day
 *   after the order (retryStuckRefunds, ./payment-recovery.ts);
 * - `refund_not_repeated`: an automatic refund we didn't ask for, because a
 *   person had already resolved another exception about this payment
 *   (settledByPerson).
 * And a payment found with no event (findUnreportedPayment) that isn't
 * settled until a person has looked:
 * - `event_ended`: its event is over, so tickets would be no use;
 * - `payment_disputed`: the buyer's bank is already asking for it back;
 * - `payment_unchecked`: whether it was refunded couldn't be read, or it
 *   still couldn't be checked or settled a day after the order.
 */
type ManualRefundReason =
  | "no_payment_intent"
  | "unrecorded_payment_intent"
  | "refund_refused"
  | "refund_unconfirmed"
  | "refund_not_repeated"
  | UnsettledReason;

export type UnsettledReason = "event_ended" | "payment_disputed" | "payment_unchecked";

/**
 * A payment that must be refunded by hand: a `manual_refund_required` payment
 * exception (one open per order; `paymentIntentId`, when known, is stored on
 * it for the person refunding) and an ops alert. One already open takes the
 * new reason, and is alerted about again when that's a different one (what to
 * do has changed), within the same daily cap. Logged by short reference.
 */
async function raiseManualRefund(
  deps: Deps,
  orderId: string,
  eventId: string | undefined,
  message: string,
  options: { reason?: ManualRefundReason; paymentIntentId?: string } = {},
) {
  console.error(message);
  // `before` locks the open one, so of two raised at once only the one that changes the reason is alerted about.
  const [row] = await deps.db.query<{ alert_queued: boolean; alerted_again: string | null }>(
    `with before as materialized (
       select e.details ->> 'reason' as reason from private.payment_exceptions e
        where e.kind = 'manual_refund_required' and e.order_id = $1 and e.status = 'open' for update
     ), raised as materialized (
       select r.exception_id, r.outcome, r.alert_queued, b.reason as reason_before
         from (select max(reason) as reason from before) b
        cross join lateral private.raise_payment_exception('manual_refund_required', $1, $3, null, $2, null,
          jsonb_strip_nulls(jsonb_build_object('reason', $4::text,
            'orderStatus', (select o.status::text from public.orders o where o.id = $1),
            'totalCents', (select o.total_cents from public.orders o where o.id = $1),
            'supportCents', (select o.support_cents from public.orders o where o.id = $1)))) r
     ), again as (
       insert into private.email_outbox (kind, payment_exception_id)
       select 'ops_alert', r.exception_id from raised r
        where case when r.outcome = 'updated' and r.reason_before <> $4::text
                   then private.take_platform_rate_limit('ops_alerts', 20, interval '24 hours') end
       on conflict do nothing
       returning payment_exception_id
     )
     select r.alert_queued, (select a.payment_exception_id from again a) as alerted_again from raised r`,
    [orderId, eventId ?? null, options.paymentIntentId ?? null, options.reason ?? "no_payment_intent"],
  );
  if (row.alerted_again) {
    await deps.db.query(`update private.payment_exceptions set alerted_at = now() where id = $1`, [row.alerted_again]);
  }
  if (row.alert_queued || row.alerted_again) sendOpsAlertsSoon(deps);
}

/**
 * An automatic refund that a person now has to make: flagged and alerted
 * once per order. While Stripe keeps redelivering the event each try fails
 * the same way, so a flag already raised for the order, resolved or not,
 * isn't raised again.
 */
export async function flagRefundForPerson(
  deps: Deps,
  orderId: string,
  eventId: string | undefined,
  paymentIntentId: string,
  reason: "refund_refused" | "refund_unconfirmed" | "refund_not_repeated",
) {
  const [flagged] = await deps.db.query(
    `select 1 from private.payment_exceptions e
      where e.order_id = $1 and e.kind = 'manual_refund_required'
        and e.details ->> 'reason' in ('refund_refused', 'refund_unconfirmed', 'refund_not_repeated')
      limit 1`,
    [orderId],
  );
  if (flagged) return;
  const why = {
    refund_refused: "was refused by Stripe",
    refund_unconfirmed: "hasn't gone through after a day",
    refund_not_repeated: "wasn't asked for, because a person had already dealt with this payment",
  }[reason];
  await raiseManualRefund(
    deps,
    orderId,
    eventId,
    `The automatic refund of order ${orderReference(orderId)} ${why}: refund it manually. See GET /api/admin/payment-exceptions.`,
    { reason, paymentIntentId },
  );
}

/**
 * Whether an admin has already resolved a `manual_refund_required` exception
 * for this payment (one that closed by itself, closeUncheckedPayments, doesn't count): they've decided what happens to the money, and may have
 * returned it, so no automatic refund is asked for again, however often its
 * event is delivered. (One about another payment of the same order, by its
 * payment intent, doesn't count.) The order is flagged once if this is news
 * to whoever resolved it (flagRefundForPerson).
 */
async function settledByPerson(deps: Deps, orderId: string, paymentIntentId: string, eventId: string | undefined): Promise<boolean> {
  const [resolved] = await deps.db.query(
    `select 1 from private.payment_exceptions e
      where e.order_id = $1 and e.kind = 'manual_refund_required' and e.resolution = 'admin'
        and (e.payment_intent_id is null or e.payment_intent_id = $2)
      limit 1`,
    [orderId, paymentIntentId],
  );
  if (!resolved) return false;
  console.warn(`Order ${orderReference(orderId)}: a person has already dealt with its refund; Stripe isn't asked again.`);
  await flagRefundForPerson(deps, orderId, eventId, paymentIntentId, "refund_not_repeated");
  return true;
}

/**
 * A payment Stripe has for a pending order that isn't settled until a person
 * has looked (UnsettledReason): flagged and alerted once per order and
 * reason. Not once the order has settled (its own paths flag what's wrong
 * then), and `payment_unchecked` says nothing new about an order already
 * flagged for a more telling reason, nor takes over an open exception about
 * another payment (`unrecorded_payment_intent`). An exception and its outbox job, so
 * nothing is lost if the run that found it is cut off.
 */
export async function flagUnsettledPayment(deps: Deps, orderId: string, paymentIntentId: string | undefined, reason: UnsettledReason) {
  const [toFlag] = await deps.db.query(
    `select 1 from public.orders o
      where o.id = $1 and o.status = 'pending'
        and not exists (select 1 from private.payment_exceptions e
                         where e.order_id = o.id and e.kind = 'manual_refund_required'
                           and (e.details ->> 'reason' = $2
                                or ($2 = 'payment_unchecked'
                                    and (e.details ->> 'reason' in ('event_ended', 'payment_disputed')
                                         or (e.details ->> 'reason' = 'unrecorded_payment_intent' and e.status = 'open')))))`,
    [orderId, reason],
  );
  if (!toFlag) return;
  await raiseManualRefund(
    deps,
    orderId,
    undefined,
    `Order ${orderReference(orderId)} was paid but its event never arrived, and it needs a person (${reason}): ` +
      "nothing issued or refunded. See GET /api/admin/payment-exceptions.",
    { reason, paymentIntentId },
  );
}

/**
 * Closes the `payment_unchecked` exception of an order that has settled since
 * (every such order, without `orderId`): what it advises, sending the event
 * again or refunding, is no longer wanted. Only once its tickets are issued or
 * its refund is made (a failed order stays `failed`, with the refund on it):
 * until then it's what tells a person. And only when it's about the order's
 * own payment.
 */
export async function closeUncheckedPayments(deps: Deps, orderId?: string): Promise<void> {
  await deps.db.query(
    `update private.payment_exceptions e
        set status = 'resolved', resolution = 'auto', resolved_at = now(), resolution_note = 'The order was settled.'
       from public.orders o
      where e.kind = 'manual_refund_required' and e.status = 'open' and e.details ->> 'reason' = 'payment_unchecked'
        and o.id = e.order_id and ($1::text is null or o.id = $1)
        and (e.payment_intent_id is null or e.payment_intent_id = o.stripe_payment_intent_id)
        and (o.status in ('paid', 'refunded')
             or (o.status = 'failed' and (o.stripe_refund_id is not null or o.amount_refunded_cents >= o.total_cents)))`,
    [orderId ?? null],
  );
}

/**
 * Whether Stripe refused the refund itself (a 4xx: not refundable, disputed,
 * a key without the permission), so asking again won't help until someone
 * acts. Not when Stripe couldn't be reached, was rate limiting or failed
 * itself (stripeOutcomeUnknown, 5xx): the next try settles those.
 */
function refundRefused(err: unknown): boolean {
  if (stripeOutcomeUnknown(err) || typeof err !== "object" || err === null) return false;
  const { type, statusCode } = err as { type?: unknown; statusCode?: unknown };
  return typeof type === "string" && type.startsWith("Stripe") && typeof statusCode === "number" && statusCode >= 400 && statusCode < 500;
}

/** Why a payment's money isn't its order's, or null when it is (moneyMismatch). */
type MoneyMismatch = "amount_mismatch" | "currency_mismatch";

/**
 * What a payment charged, as Stripe reported it: a paid Checkout Session's
 * `amount_total` and `currency`, or a succeeded payment intent's
 * `amount_received` and `currency`. Unchecked: anything may be missing or odd.
 */
interface ChargedMoney {
  amount: unknown;
  currency: unknown;
}

/**
 * Defence in depth before fulfilling a paid order: the payment must have
 * charged exactly the order's stored total (support included), in AUD. The
 * session or payment intent is built from the stored order
 * (checkout-attempts.ts: per-ticket prices and fees, the support line,
 * Adaptive Pricing off; a payment intent's amount is the stored total), so a
 * difference means the payment or the order isn't what we made, and no
 * tickets go out.
 */
function moneyMismatch(charged: ChargedMoney, order: OrderRecord): MoneyMismatch | null {
  if (charged.currency !== "aud") return "currency_mismatch";
  if (charged.amount !== order.totalCents) return "amount_mismatch";
  return null;
}

/**
 * A payment whose amount or currency isn't the order's: nothing is
 * issued. private.fail_mismatched_order, in one transaction, marks the order
 * `failed` with the payment intent on it (so the refund's own webhooks find
 * it), releases a seated order's holds, and opens an `amount_mismatch`
 * payment exception (one open per order) with the amounts from the payment
 * and the stored order, queuing an ops alert. Returns the order's status
 * afterwards: `failed` (now, or by a concurrent delivery) means the caller
 * refunds the payment (refundPaymentForFailedOrder). Logged by short
 * reference only.
 */
async function failMismatchedOrder(
  deps: Deps,
  order: OrderRecord,
  money: ChargedMoney,
  paymentIntentId: string | undefined,
  eventId: string | undefined,
  reason: MoneyMismatch,
): Promise<OrderStatus | null> {
  const charged = money.amount;
  const amountCharged = typeof charged === "number" && Number.isSafeInteger(charged) && charged >= 0 && charged <= MAX_INT4 ? charged : null;
  const currency = typeof money.currency === "string" && /^[a-z]{3}$/.test(money.currency) ? money.currency : null;
  console.error(
    `Order ${orderReference(order.orderId)} was paid with ${reason === "currency_mismatch" ? "a different currency" : "a different amount"} ` +
      "from its total: no tickets issued; failing the order and refunding the payment. See GET /api/admin/payment-exceptions.",
  );
  const [row] = await deps.db.query<{ order_status: OrderStatus | null; alert_queued: boolean }>(
    `select f.order_status::text as order_status, f.alert_queued
       from private.fail_mismatched_order($1, $2, $3,
              jsonb_strip_nulls(jsonb_build_object('reason', $4::text, 'amountChargedCents', $5::integer, 'currency', $6::text))) f`,
    [order.orderId, paymentIntentId ?? null, eventId ?? null, reason, amountCharged, currency],
  );
  if (row?.alert_queued) sendOpsAlertsSoon(deps);
  return row?.order_status ?? null;
}

/**
 * The flags an automatic refund sends for a destination charge: the organiser's transfer is reversed and the
 * application fee refunded, so the refund costs the platform nothing. An order paid by separate charge and
 * transfer ('transfer', DELAYED_PAYOUTS) has no transfer yet at this point (it is only sent after the
 * event) and no application fee on the charge, and Stripe refuses these flags on a charge that has neither:
 * the platform's own balance pays the refund, and the transfer job never sends it (the order isn't paid).
 * Read from the order, never from the environment, so every retry of a refund sends Stripe the same
 * parameters. An unknown order is a destination order, as today.
 */
async function refundReversalFlags(db: Db, orderId: string): Promise<{ reverse_transfer?: true; refund_application_fee?: true }> {
  let payoutMethod: string | undefined;
  try {
    const [row] = await db.query<{ payout_method: string }>(`select payout_method from public.orders where id = $1`, [orderId]);
    payoutMethod = row?.payout_method;
  } catch (err) {
    // Before 20261119000000_delayed_payouts.sql is applied every order is a destination order, as it always was.
    if (!(await payoutsSchemaMissing(db, err))) throw err;
  }
  return payoutMethod === "transfer" ? {} : { reverse_transfer: true, refund_application_fee: true };
}

/**
 * Refunds a paid order that couldn't be fulfilled (sold out, or the event
 * was unpublished, before payment confirmed) — including Sheltüh's fee and
 * the organiser's transfer. Stripe's idempotency key makes a retry (e.g.
 * Stripe redelivering the webhook after an earlier attempt failed) refund at
 * most once. A charge already refunded in full (e.g. in the dashboard) is
 * done: the order is marked refunded. Throws on any other failure so the
 * webhook returns 500 and Stripe tries again later; one Stripe refuses is
 * flagged for a person first (flagRefundForPerson), and one a person has
 * dealt with is never asked for again (settledByPerson). `request` bounds
 * the Stripe calls for a caller with a time limit of its own.
 */
export async function refundOversoldOrder(
  deps: Deps,
  orderId: string,
  paymentIntentId: string | undefined,
  eventId?: string,
  request: Stripe.RequestOptions = {},
) {
  await queueNotReservedEmail(deps, orderId);
  if (!paymentIntentId) {
    await raiseManualRefund(
      deps,
      orderId,
      eventId,
      `Order ${orderReference(orderId)} couldn't be fulfilled and has no payment intent on record — refund it manually.`,
    );
    return;
  }
  if (await settledByPerson(deps, orderId, paymentIntentId, eventId)) return;
  let refund: Stripe.Refund;
  try {
    refund = await deps.stripe().refunds.create(
      {
        payment_intent: paymentIntentId,
        ...(await refundReversalFlags(deps.db, orderId)),
        metadata: { orderId, reason: "could_not_fulfil_after_payment" },
      },
      { ...request, idempotencyKey: `oversold-refund-${orderId}` },
    );
  } catch (err) {
    if (refundRefused(err) && !isChargeAlreadyRefunded(err)) {
      await flagRefundForPerson(deps, orderId, eventId, paymentIntentId, "refund_refused");
    }
    if (!isChargeAlreadyRefunded(err)) throw err;
    await deps.db.query(`update public.orders set status = 'refunded' where id = $1 and status = 'oversold_refund_required'`, [
      orderId,
    ]);
    console.info(`Order ${orderReference(orderId)} couldn't be fulfilled; its payment was already refunded in full in Stripe: marked refunded.`);
    return;
  }
  // Our own call's answer, not an event: no Stripe event id or time (the webhook's event is the checkout's, not this refund's).
  await recordRefundStatus(deps, refund, { orderId, paymentIntentId, request: cappedOnly(request) });
}

/**
 * A payment for an order that had already failed: its checkout errored or was
 * cancelled, or its session expired, before Stripe reported the payment
 * (e.g. a delayed payment method, or a session Stripe created although the
 * call to create it failed), or the payment's amount or currency wasn't the
 * order's (failMismatchedOrder failed it). There's nothing to fulfil it with
 * (a seated order's seats were released), so it's refunded in full, Sheltüh's
 * fee and the organiser's transfer included, as for an oversold order.
 * Stripe's idempotency key (per order) and the refund id recorded on the
 * order make a redelivery refund at most once; a charge already refunded in
 * full is done. The refund's metadata reason is `amount_mismatch` when the
 * order has an `amount_mismatch` exception (any status), else
 * `paid_after_order_failed`: decided from the database, so every retry sends
 * Stripe the same parameters. The payment intent is recorded on the order
 * before Stripe is asked, so the refund's charge.refunded finds the order
 * (and changes nothing: it isn't paid) instead of being held as a refund
 * "before its payment was recorded". The order stays `failed`. Logged by the
 * order's short reference only. A refund Stripe refuses is flagged for a
 * person (flagRefundForPerson); one a person has dealt with isn't asked for
 * again (settledByPerson); one already made in full is recorded on the order
 * (amount_refunded_cents), so the hourly retry leaves it alone. Throws on any
 * other Stripe error so the webhook returns 500 and Stripe redelivers.
 * `request`: as refundOversoldOrder.
 */
export async function refundPaymentForFailedOrder(
  deps: Deps,
  orderId: string,
  paymentIntentId: string | undefined,
  eventId?: string,
  request: Stripe.RequestOptions = {},
) {
  const reference = orderReference(orderId);
  if (!paymentIntentId) {
    await raiseManualRefund(
      deps,
      orderId,
      eventId,
      `Order ${reference} was paid after it failed, with no payment intent on record — refund it manually.`,
    );
    return;
  }
  const [row] = await deps.db.query<{ stripe_refund_id: string | null; mismatched: boolean }>(
    `select o.stripe_refund_id,
            exists (select 1 from private.payment_exceptions e
                     where e.order_id = o.id and e.kind = 'amount_mismatch') as mismatched
       from public.orders o
      where o.id = $1 and o.status = 'failed'`,
    [orderId],
  );
  if (!row || row.stripe_refund_id) return;
  // Recorded before Stripe is asked (if the order has none yet), so every webhook about this refund finds the order.
  await deps.db.query(
    `update public.orders set stripe_payment_intent_id = $2
      where id = $1 and status = 'failed' and stripe_payment_intent_id is null`,
    [orderId, paymentIntentId],
  );
  if (await settledByPerson(deps, orderId, paymentIntentId, eventId)) return;
  const reason = row.mismatched ? "amount_mismatch" : "paid_after_order_failed";
  console.warn(
    row.mismatched
      ? `Order ${reference} was paid with a different amount or currency from its total: refunding the payment.`
      : `Order ${reference} was paid after it failed: refunding the payment.`,
  );
  let refund: Stripe.Refund;
  try {
    refund = await deps.stripe().refunds.create(
      {
        payment_intent: paymentIntentId,
        ...(await refundReversalFlags(deps.db, orderId)),
        metadata: { orderId, reason },
      },
      { ...request, idempotencyKey: `failed-order-refund-${orderId}` },
    );
  } catch (err) {
    if (refundRefused(err) && !isChargeAlreadyRefunded(err)) {
      await flagRefundForPerson(deps, orderId, eventId, paymentIntentId, "refund_refused");
    }
    if (!isChargeAlreadyRefunded(err)) throw err;
    // Refunded in full already (e.g. in the dashboard): nothing more to ask for, now or by the hourly retry.
    await deps.db.query(
      `update public.orders set amount_refunded_cents = greatest(amount_refunded_cents, total_cents) where id = $1 and status = 'failed'`,
      [orderId],
    );
    console.info(`Order ${reference}'s payment was already refunded in full in Stripe.`);
    return;
  }
  // Recorded so a redelivery doesn't ask again.
  await deps.db.query(`update public.orders set stripe_refund_id = $2 where id = $1 and status = 'failed'`, [orderId, refund.id]);
  // Our own call's answer, not an event: no Stripe event id or time.
  await recordRefundStatus(deps, refund, { orderId, paymentIntentId, request: cappedOnly(request) });
}

/** `request` when it says anything: the webhook's own calls keep Stripe's defaults. */
const cappedOnly = (request: Stripe.RequestOptions) => (Object.keys(request).length > 0 ? request : undefined);

/** Stripe answered that the object doesn't exist (HTTP 404, code resource_missing): the only failure that proves a payment isn't ours. */
export function isStripeNotFound(err: unknown): boolean {
  const { statusCode, code } = (typeof err === "object" && err !== null ? err : {}) as { statusCode?: unknown; code?: unknown };
  return statusCode === 404 || code === "resource_missing";
}

type PaymentRefundResult = "refunded" | "partial" | "unchanged" | "deferred" | "not_found";

/**
 * The connected account an early refund (one that arrives before its payment is recorded) of a separate charge
 * and transfer belongs to: the organiser of the 'transfer' order that the charge's metadata names (the
 * payment intent's, which the charge inherits; the payment intent is asked for when the charge lacks it).
 * Undefined when the payment is already recorded (the destination is then not needed), the charge isn't one
 * of those, or Stripe says it has no such payment intent (logged by error type and code; the refund is then
 * dropped as not ours). Any other Stripe failure is thrown, so the webhook is answered 500 and retried.
 */
async function organiserAccountOfCharge(
  deps: Deps,
  charge: Stripe.Charge,
  paymentIntentId: string,
  request?: Stripe.RequestOptions,
): Promise<string | undefined> {
  const [recorded] = await deps.db.query(`select 1 from public.orders where stripe_payment_intent_id = $1 limit 1`, [paymentIntentId]);
  if (recorded) return undefined;
  let orderId = charge.metadata?.orderId;
  if (!orderId || !ORDER_ID_PATTERN.test(orderId)) {
    try {
      const { paymentIntents } = deps.stripe();
      const paymentIntent = await (request ? paymentIntents.retrieve(paymentIntentId, {}, request) : paymentIntents.retrieve(paymentIntentId));
      orderId = paymentIntent.metadata?.orderId;
    } catch (err) {
      // Only Stripe saying there is no such payment means it isn't ours. Anything else (a timeout, a 5xx, rate
      // limiting, our key failing) is unknown: rethrown, so the webhook answers 500 and Stripe sends it again,
      // instead of dropping the refund of one of our payments for good.
      if (!isStripeNotFound(err)) throw err;
      console.warn(`A refund's payment intent is unknown to Stripe (${stripeErrorLabel(err)}); treated as not ours.`);
      return undefined;
    }
  }
  if (!orderId || !ORDER_ID_PATTERN.test(orderId)) return undefined;
  try {
    const [row] = await deps.db.query<{ stripe_account_id: string | null }>(
      `select g.stripe_account_id from public.orders o join public.organisers g on g.id = o.organiser_id
        where o.id = $1 and o.payout_method = 'transfer'`,
      [orderId],
    );
    return row?.stripe_account_id ?? undefined;
  } catch (err) {
    // Before 20261119000000_delayed_payouts.sql there are no transfer orders, so no charge of that kind.
    if (!(await payoutsSchemaMissing(deps.db, err))) throw err;
    return undefined;
  }
}

/**
 * charge.refunded: a refund of one of our payments, whoever made it (usually
 * the Stripe dashboard). charge.amount_refunded is cumulative and
 * charge.refunded is true once it covers the whole charge. Only a full refund
 * (Stripe's `refunded`, or at least the order's total refunded) voids a paid
 * order (`refunded`, tickets void, inventory released); any other refund is
 * partial, whatever its amount (nothing is inferred from it: tickets only,
 * Support Sheltüh only or anything else), and is recorded with a payment
 * exception for a person, the tickets left valid
 * (private.record_payment_refund, 20261111000300_refund_no_inference.sql).
 * One that arrives before its order's payment is recorded, for a payment to
 * one of our organisers' accounts, is held for fulfilment (`deferred`) and
 * judged by the same rule then: in full, nothing is issued; in part, the
 * tickets are issued and flagged. Never throws for a payment that isn't ours
 * (Stripe would retry it for days), but does for a failure to find that out
 * (Stripe unreachable: organiserAccountOfCharge), so the webhook answers 500
 * and the refund is delivered again. Returns the result (undefined when the
 * charge was unusable). `eventId` is undefined for a charge read from Stripe
 * rather than delivered (findUnreportedPayment), whose `request` bounds any
 * further call.
 */
async function recordPaymentRefund(
  deps: Deps,
  eventId: string | undefined,
  charge: Stripe.Charge,
  request?: Stripe.RequestOptions,
): Promise<PaymentRefundResult | undefined> {
  const source = eventId ? `Stripe ${eventId}` : "A payment read from Stripe";
  const paymentIntentId = expandableId(charge.payment_intent);
  const amount = charge.amount_refunded;
  if (
    !paymentIntentId ||
    typeof charge.refunded !== "boolean" ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    amount > MAX_INT4
  ) {
    console.warn(`${source}: charge.refunded without a usable payment intent or amount; ignored.`);
    return undefined;
  }
  // Only a charge paying out to one of our organisers can be held as an early refund. A destination charge
  // (payment_intent_data.transfer_data.destination, lib/server/checkout-attempts.ts) names the organiser's
  // account itself. A charge made for separate charges and transfers (DELAYED_PAYOUTS) has no transfer_data:
  // its organiser is the one of the order its metadata names (organiserAccountOfCharge).
  const destination =
    expandableId(charge.transfer_data?.destination) ?? (await organiserAccountOfCharge(deps, charge, paymentIntentId, request));
  const [row] = await deps.db.query<{ result: PaymentRefundResult; order_id: string | null }>(
    `select result, order_id from private.record_payment_refund($1, $2, $3, $4, $5, $6)`,
    [paymentIntentId, amount, charge.refunded, stripeId(charge.id) ?? null, destination ?? null, stripeId(eventId) ?? null],
  );
  // A transfer order's organiser share, not sent yet, is cancelled (refunded in full, and Stripe never asked to
  // create it) or held (in part, or in full when Stripe may have made it: outcome unknown); one already sent, or
  // possibly sent, can only be settled by a person: a payment exception and an ops alert. Run for every
  // delivery of the event (idempotent), whatever record_payment_refund made of it.
  let flag: { result: string; alert_queued: boolean } | undefined;
  try {
    [flag] = await deps.db.query<{ result: string; alert_queued: boolean }>(
      `select result, alert_queued from private.flag_transfer_after_refund($1, $2)`,
      [paymentIntentId, stripeId(eventId) ?? null],
    );
  } catch (err) {
    // Before 20261119000000_delayed_payouts.sql there are no transfers to cancel, hold or flag.
    if (!(await payoutsSchemaMissing(deps.db, err))) throw err;
  }
  if (flag?.alert_queued) sendOpsAlertsSoon(deps);
  if (flag?.result === "flagged") {
    console.error(
      `Order ${row.order_id ? orderReference(row.order_id) : "(unmatched)"} was refunded after its organiser's transfer was sent: reverse the transfer (a payment exception was opened).`,
    );
  }
  if (flag?.result === "unknown") {
    console.error(
      `Order ${row.order_id ? orderReference(row.order_id) : "(unmatched)"} was refunded in full while its organiser's transfer may already exist in Stripe: the transfer is held and a payment exception was opened (check Stripe, then cancel it in the transfer queue).`,
    );
  }
  // Logs name the order by its short reference only: never its id (the confirmation page's credential) or the buyer.
  const reference = row.order_id ? orderReference(row.order_id) : undefined;
  if (row.result === "unchanged" && (await settleRefundByPerson(deps.db, paymentIntentId, amount, charge.refunded))) {
    console.info(`Order ${reference} couldn't be fulfilled and was refunded in full by hand in Stripe: marked refunded.`);
  } else if (row.result === "refunded") {
    console.info(`Order ${reference} was refunded in full in Stripe: marked refunded, tickets void, inventory released.`);
  } else if (row.result === "partial") {
    // Needs a person: a payment exception (and an ops alert) as well as the log line.
    console.error(`Order ${reference} was partly refunded in Stripe; it stays paid and its tickets stay valid. Review it manually.`);
    sendOpsAlertsSoon(deps);
  } else if (row.result === "deferred") {
    console.warn(
      `${source}: charge.refunded arrived before its payment was recorded; held for the payment (a full refund voids the order, a partial one is flagged).`,
    );
  } else if (row.result === "not_found") {
    console.warn(`${source}: charge.refunded for a payment with no order on record; ignored.`);
  }
  return row.result;
}

/**
 * An order that couldn't be fulfilled and whose refund was left to a person
 * (a `manual_refund_required` exception, no refund of ours): refunded in full
 * in Stripe since, so it ends `refunded`, as its automatic refund would have
 * left it. private.record_payment_refund only settles paid orders. No tickets
 * or inventory to undo: none were issued or taken. Whether it was that.
 */
async function settleRefundByPerson(db: Db, paymentIntentId: string, amountRefunded: number, refunded: boolean): Promise<boolean> {
  const settled = await db.query(
    `update public.orders o set status = 'refunded', amount_refunded_cents = greatest(o.amount_refunded_cents, $2)
      where o.stripe_payment_intent_id = $1 and o.status = 'oversold_refund_required' and o.stripe_refund_id is null
        and ($3 or $2 >= o.total_cents)
        and exists (select 1 from private.payment_exceptions e where e.order_id = o.id and e.kind = 'manual_refund_required')
      returning 1`,
    [paymentIntentId, amountRefunded, refunded],
  );
  return settled.length > 0;
}

/**
 * A buyer email is required for free orders (nothing else delivers the tickets) and optional otherwise. The
 * format only: checkBuyerEmail adds the typo list and DNS once the request is past its replay check.
 */
function parseBuyerEmail(body: Record<string, unknown>, required: true): string;
function parseBuyerEmail(body: Record<string, unknown>, required: false): string | null;
function parseBuyerEmail(body: Record<string, unknown>, required: boolean): string | null {
  if (!required && (body.buyerEmail === undefined || body.buyerEmail === null || body.buyerEmail === "")) return null;
  const errors: Record<string, string> = {};
  const email = requireEmail(body.buyerEmail, "buyerEmail", errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return email;
}

/** requireAppBuyer's 400 (`fieldErrors.buyerEmail`): the app buys only for the signed-in account's own email. */
export const APP_BUYER_EMAIL_MISMATCH = "Use the email address you're signed in with.";

/** requireAppBuyer's 429 (`code: "account_declines_limited"`): the account's declines reached APP_DECLINE_LIMITS.perAccount. */
export const APP_DECLINES_LIMITED = "Too many card payments have been declined on your account. Try again later.";

/** A new app checkout's 429 (`code: "account_rate_limited"`): over APP_CHECKOUT_LIMITS.perAccount. */
export const APP_CHECKOUTS_LIMITED = "You've started a lot of checkouts in the last hour. Wait a while, then try again.";

/** An app checkout's verified buyer (requireAppBuyer). `accountKey`: their counters' key, null without the secret. */
type AppBuyer = { email: string; accountKey: string | null };

/**
 * Card-testing protection for the native app's payment sheet (`paymentUi:
 * "payment_sheet"`; docs/architecture.md, "App checkout"): its checkout hands
 * out a payment intent's client secret, which could be confirmed again and
 * again. First, who's buying (requireAppBuyer): a signed-in member whose
 * email Supabase Auth has confirmed (401 without a valid token, 403
 * unconfirmed: requireVerifiedCaller), buying for that very address (`buyerEmail`, compared trimmed and case-insensitively; 400
 * `fieldErrors.buyerEmail` otherwise), so every app order's buyer is a
 * verified account and its declines count against that account. Then a repeat
 * of a request already answered gets that answer again, whatever the limits
 * say now. Then, for a new checkout (refuseLimitedAppBuyer):
 * - while the platform-wide decline breaker is tripped
 *   (APP_DECLINE_LIMITS.platform), the 503 of paying in the app being off
 *   (PAYMENT_SHEET_OFF), so the app sends the buyer to the web's checkout;
 * - 429 `account_declines_limited` (Retry-After: the rest of the window)
 *   while the account's decline counter is over APP_DECLINE_LIMITS.perAccount
 *   (a read: no hit).
 * Both only with `paymentUi`, after parsePaymentUi (its 503 when paying in
 * the app is off comes first) and requirePaymentSheetDetails, and before any
 * write or any Stripe call. The per-account creation
 * limit (countAppCheckout) and closing the account's other open app checkouts
 * (closeOtherAppCheckouts) come later, only for a new order. Paid orders
 * only: a free order ignores `paymentUi`, and the web's checkout (no
 * `paymentUi`) stays a guest checkout. Without the rate-limit secret the
 * per-account limits fail open (logged); the breaker never needs it.
 */
async function requireAppBuyer(req: Request, deps: Deps, buyerEmail: string | null): Promise<AppBuyer> {
  const caller = await requireVerifiedCaller(req, deps.verifyAccessToken);
  if (!buyerEmail || caller.email.trim().toLowerCase() !== buyerEmail.trim().toLowerCase()) {
    fail({ buyerEmail: APP_BUYER_EMAIL_MISMATCH });
  }
  const secret = rateLimitSecret(deps, "the app checkout's per-account limits were skipped");
  return { email: caller.email, accountKey: secret ? accountKey(caller.email, secret) : null };
}

/** The decline limits on a new app checkout (requireAppBuyer's comment): reads only, no hit taken. */
async function refuseLimitedAppBuyer(deps: Deps, buyer: AppBuyer): Promise<void> {
  if ((await keyedLimitOver(deps.db, PLATFORM_KEY, declineCounter(APP_DECLINE_LIMITS.platform))) !== null) {
    throw new HttpError(503, PAYMENT_SHEET_OFF, { paymentUi: PAYMENT_SHEET_OFF });
  }
  if (!buyer.accountKey) return;
  const wait = await keyedLimitOver(deps.db, buyer.accountKey, declineCounter(APP_DECLINE_LIMITS.perAccount));
  if (wait !== null) throw tooManyRequests(APP_DECLINES_LIMITED, wait, undefined, { code: "account_declines_limited" });
}

/**
 * Makes a new app order (`createOrder`: the attempt's, never for a replay or a reused order) as one of the account's
 * hourly app checkouts (APP_CHECKOUT_LIMITS.perAccount): 429 `account_rate_limited` over it, before the order is
 * written. Only an order that was made counts: one refused (sold out, seats taken, the event closed) doesn't use up
 * the allowance. Uncounted without the account key (fails open, logged by requireAppBuyer).
 */
async function countAppCheckout<T>(deps: Deps, buyer: AppBuyer | null, createOrder: () => Promise<T>): Promise<T> {
  if (!buyer?.accountKey) return createOrder();
  const limit = APP_CHECKOUT_LIMITS.perAccount;
  return countedIfDone(
    deps.db,
    buyer.accountKey,
    limit,
    () => tooManyRequests(APP_CHECKOUTS_LIMITED, windowSeconds(limit.window), undefined, { code: "account_rate_limited" }),
    createOrder,
  );
}

/**
 * At most one open app checkout per account (docs/architecture.md, "App checkout"): once a new one is open
 * (runPaidCheckout's afterOpen, its payment intent recorded), every other pending order of the same buyer email
 * (compared lower-cased) paying by payment intent (`pi_`) is closed as Back closes one (closePendingCheckout: the
 * payment intent cancelled first, then the order failed and any seats released; one Stripe already has a payment
 * is left to the webhook). So a tester can't open many checkouts and confirm cards on them all at once: of
 * several made at the same time, each closes every other recorded before its own look, so at most one survives.
 * The orders' reads use orders_pending_card_created_idx (pending card orders by created_at, a small set: the
 * sweeper closes each at its pay deadline); a day back covers every one still payable, the sweeper having
 * retried any it couldn't close. Never throws: a close that fails is logged (a count only) and left to the pay
 * deadline (the sweeper).
 */
async function closeOtherAppCheckouts(deps: Deps, buyer: AppBuyer, orderId: string): Promise<void> {
  try {
    const others = await deps.db.query<{ id: string; stripe_checkout_session_id: string }>(
      `select o.id, o.stripe_checkout_session_id
         from public.orders o
        where o.status = 'pending' and o.confirmation_token_hash is null
          and o.created_at > now() - interval '1 day'
          and o.stripe_checkout_session_id like 'pi\\_%'
          and lower(o.buyer_email) = lower($1) and o.id <> $2`,
      [buyer.email, orderId],
    );
    if (others.length === 0) return;
    const results = await Promise.allSettled(
      others.map((other) => closePendingCheckout(deps, other.id, other.stripe_checkout_session_id)),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      console.warn(
        `App checkout ${orderReference(orderId)}: ${failed} of the account's other open app checkouts couldn't be closed; their pay deadline closes them.`,
      );
    }
  } catch (err) {
    console.warn(
      `App checkout ${orderReference(orderId)}: the account's other open app checkouts weren't closed (${stripeErrorLabel(err)}); their pay deadline closes them.`,
    );
  }
}

/**
 * The buyer email checks beyond the format (../email-domain.ts: the typo list, then DNS), for paid and free
 * checkouts alike: 400 `fieldErrors.buyerEmail` with `code` (`email_typo` / `email_no_mail`) and any
 * `suggestion`. Run after a paid checkout's replay check, so a replay never depends on DNS, and before
 * anything is written. Nothing to check without an email (a paid checkout may still leave it to Stripe).
 */
async function checkBuyerEmail(req: Request, deps: Deps, email: string | null): Promise<void> {
  if (email) await refuseUndeliverableEmail(req, deps, email, "buyerEmail");
}

/** A platform-managed organiser's event has no paid Sheltüh tickets (only free ones, or external ticketing). */
export const PLATFORM_PAID_CHECKOUT_REFUSED = "Paid tickets for this event aren't sold on Sheltüh.";

/** Tickets for an external event are sold on another site: no Sheltüh checkout. */
export const EXTERNAL_CHECKOUT_REFUSED = "Tickets for this event are sold on another site, not on Sheltüh.";

/**
 * A database trigger refused a new order: orders_sheltuh_only because the
 * event became external since it was read (an admin's change racing the
 * checkout), orders_not_ended because the event has ended (the end passed,
 * or its time was changed, since it was read), orders_tiers_open because a
 * ticket type was locked since (409 `code: "ticket_locked"`), or
 * orders_promo_code because the promo code was turned off, or its last use
 * taken, since (409 `code: "promo_code_invalid"`). The same 409s as
 * the early checks. orders_promo_code_client has no early check: this
 * client's unpaid checkouts hold their share of the code's uses (409
 * `code: "promo_code_busy"`). Anything else is rethrown.
 */
async function refuseIfClosed<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (pgErrorCode(err) === PG_CHECK_VIOLATION) {
      const constraint = pgConstraint(err);
      if (constraint === "orders_sheltuh_only") throw new HttpError(409, EXTERNAL_CHECKOUT_REFUSED);
      if (constraint === "orders_not_ended") throw new HttpError(409, EVENT_ENDED);
      // A tier that was open when the basket was read, locked since (the organiser's change racing the checkout).
      if (constraint === "orders_tiers_open") {
        throw new HttpError(409, TICKET_NOT_ON_SALE, undefined, { code: TICKET_LOCKED_CODE });
      }
      if (constraint === "orders_promo_code") throw promoCodeInvalid();
      if (constraint === "orders_promo_code_client") throw promoCodeBusy();
    }
    throw err;
  }
}

/** 503 for a paid checkout on a deploy whose Stripe publishable key is missing or doesn't match the secret key. */
const CARD_PAYMENTS_OFF = "Card payments aren't available right now.";

/**
 * Card payments need Stripe.js on the payment page, with a publishable key of
 * the secret key's mode. Checked before an order, a hold or a hold attempt is
 * written, so a misconfigured deploy leaves nothing behind (deps logs why,
 * without either key).
 */
function refuseWithoutCardPayments(deps: Deps) {
  if (!deps.stripePublishableKey()) throw new HttpError(503, CARD_PAYMENTS_OFF);
}

/**
 * Stripe's shortest Checkout Session: it refuses an `expires_at` less than
 * 30 minutes after the session is created. Our own pay deadline
 * (CHECKOUT_PAY_MINUTES, 15) is shorter, so Stripe's expiry is only an outer
 * bound: the deadline is enforced by expiring the session ourselves
 * (getOrderPayment, and the sweeper: ./checkout-expiry.ts).
 */
export const STRIPE_MIN_SESSION_MINUTES = 30;

/**
 * Stripe's own expiry for a general admission Checkout Session (`expires_at`,
 * fixed at the order's creation plus this): 33 minutes, as short as Stripe
 * allows for a call repeated for the same order. A retry with the same
 * Idempotency-Key reuses a kept order up to CHECKOUT_ATTEMPT.gaReuseWithin
 * (2 minutes) old and its Stripe call can take about 33 seconds, so that
 * call still reaches Stripe with the session's expiry over 30 minutes ahead.
 * It bounds how long the client secret is any use to whoever holds the order
 * id, and how long a form already on screen could still be paid if expiring
 * the session at the pay deadline failed. Seated sessions have their own
 * (SEAT_HOLD_LIMITS).
 */
export const GA_CHECKOUT_SESSION_MINUTES = STRIPE_MIN_SESSION_MINUTES + 3;

/**
 * Anonymous rate limits on the card checkout routes: fixed windows on
 * private.take_client_rate_limit (no migration: the buckets are new names in
 * client_rate_limits), keyed with lib/server/client-key.ts and salted from
 * STRIPE_WEBHOOK_SECRET, as the per-client seat-hold limit. Each call that
 * gets past them can reach Stripe. Over one: 429, nothing else written.
 * - `paidCheckout`: paid general admission checkouts per client (its IP
 *   address), taken inside the checkout attempt (private.begin_checkout_attempt,
 *   which takes it in private.take_checkout_attempt under this bucket name,
 *   with the per-10-minute CHECKOUT_LIMITS, ../checkout-attempts.ts) only when
 *   a new order is about to be made: never for a reused order, a replay or a
 *   request that lost a race for its Idempotency-Key, nor after an early
 *   refusal. A refusal keeps no hit in any bucket. 10 a minute: a
 *   buyer starts one, or a few after going Back; 10 leaves room for several
 *   buyers on one address (venue wifi, a phone network's shared address)
 *   while bounding the pending orders and Stripe sessions one client can
 *   make. Seated checkouts have their own (SEAT_HOLD_LIMITS.perClient).
 * - `paymentPerClient`: GET …/payment per client, every well-formed id
 *   (unknown ones too). 30 a minute: the payment page reads it on load, on
 *   Back-Forward and at expiry, the return page once; 30 covers several
 *   buyers on one address and bounds how fast one client can try ids or
 *   drive Stripe retrieves.
 * - `paymentPerOrder`: GET …/payment per order (keyed on an HMAC of its id,
 *   never the id), taken just before the Stripe retrieve. 20 a minute: the
 *   bound on Stripe calls for one order however many addresses ask.
 * The per-client limits fail open, logged, without a client IP (always set
 * on Vercel); all three fail open, logged, without the secret.
 */
export const CHECKOUT_RATE_LIMITS = {
  paidCheckout: { bucket: "paid_checkouts", hits: 10, window: "1 minute" },
  paymentPerClient: { bucket: "order_payment", hits: 30, window: "1 minute" },
  paymentPerOrder: { bucket: "order_payment:order", hits: 20, window: "1 minute" },
} as const;

/**
 * Card-testing protection for the app's payment sheet (docs/architecture.md,
 * "App checkout"), on top of requireAppBuyer's verified account: declined
 * payments (`payment_intent.payment_failed` for the payment intent recorded
 * on a pending order) counted on fixed windows of
 * private.take_client_rate_limit (no migration: new bucket names in
 * private.client_rate_limits, cleared by the daily purge a day after their
 * window starts), salted from STRIPE_WEBHOOK_SECRET as the other keyed
 * limits (the platform's isn't keyed: PLATFORM_KEY). `declines` is the
 * decline that reaches the limit (limitAppDeclines): the ones before it
 * change nothing. All three are taken on every counted decline.
 * - `perOrder`: keyed on the order (orderKey). The 5th decline within an hour
 *   of the first closes it: a buyer whose card is declined tries again, or
 *   another card, a few times; a card tester confirms the same payment
 *   intent with card after card.
 * - `perAccount`: keyed on the buyer's email (accountKey; an app order's is
 *   its verified caller's own), across all their orders. The 10th decline
 *   within a day of the first closes the order it happened on, and from then
 *   until the window ends the account can't start an app checkout at all
 *   (requireAppBuyer: 429 `account_declines_limited`, a read of this counter),
 *   and any checkout of theirs still open is closed on its next decline.
 * - `platform`: every counted decline, all accounts together. The 50th within
 *   10 minutes of the first trips a breaker: until the window ends, new app
 *   checkouts get the 503 of paying in the app being off (PAYMENT_SHEET_OFF),
 *   which the app turns into the web's checkout, and ops get a warning in the
 *   logs (at most one per window: APP_BREAKER_LOG). A spread-out attack over
 *   many verified accounts stays within each account's limits; this bounds it
 *   in all. Checkouts already open aren't touched: their own limits apply.
 */
type DeclineLimit = { readonly bucket: string; readonly declines: number; readonly window: RateWindow };

export const APP_DECLINE_LIMITS = {
  perOrder: { bucket: "app_payment_declines:order", declines: 5, window: "1 hour" },
  perAccount: { bucket: "app_payment_declines:account", declines: 10, window: "1 day" },
  platform: { bucket: "app_payment_declines:platform", declines: 50, window: "10 minutes" },
} as const satisfies Record<string, DeclineLimit>;

/** The breaker's ops warning (limitAppDeclines): at most one per window, on PLATFORM_KEY. */
const APP_BREAKER_LOG: KeyedLimit = { bucket: "app_payment_breaker_log", hits: 1, window: APP_DECLINE_LIMITS.platform.window };

/**
 * New app checkouts per account (requireAppBuyer's account key; countAppCheckout), taken only when a new app
 * order is about to be made: 5 an hour. With at most one open at a time (closeOtherAppCheckouts) it bounds how
 * many payment intents one account can have handed out, and so how many per-order decline allowances
 * (APP_DECLINE_LIMITS.perOrder) it can collect, while leaving a buyer room to go Back and change their basket a
 * few times. Over it: 429 `account_rate_limited`, nothing written.
 */
export const APP_CHECKOUT_LIMITS = {
  perAccount: { bucket: "app_checkouts:account", hits: 5, window: "1 hour" },
} as const satisfies Record<string, KeyedLimit>;

/** A decline limit as its counter: it allows the declines before the one that reaches the limit. */
function declineCounter(limit: DeclineLimit): KeyedLimit {
  return { bucket: limit.bucket, hits: limit.declines - 1, window: limit.window };
}

/**
 * General admission holds (docs/architecture.md, "General admission holds";
 * supabase/migrations/20261230000000_ga_ticket_holds.sql). A paid checkout
 * holds its general admission tickets from the moment the order is made
 * (private.create_ga_order, or private.hold_seats for a seated order's general
 * admission lines), so a checkout that couldn't be fulfilled is refused before
 * it's charged.
 * - `hold`: the seats' window, SEAT_HOLD.holdMinutes: the pay deadline
 *   (CHECKOUT_PAY_MINUTES) plus time for a payment made at the last moment to
 *   be confirmed. It ends sooner when the order leaves pending.
 * - `firstHold`: how long a general admission order holds until its Stripe
 *   session or payment intent is recorded, which gives it the rest of `hold`
 *   in the same transaction. Longer than the slowest checkout that can still
 *   succeed: a retry reuses the order for CHECKOUT_ATTEMPT.gaReuseWithin (2
 *   minutes), then Stripe has at most 33 seconds (two tries of 15, a pause).
 *   Change those together.
 * - `client`: how much one client may hold (private.hold_order_tickets,
 *   p_limits). Of a group ticket `groupPeople`, one order's worth, in place of
 *   `typePeople`: smaller, two orders for several groups could both be paid
 *   for when only one fits. Past the limits the order is made unheld, never
 *   refused: it holds nothing, goes to whoever pays first as every order did
 *   before holds (refunded in full if the tickets went meanwhile), and the
 *   payment page says so (`ticketsHeld: false`).
 */
export const GA_HOLD_LIMITS = {
  hold: `${SEAT_HOLD.holdMinutes} minutes`,
  firstHold: "3 minutes",
  client: {
    typePeople: 8,
    groupPeople: MAX_PEOPLE_PER_TYPE,
    typeShare: 0.25,
    eventPeople: 2 * MAX_PEOPLE_PER_TYPE,
    windowTimes: 2,
    window: "1 hour",
  },
} as const;

/** p_limits for private.hold_order_tickets: with TICKET_HOLDS_OFF on, room for nobody, so every new order is unheld. */
function holdLimits(deps: Deps): string {
  return JSON.stringify(deps.ticketHoldsOff() ? { ...GA_HOLD_LIMITS.client, eventPeople: 0 } : GA_HOLD_LIMITS.client);
}

/** An order made without holding its general admission tickets: the event and the number of people, nobody's details. */
function logUnheld(eventId: string, lineItems: OrderLineItem[]) {
  const people = lineItems.reduce((sum, line) => sum + line.quantity * (line.admits ?? 1), 0);
  console.info(`Checkout made without a ticket hold: event ${eventId}, ${people} people.`);
}

const CHECKOUTS_BUSY = "You've started a lot of checkouts in the last minute. Wait a minute, then try again.";
const PAYMENT_BUSY = "This checkout has been loaded a lot in the last minute. Wait a minute, then reload the page.";

/**
 * POST /api/events/[eventId]/checkout — public guest checkout. A paid order
 * becomes an embedded Stripe Checkout Session (ui_mode embedded_page) paying
 * out to the organiser's Connect account, fulfilled by the webhook: 201
 * `{url, orderId}` (private, no-store), `url` being our payment page
 * (/checkout/pay?order={orderId}, which reads the session's client secret
 * from GET /orders/by-session/{orderId}/payment). The order id also lets the
 * page cancel it (POST /orders/by-session/{orderId}/cancel) if the buyer goes
 * Back. The checkout can be paid for CHECKOUT_PAY_MINUTES (15) from now, then
 * closes for good; Stripe's own session expires a little later
 * (GA_CHECKOUT_SESSION_MINUTES) as an outer bound.
 *
 * A paid checkout is idempotent per `Idempotency-Key` header (optional for
 * now; ../checkout-attempts.ts): the same key and basket again is a 200 with
 * the same `{url, orderId}` while the session is open; 409
 * `checkout_in_progress` (Retry-After), `checkout_expired` or
 * `checkout_completed` (worded for a paid, refunded or being-refunded order)
 * or `checkout_other_client` (the key belongs to another client: nothing
 * about it is given out); 422 `idempotency_key_reused`; 400
 * `invalid_idempotency_key` (not a random v4 UUID); 503
 * `payment_provider_unavailable` (Stripe didn't answer: retry with the same
 * key). So is a free one (./free-orders.ts answerFromAttempt): the same key
 * and basket again is the first answer again, with no second order or email.
 *
 * 503 when card payments aren't configured (refuseWithoutCardPayments),
 * before anything is written; then 429 (`code: "client_rate_limited"`) over
 * the client's paid checkouts: 10 a minute (CHECKOUT_RATE_LIMITS.paidCheckout),
 * 20 per event and 60 in all per 10 minutes (CHECKOUT_LIMITS), all taken in
 * the attempt, nothing else written either. 600 new checkouts per event per
 * 10 minutes only queues an ops alert (CHECKOUT_LIMITS). A wholly free order
 * never touches Stripe (./free-orders.ts): 201 with the confirmation page's
 * URL for a member's own verified email, otherwise 202, the confirmation
 * link being emailed straight after the response. Any order, paid or free, holds at most 4 free
 * tickets (400, fieldErrors.lineItems). An event that has ended takes no new
 * order or seat hold, paid or free (409 "This event has ended."; the
 * database refuses the order too: orders_not_ended).
 *
 * A paid app checkout (`paymentUi: "payment_sheet"`) adds requireAppBuyer's
 * 401 / 403 / 400 (a replay too), then for a new checkout
 * refuseLimitedAppBuyer's 503 (the platform's decline breaker) / 429
 * `account_declines_limited`, all before anything is written, and for a new
 * order the account's 429 `account_rate_limited` (APP_CHECKOUT_LIMITS);
 * once it's open, the account's other open app checkouts are closed
 * (closeOtherAppCheckouts).
 *
 * Optional `supportCents` (Support Sheltüh, lib/support.ts; general admission
 * and seated alike): omitted or 0 is none. Paused unless
 * NEXT_PUBLIC_SUPPORT_SHELTUH is "1" (isSupportSheltuhEnabled; unset by
 * default): then anything else is a 400 `fieldErrors.supportCents` ("Support
 * Sheltüh isn't available right now"), nothing written. When it's on: a whole
 * number of cents from A$1 to A$500, and only with a paid ticket in the order
 * (400 `fieldErrors.supportCents` otherwise). It's stored on the order, part of
 * its total and of the attempt's fingerprint (a replay with another amount is
 * a 422), a line of its own in Stripe's session, and all of it goes to
 * Sheltüh (application_fee_amount): ../checkout-attempts.ts.
 *
 * Optional `promoCode` (CheckoutPromoInput; general admission only, a seated
 * checkout with one is refused): the server prices the lines with it
 * (../promo-codes.ts), and everything after works from those prices, so a
 * code that makes the order free takes the free path, and one that makes only
 * some of its tickets free is refused (400 `promo_code_free_tickets_alone`).
 * Looked at only once a
 * repeat of the request has been answered, so a replay never depends on the
 * code still working. 409 `promo_code_invalid`, one answer for every code
 * that can't be used; 409 `promo_code_busy` while this client's unpaid
 * checkouts hold their share of a limited code; 429 over PROMO_CODE_LIMIT.
 * The orders_promo_code trigger makes the binding checks, when the order is
 * made.
 *
 * Optional `buyerName` (CheckoutBuyerDetails in lib/api/types.ts; paid, free,
 * general admission and seated alike): cleaned by parseBuyerName (400
 * `fieldErrors.buyerName`), stored on the order (the database stamps
 * `details_notice_at`) and part of the attempt's fingerprint (a replay with
 * another name is a 422). It reaches the event's organiser's Orders view
 * (./event-orders.ts) and the buyer's own ticket page (CustomerOrder.buyerName,
 * withBuyerName: only for a request that controls the order, never once
 * support has changed its email, and not for the paying browser after the
 * event ends) and the ticket email (the other tickets' rows of an order
 * with several: ../email-outbox.ts), and nothing else: never another
 * CustomerOrder view, a wallet pass or a log.
 */
export const createCheckout: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const { db } = deps;
  const event = await findEventById(db, eventId, { log: false });
  if (!event || event.status !== "published") throw new HttpError(404, "This event isn't available for booking.");
  // External ticketing: no Sheltüh checkout, free or paid (the database refuses the order too).
  if (event.ticketingMode === "external") throw new HttpError(409, EXTERNAL_CHECKOUT_REFUSED);
  // Ended: no new orders or holds (seated included). A payment for an earlier order is still fulfilled (stripeWebhook).
  refuseEndedEvent(event);

  const body = await readJson(req);
  // A malformed one is a 400 on any checkout.
  const key = idempotencyKey(req);
  // Reserved seating: seats chosen on the map (and any general admission lines with them).
  if (body.seats !== undefined && body.seats !== null) return createSeatedCheckout(req, deps, event, body, key);
  // Full prices until the promo code, if any, is applied below.
  let lineItems = parseCheckoutLineItems(body, event.ticketTypes);
  refuseSeatedLines(event, lineItems);
  let totals = orderTotals(lineItems);
  // Support Sheltüh: validated here, and only on an order with a paid ticket (400 otherwise).
  const supportCents = parseSupportCents(body.supportCents);
  refuseSupportOnFreeOrder(supportCents, totals.subtotalCents);
  // Shown to the organiser with the email; optional for one release (null: no details). Part of the attempt's fingerprint.
  const buyerName = parseBuyerName(body.buyerName);
  // The native app's payment sheet (a payment intent) or the web's form: checked on every checkout, used by paid ones.
  const paymentUi = parsePaymentUi(body.paymentUi);
  const promoCode = parseCheckoutPromoCode(body.promoCode);
  let isFree = totals.totalCents === 0;
  const buyerEmail = isFree ? parseBuyerEmail(body, true) : parseBuyerEmail(body, false);
  // The app has no Stripe form to take an email in, and always asks for the name: both required there.
  // Card-testing protection: the app's checkout is a verified member's own, before any replay, write or Stripe call.
  // Its limits come after the replay (refuseLimitedAppBuyer).
  let appBuyer: AppBuyer | null = null;
  if (paymentUi && !isFree) {
    requirePaymentSheetDetails(buyerEmail, buyerName);
    appBuyer = await requireAppBuyer(req, deps, buyerEmail);
  }
  // Attribution only (never affects price or status): kept if it's one of the event's tracking codes, else null.
  const trackingCode = parseTrackingCode(body.trackingCode);
  // The same key and basket again: the same order and session, before any other check (./checkout-attempts.ts).
  const fingerprint = checkoutFingerprint({
    kind: "ga",
    eventId: event.eventId,
    lines: lineItems,
    buyerEmail: body.buyerEmail,
    trackingCode,
    supportCents,
    buyerName,
    paymentUi,
    promoCode,
  });
  // The attempt is bound to this client: a replay or retry from another client key is refused.
  const client = requestClientKey(req, deps);
  const peeked = await peekCheckoutAttempt(db, key, fingerprint, client.key);
  const settled = peeked && (await answerFromAttempt(req, deps, event, peeked, { key, fingerprint, client }));
  if (settled) return settled;
  // For a duplicate (a double click) of a request that has taken the code's last use, or held the last tickets,
  // since our first look: that request's answer.
  const twinsAnswer = async () => {
    const now = await peekCheckoutAttempt(db, key, fingerprint, client.key);
    return now && (await answerFromAttempt(req, deps, event, now, { key, fingerprint, client }));
  };

  if (promoCode) {
    const giveBackTry = await takePromoCodeTry(req, deps);
    // A retry's own earlier order may hold the code's last use: not counted against it.
    const promo = await findPromoCode(db, event.eventId, promoCode, peeked?.order_id ?? null);
    const discounted = promo && applyPromoCode(event, lineItems, promo);
    if (!discounted) {
      const answer = await twinsAnswer();
      if (answer) return answer;
      countWrongCode(deps, event);
      throw promoCodeInvalid();
    }
    await giveBackTry();
    lineItems = discounted;
    totals = orderTotals(lineItems);
    refuseFreeBesidePaid(lineItems, totals.totalCents);
    isFree = totals.totalCents === 0;
    refuseSupportOnFreeOrder(supportCents, totals.subtotalCents);
    // Before the checkout limits, so waiting for a code doesn't use up the connection's checkouts.
    if (!isFree && (await clientHoldsItsShare(db, promo.codeId, client.key, peeked?.order_id ?? null))) {
      const answer = await twinsAnswer();
      if (answer) return answer;
      throw promoCodeBusy();
    }
  }

  // Free: tickets straight away for a member's own verified email, an emailed confirmation link for anyone else.
  if (isFree) {
    const attempt = hasIdempotencyKey(req) ? { key, fingerprint, client } : null;
    return orTwinsAnswer(req, deps, event, attempt, async () => {
      const freeEmail = parseBuyerEmail(body, true);
      await checkBuyerEmail(req, deps, freeEmail);
      await assertFreeTicketsPerOrder(deps, lineItems);
      await assertAvailable(db, eventId, lineItems);
      return refuseIfClosed(() =>
        createFreeOrder(req, deps, { event, lineItems, buyerEmail: freeEmail, buyerName, trackingCode, attempt }),
      );
    });
  }
  if (appBuyer) await refuseLimitedAppBuyer(deps, appBuyer);
  await checkBuyerEmail(req, deps, buyerEmail);

  // Free lines in a paid order: the same per-order cap. The Stripe payment identifies the buyer, so there's
  // no emailed confirmation or per-person allowance (those count wholly free orders only).
  await assertFreeTicketsPerOrder(deps, lineItems);
  // A retry's own earlier order may still hold these tickets: not someone else's (begin_checkout_attempt reuses or releases it).
  try {
    await assertAvailable(db, eventId, lineItems, peeked?.order_id ?? null);
  } catch (err) {
    const answer = err instanceof HttpError && err.statusCode === 409 ? await twinsAnswer() : undefined;
    if (answer) return answer;
    throw err;
  }

  // The pending order and its general admission holds, in one step (private.create_ga_order): a refusal writes nothing.
  const createGaOrder = async (orderId: string): Promise<{ ticketsHeld: boolean }> => {
    const order = [
      orderId,
      eventId,
      event.organiserId,
      event.title,
      JSON.stringify(lineItems),
      totals.subtotalCents,
      totals.buyerFeeCents,
      // What the buyer pays: tickets, buyer-paid fees and any Support Sheltüh (orders_support_in_total).
      totals.totalCents + supportCents,
      totals.applicationFeeCents,
      buyerEmail,
      trackingCode,
      supportCents,
      buyerName,
    ];
    type Made = { result: string; ticket_type_id: string | null };
    const [made] = await orBeforeTicketHolds(
      db,
      () =>
        db.query<Made>(
          `select result, ticket_type_id
             from private.create_ga_order($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9, $10, $11, $12, $13,
                                          $14::interval, $15, $16::text::jsonb, $17::interval)`,
          [...order, GA_HOLD_LIMITS.hold, client.key, holdLimits(deps), GA_HOLD_LIMITS.firstHold],
        ),
      // Before the migration: the same order, holding nothing.
      () =>
        db.query<Made>(
          `insert into public.orders (id, event_id, organiser_id, event_title, line_items, subtotal_cents,
             buyer_fee_cents, total_cents, application_fee_cents, buyer_email, tracking_code, support_cents, buyer_name)
           values ($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9, $10,
             (select l.code from public.event_tracking_links l where l.event_id = $2 and l.code = $11), $12, $13)
           returning 'before_holds' as result, null as ticket_type_id`,
          order,
        ),
    );
    switch (made.result) {
      case "held":
        return { ticketsHeld: true };
      // The order is made, but goes to whoever pays first.
      case "unheld":
        logUnheld(eventId, lineItems);
        return { ticketsHeld: false };
      case "before_holds":
        return { ticketsHeld: false };
      case "sold_out":
      case "held_by_others":
        // The stock moved since the early check: its wording, read again.
        throw await ticketsRefused(db, eventId, lineItems, made.ticket_type_id);
      default:
        throw new Error(`Unexpected create_ga_order result: ${made.result}`);
    }
  };

  const organiser = await findOrganiserById(db, event.organiserId);
  // A platform-managed organiser (no owner account) sells no paid Sheltüh
  // tickets: the database refuses its paid ticket types and orders too.
  if (organiser && !organiser.ownerUserId) throw new HttpError(409, PLATFORM_PAID_CHECKOUT_REFUSED);
  if (!organiser?.stripeAccountId || !organiser.payoutsEnabled) {
    throw new HttpError(409, "This organiser hasn't finished setting up payouts yet — ticket sales aren't open.");
  }

  refuseWithoutCardPayments(deps);
  return runPaidCheckout(deps, {
    kind: "ga",
    event,
    key,
    fingerprint,
    client,
    clientLabels: { subject: "Checkout", limit: "checkout" },
    limits: {
      clientEvent: CHECKOUT_LIMITS.perClient.event,
      clientAll: CHECKOUT_LIMITS.perClient.allEvents,
      eventAlert: CHECKOUT_LIMITS.perEventAlert,
      window: CHECKOUT_LIMITS.window,
      // Taken in the attempt with the others, only when a new order is about to be made (not for a reused
      // order, a replay or a request that lost a race for its key); a refusal keeps no hit in any bucket.
      minute: { hits: CHECKOUT_RATE_LIMITS.paidCheckout.hits, window: CHECKOUT_RATE_LIMITS.paidCheckout.window },
    },
    stripeAccountId: organiser.stripeAccountId,
    sessionSeconds: GA_CHECKOUT_SESSION_MINUTES * 60,
    paymentUi,
    // The order (and its holds) exists before Stripe does, so no payment can ever arrive without an order to attach it to.
    createOrder: (orderId) => countAppCheckout(deps, appBuyer, () => refuseIfClosed(() => createGaOrder(orderId))),
    afterOpen: async (orderId) => {
      recordOrderAccountSoon(deps, orderId, optionalCaller(req, deps));
      if (appBuyer) await closeOtherAppCheckouts(deps, appBuyer, orderId);
    },
    limitError: (limit) =>
      limit === "minute"
        ? tooManyRequests(CHECKOUTS_BUSY, windowSeconds(CHECKOUT_RATE_LIMITS.paidCheckout.window), undefined, { code: "client_rate_limited" })
        : tooManyRequests(CLIENT_BUSY, windowSeconds(CHECKOUT_LIMITS.window), undefined, { code: "client_rate_limited" }),
  });
};

export const ORDER_NOT_FOUND = "Order not found.";

/**
 * The ticket page's lookup by the order id it holds (the capability): 404
 * for an id that isn't shaped like one (no query) or an unknown one; a
 * pending order is its status only; anything else is the CustomerOrder the
 * page shows (toCustomerOrder: ticket codes only while it's paid, event
 * details only while the event is published). Shared with the wallet pass
 * routes (./wallet.ts), so a pass is only ever what the page would show.
 */
export async function lookupCustomerOrder(db: Db, sessionId: string): Promise<CustomerOrderLookup> {
  // Anything that isn't shaped like an order id can't be one: no query needed.
  // A refunded order's tickets are void: CUSTOMER_ORDER_SELECT returns codes for paid orders only.
  if (!ORDER_ID_PATTERN.test(sessionId)) throw new HttpError(404, ORDER_NOT_FOUND);
  const [row] = await db.query(`${CUSTOMER_ORDER_SELECT} where o.id = $1`, [sessionId]);
  if (!row) throw new HttpError(404, ORDER_NOT_FOUND);
  return row.status === "pending" ? { status: "pending" } : toCustomerOrder(row);
}

/**
 * Whether an order's tickets can be added to a wallet: it's paid, its event
 * is still published, and it has tickets. The wallet pass routes serve
 * nothing else (./wallet.ts).
 */
export function walletEligible(lookup: CustomerOrderLookup): lookup is CustomerOrder {
  return lookup.status === "paid" && lookup.eventListed === true && lookup.tickets.length > 0;
}

/**
 * `order` with `wallet` (which wallets' passes are on, from the server's own
 * configuration: Deps.googleWallet / appleWallet) when its tickets can go in
 * a wallet (walletEligible); as it is otherwise. Every answer that's the
 * confirmation page's order (getOrderBySession, and an email change's,
 * ./order-email.ts) goes through it, so the page never loses its wallet
 * buttons, nor offers one the server would refuse.
 */
export async function withWallet(deps: Deps, order: CustomerOrder): Promise<CustomerOrder> {
  if (!walletEligible(order)) return order;
  return { ...order, wallet: { google: !!deps.googleWallet(), apple: !!(await deps.appleWallet()) } };
}

/**
 * GET /api/orders/by-session/[sessionId] — public. The unguessable order id
 * from the confirmation page's URL is the credential (guest checkout has no
 * account), so the response is only what that page shows (CustomerOrder),
 * never cached anywhere. A pending order reveals nothing but its status.
 * The paying browser (the order's token in `x-order-access`, from the
 * checkout's answer) also gets `emailChange`, and the full `email` until
 * the event ends; anyone
 * else gets the masked email only until the email is changed, and none after
 * (withOrderEmail, ../order-email-view.ts).
 * For an order whose tickets can go in a wallet, `wallet` says which
 * wallets' passes are on (withWallet). Ticket transfers: each ticket's
 * number, any offer in progress, the tickets sent on (no code), and what
 * this request may send or cancel (ticketPageOrder).
 */
export const getOrderBySession: Handler<{ sessionId: string }> = async (req, { sessionId }, deps) => {
  const lookup = await lookupCustomerOrder(deps.db, sessionId);
  if (lookup.status === "pending") return okPrivate(lookup);
  return okPrivate(await ticketPageOrder(req, deps, sessionId, lookup));
};

/**
 * `order` with `buyerName`, the name the buyer gave at checkout, for the
 * holder line on their own tickets: only for a paid order that has a name
 * and whose email support has never changed (any admin entry in
 * private.order_email_changes: the order may have gone to someone else, who
 * mustn't see the old buyer's name; a buyer's own change keeps it), and a
 * request that controls it (orderControl: the paying browser unless support
 * has changed the email, or a verified account with the order's email). The
 * paying browser loses it once the event has ended (as withOrderEmail,
 * ../order-email-view.ts, stops showing it the address: the token outlives
 * the event on a device that may not stay the buyer's); the account keeps
 * it, signed in on that browser too (accountControl). Never for the order's link alone, so it's never in what
 * lookupCustomerOrder returns (the wallet passes' source) or in
 * CUSTOMER_ORDER_SELECT. Left out when the order has no name (before names,
 * none given, or cleared by the withdrawal runbook). The order's facts are
 * read first, in one query (orderFacts), and handed to orderControl, so
 * control is worked out only for an order that may show a name, with no
 * second read; `control` is returned as worked out (undefined when it wasn't
 * needed), for withTicketTransfers. Before the change log's migration
 * (20261130000000_order_email_changes.sql) there's no name rather than a
 * failed page (changeLogMissing, as withOrderEmail).
 */
async function withBuyerName(
  req: Request,
  deps: Deps,
  orderId: string,
  order: CustomerOrder,
  control: OrderControl | null | undefined,
): Promise<{ order: CustomerOrder; control: OrderControl | null | undefined }> {
  if (order.status !== "paid") return { order, control };
  let facts: OrderFacts | null;
  try {
    facts = await orderFacts(deps, orderId);
  } catch (err) {
    // A deploy ahead of the change log's migration (as withOrderEmail): the page without the name, never a failed page.
    if (await changeLogMissing(deps.db, err)) return { order, control };
    throw err;
  }
  if (!facts || facts.status !== "paid" || !facts.buyerName || facts.changedBySupport) return { order, control };
  const controlled = control === undefined ? await orderControl(req, deps, orderId, facts) : control;
  if (!controlled) return { order, control: controlled };
  // After the event the paying browser's token alone no longer shows it; the buyer's account, signed in alongside, still does.
  const shown =
    controlled.kind === "account" || !facts.eventEnded || (await accountControl(req, deps, facts)) !== null;
  return { order: shown ? { ...order, buyerName: facts.buyerName } : order, control: controlled };
}

/**
 * A settled order as `req`'s ticket page shows it: the email as it may see it
 * (withOrderEmail), the buyer's name with control (withBuyerName), what it
 * may do with ticket transfers (withTicketTransfers, ../ticket-transfers.ts)
 * and the wallets (withWallet). Every answer that's the ticket page's order
 * goes through it (the GET, an email change's, a ticket send's and
 * cancel's), so they never differ. `control`: how the request controls the
 * order, when the caller has worked it out already (orderControl); otherwise
 * it's worked out at most once, when the name or ticket transfers need it, so
 * Supabase Auth isn't asked twice.
 */
export async function ticketPageOrder(
  req: Request,
  deps: Deps,
  orderId: string,
  lookup: CustomerOrder,
  control?: OrderControl | null,
): Promise<CustomerOrder> {
  const withEmail = await withOrderEmail(req, deps, orderId, lookup);
  const named = await withBuyerName(req, deps, orderId, withEmail, control);
  return withWallet(deps, await withTicketTransfers(req, deps, orderId, named.order, named.control));
}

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
  const rawBody = await req.text();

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
  if (
    event.type === "payment_intent.succeeded" ||
    event.type === "payment_intent.canceled" ||
    event.type === "payment_intent.payment_failed"
  ) {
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

/** A Checkout Session Stripe reports complete, for its order as it is now (the webhook, and findUnreportedPayment). */
async function handleCompleteSession(
  deps: Deps,
  order: OrderRecord,
  session: Stripe.Checkout.Session,
  eventId: string | undefined,
  request?: Stripe.RequestOptions,
) {
  // A redelivery after a refund attempt failed: try the refund again.
  if (order.status === "oversold_refund_required") {
    await refundOversoldOrder(deps, order.orderId, order.stripePaymentIntentId, eventId, request);
    return;
  }
  // A completed session can still be awaiting a delayed payment method.
  if (session.payment_status !== "paid") return;
  const paymentIntentId =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  // Paid for an order that had already failed (cancelled, expired or a checkout error): refund it.
  if (order.status === "failed") {
    await refundPaymentForFailedOrder(deps, order.orderId, paymentIntentId, eventId, request);
    return;
  }
  // Already handled (Stripe redelivers) — nothing left to do.
  if (order.status !== "pending") return;
  await settlePayment(deps, order, eventId, paymentIntentId, { amount: session.amount_total, currency: session.currency }, {
    // Our address wins: the one the buyer typed on our page was checked (format, typo list, DNS) and is what
    // Stripe's form was prefilled with (customer_email). Stripe's is used only when the order has none (an
    // older client that left the email to Stripe).
    buyerEmail: order.buyerEmail ? null : session.customer_details?.email,
    request,
  });
}

/** A payment found with no event: settled by `settle`, or left for a person (`review`: flagUnsettledPayment). */
export type UnreportedPayment =
  | { review: UnsettledReason; paymentIntentId: string | undefined }
  | { review?: undefined; settle: () => Promise<boolean> };

/**
 * A pending order's payment as Stripe has it, for one whose webhook never
 * settled it (./payment-recovery.ts): undefined unless Stripe reports it paid.
 * `settle` does what the webhook would have (the same functions, amount check
 * and idempotency keys), for the order as it is by then, so a webhook
 * arriving meanwhile changes nothing twice. But this is long after the
 * payment, and a session stays `paid`, a payment intent `succeeded`, whatever
 * happened to the money since. So its charge is read too, now and again
 * inside `settle` (an email may have been waited for in between):
 * - refunded, in part or in full: recorded first, as its lost charge.refunded
 *   would have been (recordPaymentRefund), so in full nothing is issued and
 *   in part the tickets are issued and flagged;
 * - otherwise, disputed, or for an event that has ended: `review`, for a
 *   person (flagUnsettledPayment), as is a charge that can't be read, a
 *   refund that couldn't be recorded or a session that doesn't name the order
 *   it's recorded on. Nothing is issued or refunded.
 * `settle` flags those itself, and says whether it settled the order.
 * `request` bounds each Stripe call.
 */
export async function findUnreportedPayment(
  deps: Deps,
  orderId: string,
  request: Stripe.RequestOptions,
): Promise<UnreportedPayment | undefined> {
  const found = await readPayment(deps, orderId, request);
  if (!found) return undefined;
  const reason = await reviewReason(deps, found);
  if (reason) return { review: reason, paymentIntentId: found.paymentIntentId };
  return {
    settle: async () => {
      const now = await readPayment(deps, orderId, request);
      if (!now) return false;
      let review = await reviewReason(deps, now);
      if (!review && now.charge && (now.charge.refunded || now.charge.amount_refunded > 0)) {
        const recorded = await recordPaymentRefund(deps, undefined, now.charge, request);
        // Held for the settlement below, or already on the order (its event got here first): nothing else is safe to settle.
        if (recorded === undefined || recorded === "not_found") review = "payment_unchecked";
      }
      if (review) {
        await flagUnsettledPayment(deps, orderId, now.paymentIntentId, review);
        return false;
      }
      await now.settle();
      return true;
    },
  };
}

/** A pending order's paid payment, read from Stripe: its charge, and how its event would settle it. */
interface ReadPayment {
  order: OrderRecord;
  paymentIntentId: string | undefined;
  /** Null when it can't be read, or can't be taken as this order's. */
  charge: Stripe.Charge | null;
  settle: () => Promise<void>;
}

async function readPayment(deps: Deps, orderId: string, request: Stripe.RequestOptions): Promise<ReadPayment | undefined> {
  const order = await findOrder(deps.db, orderId);
  const recorded = order?.stripeCheckoutSessionId;
  if (!order || order.status !== "pending" || !recorded) return undefined;
  const counts = (object: { livemode?: boolean }) =>
    webhookModeAction({ data: { object } }, deps.stripeKeyMode(), deps.testPaymentsAllowed()) === "ok";

  if (isPaymentIntentId(recorded)) {
    const intent = await deps.stripe().paymentIntents.retrieve(recorded, { expand: ["latest_charge"] }, request);
    if (intent.status !== "succeeded" || !counts(intent)) return undefined;
    const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
    // When it was paid, as the event would have said: a payment after the checkout closed is refunded, not fulfilled.
    const paidAt = charge?.created ?? intent.created;
    const settle = () => handlePaymentIntentEvent(deps, { created: paidAt }, "payment_intent.succeeded", intent, request);
    return { order, paymentIntentId: intent.id, charge, settle };
  }
  const session = await deps.stripe().checkout.sessions.retrieve(recorded, { expand: ["payment_intent.latest_charge"] }, request);
  if (session.status !== "complete" || session.payment_status !== "paid" || !counts(session)) return undefined;
  // Its event would settle the order it names, not this one, so its charge isn't taken as this order's: a person looks.
  const named = session.client_reference_id === order.orderId;
  const intent = named && typeof session.payment_intent === "object" ? session.payment_intent : null;
  return {
    order,
    paymentIntentId: expandableId(session.payment_intent),
    charge: typeof intent?.latest_charge === "object" ? intent.latest_charge : null,
    settle: async () => {
      const now = await findOrder(deps.db, orderId);
      if (now) await handleCompleteSession(deps, now, session, undefined, request);
    },
  };
}

/** Why a found payment needs a person before anything is done, by what its charge and event say now; undefined when it doesn't. */
async function reviewReason(deps: Deps, { order, charge }: ReadPayment): Promise<UnsettledReason | undefined> {
  if (!charge || typeof charge.refunded !== "boolean" || !Number.isSafeInteger(charge.amount_refunded)) return "payment_unchecked";
  // Refunded in full: only to be recorded, whatever else is true of it.
  if (charge.refunded || charge.amount_refunded >= order.totalCents) return undefined;
  if (charge.disputed) return "payment_disputed";
  const [event] = await deps.db.query<{ ended: boolean }>(`select ends_at <= now() as ended from public.events where id = $1`, [order.eventId]);
  return event?.ended ? "event_ended" : undefined;
}

/**
 * A pending order whose payment can no longer happen (its session expired, its async payment failed, or the
 * app's payment intent was cancelled): failed, and a seated order's holds go straight back (they'd also lapse on
 * their own). Changes nothing unless the order is still pending.
 */
async function failPendingOrder(deps: Deps, order: OrderRecord) {
  if (order.seatIds) {
    await deps.db.query(`select private.release_seat_holds($1)`, [order.orderId]);
  } else {
    await deps.db.query(`update public.orders set status = 'failed' where id = $1 and status = 'pending'`, [order.orderId]);
  }
}

/**
 * A pending order's payment that Stripe has (a paid session, or the app's succeeded payment intent): fulfilled
 * when it charged exactly the order's total in AUD, else failed and refunded in full (once, however often Stripe
 * redelivers: a redelivery takes the failed-order path). Free orders never reach here: they have no Stripe
 * payment, and their own paths fulfil them.
 */
async function settlePayment(
  deps: Deps,
  order: OrderRecord,
  eventId: string | undefined,
  paymentIntentId: string | undefined,
  charged: ChargedMoney,
  options: { buyerEmail: string | null | undefined; request?: Stripe.RequestOptions },
) {
  const mismatch = moneyMismatch(charged, order);
  if (mismatch) {
    const status = await failMismatchedOrder(deps, order, charged, paymentIntentId, eventId, mismatch);
    if (status === "failed") await refundPaymentForFailedOrder(deps, order.orderId, paymentIntentId, eventId, options.request);
    return;
  }
  const { status, alertQueued } = await fulfilOrder(deps.db, order, { buyerEmail: options.buyerEmail, paymentIntentId });
  // A partial refund recorded before the payment opened a payment exception and queued its alert.
  if (alertQueued) sendOpsAlertsSoon(deps);
  if (status === "paid") {
    // Queued (and the sale recorded for the host's email) in the same transaction; this is just the first try.
    sendOrderEmailsSoon(deps, order.orderId);
  } else if (status === "oversold_refund_required") {
    // Charged, but the last tickets went to someone else first.
    await refundOversoldOrder(deps, order.orderId, paymentIntentId, eventId, options.request);
  } else if (status === "refunded") {
    // Refunded in full in Stripe before this payment was recorded (or, for a redelivery, since): nothing to issue or refund.
    console.info(`Order ${orderReference(order.orderId)} is refunded in Stripe: nothing issued for this payment.`);
  }
  await closeUncheckedPayments(deps, order.orderId);
}

/**
 * `payment_intent.succeeded` / `payment_intent.canceled` /
 * `payment_intent.payment_failed`, for the native app's payment sheet
 * (`paymentUi: "payment_sheet"`, ../checkout-attempts.ts). Acted
 * on only when the payment intent is the very one recorded on the order its
 * `metadata.orderId` names (orders.stripe_checkout_session_id). The payment
 * intent behind each web Checkout Session (a transfer order's carries the same
 * metadata, and its order records the session's `cs_` id) is ignored: its
 * session's `checkout.session.*` events settle it. Then, as for a session:
 * - succeeded: a redelivery for an oversold order retries its refund; a
 *   payment for an order that already failed (cancelled, closed at its
 *   deadline, or failed on a money mismatch) is refunded in full; a pending
 *   order paid after its outer bound (appPaymentLatestMinutes: as late as a
 *   web Checkout Session could have been paid, by the event's own time) is
 *   failed (seats released) and refunded in full; any other pending order is
 *   fulfilled when `amount_received` and `currency` are its total in AUD
 *   (settlePayment), else failed and refunded. Anything else (paid,
 *   refunded) was handled already.
 * - canceled: a pending order is failed and its seats released (our own
 *   cancel has usually done that already).
 * - payment_failed (a decline): for a pending order only, counted against
 *   the order and the buyer's account (APP_DECLINE_LIMITS); over either, the
 *   checkout is closed (limitAppDeclines). Below them nothing changes:
 *   the buyer can try again in the same sheet, and a payment intent left
 *   payable is cancelled at the pay deadline (the payment page, Back, or the
 *   sweeper, which rechecks one it found `processing`: ./checkout-expiry.ts).
 * A payment intent naming one of our orders whose recorded id is none, or
 * another payment intent, isn't the order's: logged (by short reference),
 * and when it succeeded a `manual_refund_required` exception is raised
 * (raiseManualRefund, `unrecorded_payment_intent`): nothing is fulfilled or
 * refunded for it automatically; a decline on it counts for nothing.
 * Logged by short reference only.
 */
async function handlePaymentIntentEvent(
  deps: Deps,
  event: { id?: string; created: number },
  type: "payment_intent.succeeded" | "payment_intent.canceled" | "payment_intent.payment_failed",
  intent: Stripe.PaymentIntent,
  request?: Stripe.RequestOptions,
) {
  const eventId = event.id;
  const intentId = stripeId(intent.id);
  const orderId = intent.metadata?.orderId;
  if (!intentId || typeof orderId !== "string" || !ORDER_ID_PATTERN.test(orderId)) return;
  const order = await findOrder(deps.db, orderId);
  if (!order) return;
  if (order.stripeCheckoutSessionId !== intentId) {
    const recorded = order.stripeCheckoutSessionId;
    // A web Checkout Session's own payment intent (the order records the session): its session's events settle it.
    if (recorded && !isPaymentIntentId(recorded)) return;
    // A decline on a payment intent that isn't the order's: nothing to count, nothing to close.
    if (type === "payment_intent.payment_failed") return;
    // Our order, but not its payment intent: none recorded (its checkout never finished) or another one.
    const which = recorded ? "another payment intent is recorded on it" : "none is recorded on it";
    if (type === "payment_intent.succeeded") {
      await raiseManualRefund(
        deps,
        order.orderId,
        eventId,
        `A payment intent naming order ${orderReference(order.orderId)} succeeded, but ${which}: nothing issued or ` +
          "refunded automatically; refund it manually. See GET /api/admin/payment-exceptions.",
        { reason: "unrecorded_payment_intent", paymentIntentId: intentId },
      );
    } else {
      console.warn(`A payment intent naming order ${orderReference(order.orderId)} was cancelled, but ${which}: ignored.`);
    }
    return;
  }

  if (type === "payment_intent.canceled") {
    if (order.status === "pending") await failPendingOrder(deps, order);
    return;
  }
  // A decline: counted only while the order can still be paid (a closed or settled order's declines mean nothing).
  if (type === "payment_intent.payment_failed") {
    if (order.status === "pending") await countDeclineOnce(deps, eventId, () => limitAppDeclines(deps, order, intentId));
    return;
  }
  // A redelivery after a refund attempt failed: try the refund again.
  if (order.status === "oversold_refund_required") {
    await refundOversoldOrder(deps, order.orderId, order.stripePaymentIntentId ?? intentId, eventId, request);
    return;
  }
  // Paid for an order that had already failed (cancelled, closed at its deadline, or a money mismatch): refund it.
  if (order.status === "failed") {
    await refundPaymentForFailedOrder(deps, order.orderId, intentId, eventId, request);
    return;
  }
  // Already handled (Stripe redelivers): nothing left to do.
  if (order.status !== "pending") return;
  // Paid (by the event's own time, so a late redelivery is judged by when the payment happened) later than a web
  // Checkout Session could have been: our cancel never landed (Stripe unreachable at the deadline, no sweeper).
  // The same as a payment for a failed order: the order fails (seats released) and the payment is refunded in full.
  const paidAtMs = typeof event.created === "number" ? event.created * 1000 : Date.now();
  if (paidAtMs > Date.parse(order.createdAt) + appPaymentLatestMinutes(order) * 60_000) {
    console.warn(`Order ${orderReference(order.orderId)} was paid in the app after its checkout closed: failing the order.`);
    await failPendingOrder(deps, order);
    await refundPaymentForFailedOrder(deps, order.orderId, intentId, eventId, request);
    return;
  }
  // The order always has the buyer's email (the app must send it): nothing of Stripe's is used.
  await settlePayment(deps, order, eventId, intentId, { amount: intent.amount_received, currency: intent.currency }, {
    buyerEmail: null,
    request,
  });
}

/**
 * A declined payment's event, counted once however often Stripe delivers it (its event id, hashed, is claimed for a
 * day: a pending order's declines stop at its pay deadline, minutes away). Given back if counting it throws, so the
 * redelivery after our 500 counts. An event without an id is counted as it comes.
 */
const APP_DECLINE_EVENT: KeyedLimit = { bucket: "app_payment_decline_events", hits: 1, window: "1 day" };
async function countDeclineOnce(deps: Deps, eventId: string | undefined, count: () => Promise<void>): Promise<void> {
  if (!eventId) return count();
  const key = stripeEventKey(eventId);
  if (!(await takeKeyedLimit(deps.db, key, APP_DECLINE_EVENT))) return;
  try {
    await count();
  } catch (err) {
    await giveBackKeyedLimit(deps.db, key, APP_DECLINE_EVENT);
    throw err;
  }
}

/** One hit on a decline counter: whether this decline reaches the limit (the counter allows the ones before it). */
async function reachesDeclineLimit(db: Db, key: string, limit: DeclineLimit): Promise<boolean> {
  return !(await takeKeyedLimit(db, key, declineCounter(limit)));
}

/**
 * A declined payment on a pending app order's own payment intent
 * (handlePaymentIntentEvent): one hit on the platform's decline breaker, the
 * order's decline counter and its buyer's account's (APP_DECLINE_LIMITS; the
 * breaker only refuses new app checkouts, in requireAppBuyer, and warns ops
 * once per window); when the order's or the account's is reached, the
 * checkout is closed (closePendingCheckout, as Back does): the payment intent
 * is cancelled first, so it can't be confirmed again, then the order fails
 * and any seats it holds are released. The buyer's payment page then answers
 * `closed` and the app starts again. When Stripe refuses the cancel because
 * the payment is processing or succeeded, nothing is released: the webhook
 * settles it. When Stripe can't be asked or refuses for anything else (a
 * payment under way), it's logged and left: the pay deadline closes it.
 * Never throws for Stripe (the webhook answers 200 either way); logged by
 * short reference only, never the order id, payment intent or email.
 */
async function limitAppDeclines(deps: Deps, order: OrderRecord, intentId: string): Promise<void> {
  // The platform-wide breaker first: it needs no secret, so it counts even when the keyed limits can't.
  if (
    (await reachesDeclineLimit(deps.db, PLATFORM_KEY, APP_DECLINE_LIMITS.platform)) &&
    (await takeKeyedLimit(deps.db, PLATFORM_KEY, APP_BREAKER_LOG))
  ) {
    const { declines, window } = APP_DECLINE_LIMITS.platform;
    console.warn(
      `OPS: app payment breaker tripped: ${declines} declined app payments within ${window}. New app checkouts are ` +
        "sent to the web checkout (503) until the window ends. Possible card testing: check Stripe's declined payments.",
    );
  }
  const secret = rateLimitSecret(deps, "the app's decline limits were skipped");
  if (!secret) return;
  const reference = orderReference(order.orderId);
  const perOrder = await reachesDeclineLimit(deps.db, orderKey(order.orderId, secret), APP_DECLINE_LIMITS.perOrder);
  // An app order always has its buyer's (verified) email; an older one without could only be counted per order.
  const perAccount =
    !!order.buyerEmail &&
    (await reachesDeclineLimit(deps.db, accountKey(order.buyerEmail, secret), APP_DECLINE_LIMITS.perAccount));
  if (!perOrder && !perAccount) return;
  const which = perOrder ? "on the order" : "on the buyer's account";
  let closed: CheckoutClose;
  try {
    closed = await closePendingCheckout(deps, order.orderId, intentId);
  } catch (err) {
    console.warn(
      `Order ${reference}: too many declined payments in the app (${which}), but its checkout couldn't be closed ` +
        `(${stripeErrorLabel(err)}); its pay deadline closes it.`,
    );
    return;
  }
  if (closed.kind === "complete") {
    console.info(`Order ${reference}: too many declined payments in the app (${which}), but Stripe has a payment: left to the webhook.`);
    return;
  }
  console.warn(`Order ${reference}: too many declined payments in the app (${which}): checkout closed.`);
}

// ---------------------------------------------------------------------------
// Reserved seating (docs/architecture.md, "Reserved seating")
// ---------------------------------------------------------------------------

/**
 * Seat holds (decisions 1 and 5 of the owner's seating plan, private): SEAT_HOLD.holdMinutes
 * (20), five minutes past the checkout's pay deadline (CHECKOUT_PAY_MINUTES,
 * 15, which is what the buyer is told), when the seats are released anyway;
 * Stripe's own session expires at 31 minutes (its minimum is 30), an outer
 * bound only; per event,
 * 120 holds per 10 minutes (refused attempts don't count), and at most the
 * larger of 20 seats or 30% of its unblocked seats held at once.
 *
 * Per client (keyed on its IP address, lib/server/client-key.ts; a manager
 * decision): 20 hold attempts per event and 60 across all events per 10
 * minutes. Every attempt that reaches private.hold_seats counts, refused or
 * not. A buyer whose seats keep being taken retries a handful of times, so
 * 20 leaves plenty for them and for a few people on one connection (venue
 * wifi, a phone network's shared address), while one client can no longer
 * use up the event's 120 alone (it takes at least six). 60 bounds a client
 * working through many events.
 */
export const SEAT_HOLD_LIMITS = {
  hold: `${SEAT_HOLD.holdMinutes} minutes`,
  stripeSessionMinutes: STRIPE_MIN_SESSION_MINUTES + 1,
  attempts: { limit: 120, window: "10 minutes" },
  perClient: { event: 20, allEvents: 60, window: "10 minutes" },
  capMin: 20,
  capShare: 0.3,
} as const;

/**
 * The outer bound on paying for an app checkout (handlePaymentIntentEvent), in
 * minutes from its order's creation: the latest a web Checkout Session for the
 * same order could have been paid, since Stripe closes one at its own
 * `expires_at` (GA_CHECKOUT_SESSION_MINUTES, 33, for general admission;
 * SEAT_HOLD_LIMITS.stripeSessionMinutes, 31, seated). A payment intent never
 * expires, so a payment later than this (our cancel at the pay deadline never
 * landed) is failed and refunded rather than fulfilled. Past the pay deadline
 * (CHECKOUT_PAY_MINUTES) and up to this, a payment is fulfilled, as a session's
 * would be.
 */
export const APP_PAYMENT_LATEST_MINUTES = {
  generalAdmission: GA_CHECKOUT_SESSION_MINUTES,
  seated: SEAT_HOLD_LIMITS.stripeSessionMinutes,
} as const;

/** APP_PAYMENT_LATEST_MINUTES for this order: seated or general admission. */
function appPaymentLatestMinutes(order: OrderRecord): number {
  return order.seatIds ? APP_PAYMENT_LATEST_MINUTES.seated : APP_PAYMENT_LATEST_MINUTES.generalAdmission;
}

const SEATS_TAKEN = "Some seats were taken while you were choosing. Choose other seats, then press Checkout again.";
const SEAT_MAP_CHANGED = "The seat map has changed. Reload it and choose your seats again.";
const BUSY = "A lot of people are checking out for this event right now. Try again in a minute.";
const CLIENT_BUSY = "You've started a lot of checkouts in the last few minutes. Wait a few minutes, then try again.";

function seatError(status: number, message: string, field: string, details: SeatErrorDetails): HttpError {
  return new HttpError(status, message, { [field]: message }, { ...details });
}

/** A seated checkout's 429 (fieldErrors.seats, SeatErrorDetails), with Retry-After `retryAfterSeconds`. */
function seatLimitError(message: string, retryAfterSeconds: number, details: SeatErrorDetails): HttpError {
  return tooManyRequests(message, retryAfterSeconds, { seats: message }, { ...details });
}

/** A tier with seats is sold only by choosing seats: never as a quantity (400). */
function refuseSeatedLines(event: EventRecord, lineItems: OrderLineItem[]) {
  if (!event.seating) return;
  const seated = new Set(event.ticketTypes.filter((t) => t.seated).map((t) => t.id));
  const line = lineItems.find((l) => seated.has(l.ticketTypeId));
  if (line) fail({ lineItems: `"${line.ticketTypeName}" seats are chosen on the seat map.` });
}

interface ChosenSeat extends TicketSeat {
  id: string;
  ticketTypeId: string;
}

/** The seats' tiers as priced lines (prices from the database), in the event's tier order. */
function seatLines(event: EventRecord, seats: ChosenSeat[]): OrderLineItem[] {
  return event.ticketTypes.flatMap((tier) => {
    const quantity = seats.filter((seat) => seat.ticketTypeId === tier.id).length;
    return quantity > 0
      ? [{ ticketTypeId: tier.id, ticketTypeName: tier.name, unitPriceCents: tier.priceCents, feePolicy: tier.feePolicy, quantity }]
      : [];
  });
}

/**
 * POST …/checkout with `seats: {mapVersion, seatIds}` (and optional
 * `lineItems` for the event's general admission tiers, which don't count
 * towards the 10 seats). Prices come from each seat's tier.
 * - Paid: 503 without card payments (nothing written), then an attempt per
 *   Idempotency-Key (../checkout-attempts.ts: a repeat gets the same order,
 *   holds and payment page back, never a second hold), then one attempt
 *   against the client's own hold allowance (SEAT_HOLD_LIMITS.perClient,
 *   take_seat_hold_attempt, in begin_checkout_attempt), the pending order
 *   and its 20-minute holds in one step (private.hold_seats), then Stripe (an
 *   embedded session expiring 31 minutes after the order was made; a Stripe
 *   error, or no client secret, releases the holds; no answer from Stripe
 *   keeps them for a retry with the same key). 201 `{url, holdExpiresAt,
 *   orderId}`, `url` being the payment page.
 * - Free: a member's own verified email gets the seats at once; anyone else
 *   an emailed link, holding nothing until it's confirmed.
 * Optional `supportCents` as for general admission (createCheckout).
 * Refusals write nothing (only a hold counts towards the event's hold
 * attempts): 400 bad input; 409 `seats` taken or unknown (body `seatIds`),
 * `seatMapVersion` changed; 429 too many seats held or holds made for the
 * event, or too many attempts by this client (`client_rate_limited`; body
 * `seatIds`); the attempt's own answers as for general admission.
 */
async function createSeatedCheckout(
  req: Request,
  deps: Deps,
  event: EventRecord,
  body: Record<string, unknown>,
  key: string,
): Promise<Response> {
  const { db } = deps;
  if (!event.seating) fail({ seats: "This event doesn't have reserved seating." });
  // Promo codes don't work with reserved seating.
  if (parseCheckoutPromoCode(body.promoCode)) throw promoCodeInvalid();
  const { mapVersion, seatIds } = parseCheckoutSeats(body.seats);
  if (seatIds.length > MAX_SEATS_PER_ORDER) fail({ seats: `You can choose up to ${MAX_SEATS_PER_ORDER} seats.` });

  // General admission lines, if any (a seated tier here is a 400).
  const rawLines = body.lineItems;
  let gaLines: OrderLineItem[] = [];
  if (rawLines !== undefined && rawLines !== null && !(Array.isArray(rawLines) && rawLines.length === 0)) {
    gaLines = parseCheckoutLineItems(body, event.ticketTypes);
    refuseSeatedLines(event, gaLines);
  }

  if (mapVersion !== event.seating.version) {
    throw seatError(409, SEAT_MAP_CHANGED, "seatMapVersion", { code: "seat_map_changed" });
  }
  const trackingCode = parseTrackingCode(body.trackingCode);
  // Support Sheltüh: its form here; whether the order may carry it once it's priced (below).
  const supportCents = parseSupportCents(body.supportCents);
  const buyerName = parseBuyerName(body.buyerName);
  const paymentUi = parsePaymentUi(body.paymentUi);
  // The same key and basket again: the same order and holds, before the seat check (which would see them held).
  const fingerprint = checkoutFingerprint({
    kind: "seated",
    eventId: event.eventId,
    lines: gaLines,
    seats: { mapVersion, seatIds },
    buyerEmail: body.buyerEmail,
    trackingCode,
    supportCents,
    buyerName,
    paymentUi,
  });
  const client = requestClientKey(req, deps);
  // Card-testing protection for the app (requireAppBuyer): before any answer about an attempt (only paid checkouts
  // make one, so a free order's never asks) and, below, before a paid order is checked, written or sent to Stripe.
  let appBuyer: AppBuyer | null = null;
  const checkAppBuyer = async (): Promise<AppBuyer | null> => {
    if (paymentUi && !appBuyer) appBuyer = await requireAppBuyer(req, deps, parseBuyerEmail(body, false));
    return appBuyer;
  };
  const peeked = await peekCheckoutAttempt(db, key, fingerprint, client.key);
  if (peeked) await checkAppBuyer();
  const settled = peeked && (await answerFromAttempt(req, deps, event, peeked, { key, fingerprint, client }));
  if (settled) return settled;

  // A retry's own earlier order may still hold these seats: not "taken" (begin_checkout_attempt reuses or releases it).
  const ownOrderId = peeked?.order_id ?? null;
  const seats = await db.query<ChosenSeat & { unavailable: boolean }>(
    `select s.id, s.ticket_type_id as "ticketTypeId", s.section_label as section, s.row_label as "row",
            s.seat_label as seat, s.kind,
            (s.blocked or s.sold_order_id is not null
              or (s.hold_order_id is not null and s.hold_order_id is distinct from $3 and s.hold_expires_at > now())) as unavailable
       from public.event_seats s
      where s.event_id = $1 and s.id = any($2::text[])
      order by s.position`,
    [event.eventId, seatIds, ownOrderId],
  );
  const found = new Set(seats.map((seat) => seat.id));
  const gone = [...seatIds.filter((id) => !found.has(id)), ...seats.filter((seat) => seat.unavailable).map((seat) => seat.id)].sort();
  if (gone.length > 0) {
    // A duplicate of a request that held these seats since our first look (a double click): its answer, not "taken".
    const now = await peekCheckoutAttempt(db, key, fingerprint, client.key);
    if (now) await checkAppBuyer();
    const answer = now && (await answerFromAttempt(req, deps, event, now, { key, fingerprint, client }));
    if (answer) return answer;
    throw seatError(409, SEATS_TAKEN, "seats", { code: "seats_unavailable", seatIds: gone });
  }

  const lineItems = [...seatLines(event, seats), ...gaLines];
  const totals = orderTotals(lineItems);
  const labels = seats.map(({ section, row, seat, kind }) => ({ section, row, seat, kind }));
  refuseSupportOnFreeOrder(supportCents, totals.subtotalCents);

  if (totals.totalCents === 0) {
    const buyerEmail = parseBuyerEmail(body, true);
    const attempt = hasIdempotencyKey(req) ? { key, fingerprint, client } : null;
    return orTwinsAnswer(req, deps, event, attempt, async () => {
      await checkBuyerEmail(req, deps, buyerEmail);
      await assertFreeTicketsPerOrder(deps, lineItems);
      await assertAvailable(db, event.eventId, lineItems);
      return refuseIfClosed(() =>
        createFreeOrder(req, deps, { event, lineItems, buyerEmail, buyerName, trackingCode, seats: { seatIds, labels }, attempt }),
      );
    });
  }

  const buyerEmail = parseBuyerEmail(body, false);
  if (paymentUi) requirePaymentSheetDetails(buyerEmail, buyerName);
  const buyer = await checkAppBuyer();
  if (buyer) await refuseLimitedAppBuyer(deps, buyer);
  await checkBuyerEmail(req, deps, buyerEmail);
  await assertFreeTicketsPerOrder(deps, lineItems);
  // The general admission lines' stock, net of other checkouts' holds (not this attempt's own earlier order's).
  try {
    await assertAvailable(db, event.eventId, lineItems, ownOrderId);
  } catch (err) {
    // As for the seats above: a duplicate of a request that has held these tickets since gets its answer.
    const now = err instanceof HttpError && err.statusCode === 409 ? await peekCheckoutAttempt(db, key, fingerprint, client.key) : undefined;
    const answer = now && (await answerFromAttempt(req, deps, event, now, { key, fingerprint, client }));
    if (answer) return answer;
    throw err;
  }
  const organiser = await findOrganiserById(db, event.organiserId);
  if (organiser && !organiser.ownerUserId) throw new HttpError(409, PLATFORM_PAID_CHECKOUT_REFUSED);
  if (!organiser?.stripeAccountId || !organiser.payoutsEnabled) {
    throw new HttpError(409, "This organiser hasn't finished setting up payouts yet — ticket sales aren't open.");
  }
  refuseWithoutCardPayments(deps);

  const holdSeats = async (orderId: string) => {
    const order = [
      orderId,
      event.eventId,
      event.organiserId,
      event.title,
      JSON.stringify(lineItems),
      totals.subtotalCents,
      totals.buyerFeeCents,
      totals.totalCents + supportCents,
      totals.applicationFeeCents,
      buyerEmail,
      trackingCode,
      mapVersion,
      seatIds,
      SEAT_HOLD_LIMITS.hold,
      SEAT_HOLD_LIMITS.attempts.limit,
      SEAT_HOLD_LIMITS.attempts.window,
      SEAT_HOLD_LIMITS.capMin,
      SEAT_HOLD_LIMITS.capShare,
      supportCents,
      buyerName,
    ];
    type Hold = {
      result: string;
      unavailable_seat_ids: string[] | null;
      ticket_type_id: string | null;
      tickets_held: boolean | null;
    };
    const [hold] = await refuseIfClosed(() =>
      orBeforeTicketHolds(
        db,
        // The general admission lines are held with the seats (true), within one client's limits.
        () =>
          db.query<Hold>(
            `select result, unavailable_seat_ids, ticket_type_id, tickets_held
               from private.hold_seats($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9, $10, $11, $12, $13::text[],
                                       $14::interval, $15, $16::interval, $17, $18, $19, $20, true, $21, $22::text::jsonb)`,
            [...order, client.key, holdLimits(deps)],
          ),
        // Before the migration: only the seats.
        () =>
          db.query<Hold>(
            `select result, unavailable_seat_ids, null as ticket_type_id, null as tickets_held
               from private.hold_seats($1, $2, $3, $4, $5::text::jsonb, $6, $7, $8, $9, $10, $11, $12, $13::text[],
                                       $14::interval, $15, $16::interval, $17, $18, $19, $20)`,
            order,
          ),
      ),
    );
    switch (hold.result) {
      case "held":
        // The seats are held either way; the general admission lines beside them may not be.
        if (hold.tickets_held === false) logUnheld(event.eventId, gaLines);
        return;
      case "tickets_sold_out":
      case "tickets_held":
        // A general admission line's stock moved since the early check: its wording, read again.
        throw await ticketsRefused(db, event.eventId, gaLines, hold.ticket_type_id);
      case "rate_limited":
        throw seatLimitError(BUSY, windowSeconds(SEAT_HOLD_LIMITS.attempts.window), { code: "rate_limited", seatIds });
      case "hold_cap":
        // Every hold counted now lapses within a hold's length (sooner if it's paid for or released).
        throw seatLimitError(BUSY, windowSeconds(SEAT_HOLD_LIMITS.hold), { code: "hold_cap", seatIds });
      case "seats_unavailable":
        throw seatError(409, SEATS_TAKEN, "seats", { code: "seats_unavailable", seatIds: hold.unavailable_seat_ids ?? seatIds });
      case "version":
      case "tier_mismatch":
        throw seatError(409, SEAT_MAP_CHANGED, "seatMapVersion", { code: "seat_map_changed" });
      case "not_on_sale":
        throw new HttpError(404, "This event isn't available for booking.");
      default:
        throw new Error(`Unexpected hold_seats result: ${hold.result}`);
    }
  };

  // The response's order id goes only to the client that made the order (as for general admission): the seat
  // page keeps it so Back from the payment page can release the seats at once.
  return runPaidCheckout(deps, {
    kind: "seated",
    event,
    key,
    fingerprint,
    client,
    clientLabels: { subject: "Seat hold", limit: "hold" },
    limits: {
      clientEvent: SEAT_HOLD_LIMITS.perClient.event,
      clientAll: SEAT_HOLD_LIMITS.perClient.allEvents,
      eventAlert: null,
      window: SEAT_HOLD_LIMITS.perClient.window,
      minute: null,
    },
    stripeAccountId: organiser.stripeAccountId,
    sessionSeconds: SEAT_HOLD_LIMITS.stripeSessionMinutes * 60,
    paymentUi,
    createOrder: (orderId) => countAppCheckout(deps, buyer, () => holdSeats(orderId)),
    afterOpen: async (orderId) => {
      recordOrderAccountSoon(deps, orderId, optionalCaller(req, deps));
      if (buyer) await closeOtherAppCheckouts(deps, buyer, orderId);
    },
    // Seated: only the per-client limit is taken before the hold (hold_seats refuses the event's itself).
    limitError: () =>
      seatLimitError(CLIENT_BUSY, windowSeconds(SEAT_HOLD_LIMITS.perClient.window), { code: "client_rate_limited", seatIds }),
  });
}

/** What Stripe said when asked to close a Checkout Session or payment intent (closeStripeSession). */
export type StripeSessionClose = { state: "expired" } | { state: "complete"; paid: boolean };

/**
 * Every Stripe call the buyer's own checkout requests make (the payment
 * page's GET …/payment, and the cancel route): at most 10 seconds each and
 * one network retry, so a slow Stripe can't hold a buyer's request open
 * (the routes' maxDuration is 60 seconds; closing a session is at most two
 * calls). The sweeper has its own, with no retry (./checkout-expiry.ts).
 */
export const BUYER_STRIPE_REQUEST = { timeout: 10_000, maxNetworkRetries: 1 } as const;

/**
 * Closes the Stripe object recorded on a card checkout's order
 * (orders.stripe_checkout_session_id), so it can't be paid any more:
 * `expired` (now, or it already was) or `complete` (Stripe already has the
 * payment; `paid` once it has cleared).
 * - A Checkout Session (the web's, `cs_…`) is expired. Stripe refuses to
 *   expire a session that isn't open, so on a refusal the session's status is
 *   read to tell which.
 * - A payment intent (the app's payment sheet, `pi_…`: isPaymentIntentId) is
 *   cancelled. Stripe refuses to cancel one that succeeded or is processing,
 *   so on a refusal it's read back: `canceled` is expired, `succeeded`
 *   complete and paid, `processing` complete and not yet paid.
 * Throws when Stripe can't be asked, says the object doesn't exist
 * (isStripeNotFound), or it's somehow still payable (e.g. a payment under
 * way): nothing may be released then. `options` bound both calls
 * (BUYER_STRIPE_REQUEST, or the sweeper's).
 */
export async function closeStripeSession(
  deps: Deps,
  sessionId: string,
  options: Stripe.RequestOptions,
): Promise<StripeSessionClose> {
  if (isPaymentIntentId(sessionId)) return closePaymentIntent(deps, sessionId, options);
  const sessions = deps.stripe().checkout.sessions;
  try {
    await sessions.expire(sessionId, {}, options);
    return { state: "expired" };
  } catch (err) {
    const session = await sessions.retrieve(sessionId, {}, options);
    if (session.status === "expired") return { state: "expired" };
    if (session.status === "complete") return { state: "complete", paid: session.payment_status === "paid" };
    throw err;
  }
}

/**
 * closeStripeSession for the app's payment intent: cancelled, or read back
 * when Stripe refuses. `processing` (complete, not yet paid) can still fail:
 * the sweeper rechecks it rather than leaving it to the webhook
 * (./checkout-expiry.ts), and the payment page and Back ask again on their
 * next call.
 */
async function closePaymentIntent(deps: Deps, intentId: string, options: Stripe.RequestOptions): Promise<StripeSessionClose> {
  const intents = deps.stripe().paymentIntents;
  try {
    await intents.cancel(intentId, { cancellation_reason: "abandoned" }, options);
    return { state: "expired" };
  } catch (err) {
    const intent = await intents.retrieve(intentId, {}, options);
    if (intent.status === "canceled") return { state: "expired" };
    if (intent.status === "succeeded") return { state: "complete", paid: true };
    if (intent.status === "processing") return { state: "complete", paid: false };
    throw err;
  }
}

/** What closing a pending card checkout came to (closePendingCheckout). */
type CheckoutClose =
  | { kind: "complete"; paid: boolean }
  | { kind: "released" }
  /** The order wasn't pending any more (paid, refunded, being refunded; or gone): nothing changed. */
  | { kind: "settled"; status: string };

/**
 * Closes a pending card checkout for good: Stripe's session or the app's
 * payment intent (if it has one) is closed first (closeStripeSession), so
 * nothing can be paid for seats that are no longer held, then the order is failed and a seated order's holds released
 * (private.release_seat_holds, which changes nothing unless the order is
 * still pending). A session Stripe reports complete is left alone: Stripe has
 * the payment and the webhook settles it. Shared by Back from the payment
 * page (cancelPendingOrder) and the pay deadline (getOrderPayment). Throws
 * when Stripe can't be asked (closeStripeSession): nothing is released then.
 */
async function closePendingCheckout(deps: Deps, orderId: string, sessionId: string | null): Promise<CheckoutClose> {
  if (sessionId) {
    const closed = await closeStripeSession(deps, sessionId, BUYER_STRIPE_REQUEST);
    if (closed.state === "complete") return { kind: "complete", paid: closed.paid };
  }
  const [released] = await deps.db.query<{ result: string }>(`select private.release_seat_holds($1) as result`, [orderId]);
  return released.result === "released" || released.result === "failed"
    ? { kind: "released" }
    : { kind: "settled", status: released.result };
}

/**
 * POST /api/orders/by-session/[sessionId]/cancel — public, the order id is
 * the credential (as for GET). The buyer left the payment page (Back to the
 * seat page, a hosted session's cancel_url from before embedded checkout, or
 * Back from the app's checkout): the Stripe session is expired (the app's
 * payment intent cancelled) first, so it can't be paid any more, then the
 * order is cancelled and its seats released.
 * CancelOrderResult: `released` (also when it already was), `paid`, or
 * `processing` (Stripe already has the payment). 404 unknown or not a card
 * checkout; 409 still being set up (try again). `private, no-store`.
 * The id (`ord_` + 32 hex: a UUIDv4, 122 random bits) only ever reaches the client
 * that made the order: the checkout's response, the payment page's URL and
 * Stripe's return URL. A paid order is never changed here, and the session
 * is expired before anything is released, so nothing can be paid for seats
 * that are no longer held (closePendingCheckout).
 */
export const cancelPendingOrder: Handler<{ sessionId: string }> = async (_req, { sessionId }, deps) => {
  if (!ORDER_ID_PATTERN.test(sessionId)) throw new HttpError(404, ORDER_NOT_FOUND);
  const [row] = await deps.db.query<{
    status: OrderStatus;
    stripe_checkout_session_id: string | null;
    free_link: boolean;
    event_title: string;
    event_slug: string | null;
  }>(
    `select o.status::text as status, o.stripe_checkout_session_id, o.confirmation_token_hash is not null as free_link,
            o.event_title, (select e.slug from public.events e where e.id = o.event_id) as event_slug
       from public.orders o where o.id = $1`,
    [sessionId],
  );
  // A guest's free booking isn't a card checkout: nothing to cancel here.
  if (!row || row.free_link) throw new HttpError(404, ORDER_NOT_FOUND);
  const answer = (status: CancelOrderResult["status"]) =>
    okPrivate({ status, eventTitle: row.event_title, ...(row.event_slug ? { eventSlug: row.event_slug } : {}) } satisfies CancelOrderResult);

  if (row.status === "paid") return answer("paid");
  if (row.status === "failed") return answer("released");
  if (row.status !== "pending") return answer("processing");
  if (!row.stripe_checkout_session_id) {
    throw new HttpError(409, "This checkout is still being set up. Try again in a moment.");
  }
  const recorded = row.stripe_checkout_session_id;
  // Stripe can't say whether the session is closed: a 503, nothing released.
  const closed = await readStripe(() => closePendingCheckout(deps, sessionId, recorded));
  if (closed.kind === "released") return answer("released");
  if (closed.kind === "settled" && closed.status === "paid") return answer("paid");
  return answer("processing");
};

/**
 * Whether an open checkout could still be fulfilled right now: every line's
 * tickets are left (beside other orders' live holds, unless this order's own
 * live hold covers the line, as private.fulfil_order_detailed counts them),
 * and (seated) none of its seats is sold, blocked, gone or held by another
 * order (private.unavailable_seats, as hold_seats checks).
 * Not binding (private.fulfil_order is), only so the payment page doesn't
 * offer a form whose payment would be refunded. Also reads the seats' labels
 * for the summary, and `ticketsHeld`: whether all the order's general
 * admission tickets are held for it (not when it went over a hold cap,
 * GA_HOLD_LIMITS, or an admin released the holds); undefined when it has none,
 * or on a database without the holds' migration.
 * One query: the order's ticket types (ticket_types_pkey) and seats
 * (event_seats_pkey), the held counts (ticket_holds_tier_idx) and its own
 * holds (ticket_holds_pkey).
 */
async function openOrderState(db: Db, orderId: string, eventId: string, lineItems: OrderLineItem[], seatIds: string[] | null) {
  const read = (own: string, held: string) =>
    db.query<{
      tiers: Record<string, { unsold: number; held: number; own: number | null; seated: boolean }> | null;
      seats: (TicketSeat & { ticketTypeId: string })[] | null;
      seats_unavailable: boolean;
    }>(
      `select (select json_object_agg(t.id, json_build_object(
                        'unsold', t.quantity_available - t.quantity_sold, 'seated', t.seated, 'own', ${own}, 'held', ${held}))
                 from public.ticket_types t
                where t.event_id = $1 and t.id = any($3::text[])) as tiers,
              (select json_agg(json_build_object('ticketTypeId', s.ticket_type_id, 'section', s.section_label,
                                                'row', s.row_label, 'seat', s.seat_label, 'kind', s.kind)
                               order by s.position)
                 from public.event_seats s
                where s.event_id = $1 and s.id = any($4::text[])) as seats,
              coalesce(cardinality(private.unavailable_seats($1, $4::text[], $2)) > 0, false) as seats_unavailable`,
      [eventId, orderId, lineItems.map((line) => line.ticketTypeId), seatIds ?? []],
    );
  const [row] = await orBeforeTicketHolds(
    db,
    () =>
      read(
        `coalesce((select h.people from private.ticket_holds h
                    where h.order_id = $2 and h.ticket_type_id = t.id and h.expires_at > now()), 0)`,
        "private.ticket_type_held(t.event_id, t.id, $2)",
      ),
    // Before the migration: nothing is held, and `own` says there's nothing to say about it.
    () => read("null", "0"),
  );
  let soldOut = seatIds !== null && row.seats_unavailable;
  let ticketsHeld: boolean | undefined;
  for (const line of lineItems) {
    const people = line.quantity * (line.admits ?? 1);
    const tier = row.tiers?.[line.ticketTypeId];
    const heldForIt = (tier?.own ?? 0) >= people;
    if (!tier || people > tier.unsold - (heldForIt ? 0 : tier.held)) soldOut = true;
    if (tier && !tier.seated && tier.own !== null) ticketsHeld = (ticketsHeld ?? true) && heldForIt;
  }
  return { soldOut, seats: row.seats ?? [], ticketsHeld };
}

/** An order the payment page answers `done` for: paid, refunded, or being refunded (Stripe isn't asked). */
const SETTLED_ORDER_STATUSES: ReadonlySet<string> = new Set(["paid", "refunded", "oversold_refund_required"]);

/** The payment page's lines: all-inclusive amounts from lib/fees.ts, whether each includes a fee, and each seated tier's seats. */
function paymentLines(lineItems: OrderLineItem[], seats: (TicketSeat & { ticketTypeId: string })[]): OrderPaymentLine[] {
  return lineItems.map((line) => {
    const lineSeats = seats
      .filter((seat) => seat.ticketTypeId === line.ticketTypeId)
      .map(({ section, row, seat, kind }) => ({ section, row, seat, kind }));
    const unit = calculateOrderSummary(line.unitPriceCents, 1, line.feePolicy);
    return {
      ticketTypeName: line.ticketTypeName,
      quantity: line.quantity,
      ...(line.admits !== undefined && line.admits > 1 ? { admits: line.admits } : {}),
      unitTotalCents: unit.totalCents,
      lineTotalCents: calculateOrderSummary(line.unitPriceCents, line.quantity, line.feePolicy).totalCents,
      // This line's own fee policy: a paid buyer-pays ticket (an organiser-absorbed or free one has none).
      buyerPaysFee: unit.buyerFeeCents > 0,
      ...(lineSeats.length > 0 ? { seats: lineSeats } : {}),
    };
  });
}

/** What the payment page, or Back from it, asks of Stripe: a 503 with a code when Stripe can't answer, logged without an id. */
async function readStripe<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (!stripeUnavailable(err)) throw err;
    console.warn(`Payment page: Stripe couldn't be asked about a checkout (${stripeErrorLabel(err)}).`);
    throw paymentProviderUnavailable();
  }
}

/**
 * GET /api/orders/by-session/[sessionId]/payment — public, the order id is
 * the credential (as for GET /orders/by-session/{id}). What the payment page
 * (/checkout/pay) needs to mount Stripe's embedded form, or the native app its
 * PaymentSheet, and the summary (OrderPaymentLookup). The order's recorded
 * Stripe object is a Checkout Session (`cs_…`, the web's) or a payment intent
 * (`pi_…`, the app's: isPaymentIntentId); each step below says where they
 * differ:
 * - malformed id: 404, no query. Then one hit on the client's allowance
 *   (CHECKOUT_RATE_LIMITS.paymentPerClient; 429 over it). Unknown, or a
 *   guest's free booking (not a card checkout): 404.
 * - `paid`, `refunded`, `oversold_refund_required`: `done`. `failed`:
 *   `closed` (reason `time_up` once its pay deadline has passed, else
 *   `ended`).
 * - The pay deadline (the order's creation plus CHECKOUT_PAY_MINUTES, by the
 *   database's clock) has passed and the order is still pending: it's closed
 *   for good here, as Back from the payment page does (closePendingCheckout):
 *   Stripe's session is expired, or the payment intent cancelled (one hit on
 *   the order's allowance first, 429 over it), then the order is failed and
 *   its seats released: `closed`, reason `time_up`. Stripe already holding
 *   the payment (the session is complete; the payment intent succeeded, or
 *   is processing) is `processing` and changes nothing (a processing payment
 *   intent is asked again on the next read, and by the sweeper). If Stripe
 *   can't be asked (or the session won't expire, the payment intent won't
 *   cancel with a payment under way, or either isn't found), it's `closed`
 *   with reason `unconfirmed`: the buyer may have paid in the last seconds,
 *   so the page never says they weren't charged; nothing is released, and
 *   the sweeper (./checkout-expiry.ts) tries again. Stripe calls here are
 *   bounded (BUYER_STRIPE_REQUEST).
 * - pending without its Stripe session or payment intent yet: 409 (as the
 *   cancel route).
 * - otherwise one hit on the order's allowance (paymentPerOrder; 429 over
 *   it), then Stripe is asked:
 *   - a session (`cs_…`): `complete` → `processing` (`delayed` while the
 *     payment hasn't cleared); `expired`, or past its own expiry → `closed`
 *     (`ended`); `open` → `open` with the client secret and `expiresAt` (the
 *     pay deadline, or Stripe's expiry if that were sooner);
 *   - a payment intent (`pi_…`): `succeeded` → `processing`; `processing` →
 *     `processing`, `delayed`; `canceled` → `closed` (`ended`);
 *     `requires_payment_method`, `requires_confirmation` or `requires_action`
 *     → `open` with its client secret, `expiresAt` = the pay deadline (it has
 *     no expiry of its own) and `paymentSheet: {publishableKey}`, the
 *     server's own key (503 when it has none matching its secret key);
 *   and `open` also carries `serverTime` and the
 *   summary, unless the event is no longer bookable (`closed`,
 *   `unavailable`: not published, so unpublished by its organiser or an
 *   admin, or its organiser suspended, which is what private.fulfil_order
 *   refuses; or ended, `ends_at <= now()` as for new orders), or the tickets
 *   or seats have gone to someone else since (`sold_out`, not binding:
 *   openOrderState).
 * Before the deadline it writes nothing but its rate-limit counters (the
 * webhook alone settles orders); 503 `payment_provider_unavailable` when
 * Stripe can't be asked. It never logs anything about the order or
 * the secret. `private, no-store`: the client secret is in it.
 */
export const getOrderPayment: Handler<{ sessionId: string }> = async (req, { sessionId }, deps) => {
  if (!ORDER_ID_PATTERN.test(sessionId)) throw new HttpError(404, ORDER_NOT_FOUND);
  const secret = rateLimitSecret(deps, "the payment page's rate limits were skipped");
  if (!(await takeClientLimit(req, deps, secret, CHECKOUT_RATE_LIMITS.paymentPerClient, "Payment page read"))) {
    throw tooManyRequests(PAYMENT_BUSY, windowSeconds(CHECKOUT_RATE_LIMITS.paymentPerClient.window));
  }
  // Taken just before `server_now` is read (by this process's clock): the answer's serverTime is moved on
  // by everything since, the query included (a slow Stripe call, a slow read), so the countdown never shows
  // time that's already gone. If anything it shows a little less.
  const sampledAt = Date.now();
  const [row] = await deps.db.query<{
    status: OrderStatus;
    stripe_checkout_session_id: string | null;
    free_link: boolean;
    event_id: string;
    event_title: string;
    line_items: OrderLineItem[];
    seat_ids: string[] | null;
    subtotal_cents: number;
    buyer_fee_cents: number;
    total_cents: number;
    support_cents: number;
    event_slug: string | null;
    event_status: string | null;
    event_ended: boolean | null;
    event_starts_at: string | Date | null;
    event_ends_at: string | Date | null;
    event_venue_name: string | null;
    event_suburb: string | null;
    event_state: string | null;
    event_time_zone: string | null;
    event_refund_policy: RefundPolicy | null;
    event_refund_days: number | null;
    pay_deadline: string | Date;
    pay_time_up: boolean;
    server_now: string | Date;
  }>(
    `select o.status::text as status, o.stripe_checkout_session_id, o.confirmation_token_hash is not null as free_link,
            o.event_id, o.event_title, o.line_items, o.seat_ids, o.subtotal_cents, o.buyer_fee_cents, o.total_cents,
            o.support_cents, e.slug as event_slug, e.status::text as event_status, e.ends_at <= now() as event_ended, e.starts_at as event_starts_at,
            e.ends_at as event_ends_at, e.venue_name as event_venue_name, e.suburb as event_suburb,
            e.state as event_state, e.time_zone as event_time_zone,
            e.refund_policy as event_refund_policy, e.refund_days as event_refund_days,
            o.created_at + make_interval(mins => $2::integer) as pay_deadline,
            o.created_at + make_interval(mins => $2::integer) <= now() as pay_time_up,
            now() as server_now
       from public.orders o
       left join public.events e on e.id = o.event_id
      where o.id = $1`,
    [sessionId, CHECKOUT_PAY_MINUTES],
  );
  // A guest's free booking isn't a card checkout: nothing to pay here.
  if (!row || row.free_link) throw new HttpError(404, ORDER_NOT_FOUND);
  const answer = (lookup: OrderPaymentLookup) => okPrivate(lookup);
  const seated = row.seat_ids !== null;
  const context = { eventTitle: row.event_title, ...(row.event_slug ? { eventSlug: row.event_slug } : {}), seated };
  const closed = (reason: CheckoutClosedReason) => answer({ status: "closed", reason, ...context });

  if (SETTLED_ORDER_STATUSES.has(row.status)) return answer({ status: "done" });
  if (row.status === "failed") return closed(row.pay_time_up ? "time_up" : "ended");
  // Time's up (by the database's clock, as the sweeper judges it): closed for good, whatever Stripe's own expiry says.
  if (row.pay_time_up) {
    // Stripe is asked (to expire the session) only when there is one: at most so many a minute per order.
    if (
      row.stripe_checkout_session_id &&
      secret &&
      !(await takeKeyedLimit(deps.db, orderKey(sessionId, secret), CHECKOUT_RATE_LIMITS.paymentPerOrder))
    ) {
      throw new HttpError(429, PAYMENT_BUSY);
    }
    let result: CheckoutClose;
    try {
      // No session (a checkout that failed to make one and was kept for a retry): nothing to expire, just released.
      result = await closePendingCheckout(deps, sessionId, row.stripe_checkout_session_id);
    } catch (err) {
      // We couldn't learn from Stripe whether the buyer paid in the last seconds (Stripe unreachable, the session
      // still open with a payment under way, or not found): never "you haven't been charged". Nothing was
      // released; the sweeper tries again, and the webhook settles a payment. No order or session id logged.
      console.warn(`Payment page: couldn't close a checkout past its pay deadline (${stripeErrorLabel(err)}); the sweeper will retry.`);
      return closed("unconfirmed");
    }
    if (result.kind === "complete") return answer({ status: "processing", delayed: !result.paid });
    // Settled meanwhile (the webhook won the race): paid, refunded or being refunded.
    if (result.kind === "settled" && SETTLED_ORDER_STATUSES.has(result.status)) return answer({ status: "done" });
    return closed("time_up");
  }
  if (!row.stripe_checkout_session_id) {
    throw new HttpError(409, "This checkout is still being set up. Try again in a moment.");
  }

  // Every answer from here asks Stripe: at most so many a minute per order, from any number of clients.
  if (secret && !(await takeKeyedLimit(deps.db, orderKey(sessionId, secret), CHECKOUT_RATE_LIMITS.paymentPerOrder))) {
    throw tooManyRequests(PAYMENT_BUSY, windowSeconds(CHECKOUT_RATE_LIMITS.paymentPerOrder.window));
  }
  // No form for an event that's gone or over. Not binding (a payment already
  // under way is still settled by the webhook: refunded if unpublished,
  // honoured if ended, as private.fulfil_order decides), only so nobody is
  // offered tickets they can't use.
  const unbookable = row.event_status !== "published" || row.event_ended !== false;
  let clientSecret: string;
  /** When Stripe itself stops taking the payment (ms); null for the app's payment intent, which never expires. */
  let stripeExpiresAtMs: number | null;
  let paymentSheet: OrderPaymentSheet | undefined;
  if (isPaymentIntentId(row.stripe_checkout_session_id)) {
    // The native app's payment sheet (paymentUi "payment_sheet", ../checkout-attempts.ts).
    const intentId = row.stripe_checkout_session_id;
    const intent = await readStripe(() => deps.stripe().paymentIntents.retrieve(intentId, {}, BUYER_STRIPE_REQUEST));
    if (intent.status === "succeeded") return answer({ status: "processing", delayed: false });
    if (intent.status === "processing") return answer({ status: "processing", delayed: true });
    if (intent.status === "canceled") return closed("ended");
    // requires_payment_method, requires_confirmation or requires_action (3D Secure under way): it can still be paid.
    if (unbookable) return closed("unavailable");
    if (!intent.client_secret) throw new Error("Stripe returned a payable payment intent without a client secret.");
    // The server's own key, of the payment intent's mode: the app never has one built in, so test and live can't mix.
    const publishableKey = deps.stripePublishableKey();
    if (!publishableKey) throw new HttpError(503, CARD_PAYMENTS_OFF);
    clientSecret = intent.client_secret;
    stripeExpiresAtMs = null;
    paymentSheet = { publishableKey };
  } else {
    const recorded = row.stripe_checkout_session_id;
    const session = await readStripe(() => deps.stripe().checkout.sessions.retrieve(recorded, {}, BUYER_STRIPE_REQUEST));
    if (session.status === "complete") return answer({ status: "processing", delayed: session.payment_status !== "paid" });
    // Past its expiry, it can't be paid even if Stripe hasn't closed it yet.
    if (session.status !== "open" || session.expires_at * 1000 <= Date.now()) return closed("ended");
    if (unbookable) return closed("unavailable");
    if (!session.client_secret) throw new Error("Stripe returned an open Checkout Session without a client secret.");
    clientSecret = session.client_secret;
    stripeExpiresAtMs = session.expires_at * 1000;
  }

  const state = await openOrderState(deps.db, sessionId, row.event_id, row.line_items, row.seat_ids);
  if (state.soldOut) return answer({ status: "sold_out", ...context });
  // The pay deadline, or Stripe's own expiry if that were ever sooner: the form can't be paid past either.
  const payDeadlineMs = new Date(row.pay_deadline).getTime();
  const promoCode = promoCodeOf(row.line_items);
  const expiresAtMs = stripeExpiresAtMs === null ? payDeadlineMs : Math.min(payDeadlineMs, stripeExpiresAtMs);
  // The event is published (checked above), so its date and venue are public.
  return answer({
    status: "open",
    clientSecret,
    expiresAt: new Date(expiresAtMs).toISOString(),
    // The database's clock, which judges the deadline: a countdown can allow for a client clock that's off.
    serverTime: new Date(new Date(row.server_now).getTime() + (Date.now() - sampledAt)).toISOString(),
    eventTitle: row.event_title,
    ...(row.event_slug ? { eventSlug: row.event_slug } : {}),
    ...(row.event_starts_at ? { eventStartsAt: new Date(row.event_starts_at).toISOString() } : {}),
    ...(row.event_ends_at ? { eventEndsAt: new Date(row.event_ends_at).toISOString() } : {}),
    // The zone (and state, for its label) to show the times in.
    ...(row.event_starts_at ? eventPlaceOf(row) : {}),
    ...(row.event_venue_name ? { venueName: row.event_venue_name } : {}),
    ...(row.event_suburb ? { suburb: row.event_suburb } : {}),
    seated,
    // Whether its general admission tickets are held for it: absent when it has none (or nothing holds tickets yet).
    ...(state.ticketsHeld !== undefined ? { ticketsHeld: state.ticketsHeld } : {}),
    // The policy the buyer is paying under: it can't be tightened once this order's session is recorded
    // (private.event_has_payable_orders), and this answer needs that session.
    ...(row.event_refund_policy ? { refundPolicy: row.event_refund_policy } : {}),
    ...(row.event_refund_policy === "days_before" && row.event_refund_days !== null
      ? { refundDays: row.event_refund_days }
      : {}),
    lines: paymentLines(row.line_items, state.seats),
    subtotalCents: row.subtotal_cents,
    buyerFeeCents: row.buyer_fee_cents,
    // Support Sheltüh, only when there is some; totalCents includes it (what Stripe's form charges).
    ...(row.support_cents > 0 ? { supportCents: row.support_cents } : {}),
    ...(promoCode ? { promoCode } : {}),
    totalCents: row.total_cents,
    ...(paymentSheet ? { paymentSheet } : {}),
  });
};
