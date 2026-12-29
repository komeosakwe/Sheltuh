import { calculateOrderSummary } from "@/lib/fees";
import type { RefundPolicy } from "@/lib/refund-policy";
import { type Db } from "../../db";
import { CHECKOUT_PAY_MINUTES } from "@/lib/api/types";
import { isPaymentIntentId, stripeErrorLabel } from "../../checkout-attempts";
import { orderKey } from "../../client-key";
import { rateLimitSecretOf, takeKeyedLimit, takeRequiredClientLimit } from "../../client-limits";
import { HttpError, okPrivate, tooManyRequests, windowSeconds } from "../../http";
import { promoCodeOf } from "../../promo-codes";
import { ORDER_ID_PATTERN } from "../../order-reference";
import { eventPlaceOf } from "../../records";
import type { Handler } from "../../route";
import { orBeforeTicketHolds } from "../../ticket-holds";
import type {
  CheckoutClosedReason,
  OrderLineItem,
  OrderPaymentLine,
  OrderPaymentLookup,
  OrderPaymentSheet,
  OrderStatus,
  TicketSeat,
} from "../../types";
import { CHECKOUT_RATE_LIMITS } from "./checkout-limits";
import { CARD_PAYMENTS_OFF, PAYMENT_BUSY } from "./checkout-shared";
import { BUYER_STRIPE_REQUEST, type CheckoutClose, closePendingCheckout, readStripe } from "./close-checkout";
import { ORDER_NOT_FOUND } from "./lookups";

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

/**
 * GET /api/orders/by-session/[sessionId]/payment — public, the order id is
 * the credential (as for GET /orders/by-session/{id}). What the payment page
 * (/checkout/pay) needs to mount Stripe's embedded form, or the native app its
 * PaymentSheet, and the summary (OrderPaymentLookup). The order's recorded
 * Stripe object is a Checkout Session (`cs_…`, the web's) or a payment intent
 * (`pi_…`, the app's: isPaymentIntentId); each step below says where they
 * differ:
 * - malformed id: 404, no query. Then one hit on the client's allowance
 *   (CHECKOUT_RATE_LIMITS.paymentPerClient; 429 over it; 503
 *   `client_limits_unavailable` when it can't be applied: no secret or no
 *   client IP, ../../client-limits.ts requiredClientKey). Unknown, or a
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
  // Refused (503) when the per-client limit can't be applied (no secret or no client IP): it hands out a client secret.
  const secret = rateLimitSecretOf(deps);
  if (!(await takeRequiredClientLimit(req, deps, secret, CHECKOUT_RATE_LIMITS.paymentPerClient, "A payment page read"))) {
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
