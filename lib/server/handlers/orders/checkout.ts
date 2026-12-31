import {
  CHECKOUT_LIMITS,
  checkoutFingerprint,
  hasIdempotencyKey,
  idempotencyKey,
  peekCheckoutAttempt,
  requestClientKey,
  runPaidCheckout,
} from "../../checkout-attempts";
import { HttpError, readJson, tooManyRequests, windowSeconds } from "../../http";
import {
  parseBuyerName,
  parseCheckoutLineItems,
  parsePaymentUi,
  parseSupportCents,
  refuseSupportOnFreeOrder,
  requirePaymentSheetDetails,
} from "../../order-input";
import {
  applyPromoCode,
  clientHoldsItsShare,
  countWrongCode,
  findPromoCode,
  parseCheckoutPromoCode,
  promoCodeBusy,
  promoCodeInvalid,
  refuseFreeBesidePaid,
  takePromoCodeTry,
} from "../../promo-codes";
import type { Handler } from "../../route";
import { orBeforeTicketHolds } from "../../ticket-holds";
import { parseTrackingCode } from "../../tracking-codes";
import { findEventById, refuseEndedEvent } from "../event-queries";
import { recordOrderAccountSoon } from "../../order-account";
import { answerFromAttempt, assertFreeTicketsPerOrder, createFreeOrder, optionalCaller, orTwinsAnswer } from "../free-orders";
import { findOrganiserById } from "../organiser-guard";
import { type AppBuyer, closeOtherAppCheckouts, countAppCheckout, refuseLimitedAppBuyer, requireAppBuyer } from "./app-checkout";
import { assertAvailable, orderTotals, ticketsRefused } from "./availability";
import { CHECKOUT_RATE_LIMITS, GA_CHECKOUT_SESSION_MINUTES, GA_HOLD_LIMITS, holdLimits } from "./checkout-limits";
import {
  checkBuyerEmail,
  CHECKOUTS_BUSY,
  CLIENT_BUSY,
  EXTERNAL_CHECKOUT_REFUSED,
  logUnheld,
  parseBuyerEmail,
  PLATFORM_PAID_CHECKOUT_REFUSED,
  refuseIfClosed,
  refuseWithoutCardPayments,
} from "./checkout-shared";
import { createSeatedCheckout, refuseSeatedLines } from "./seated-checkout";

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
