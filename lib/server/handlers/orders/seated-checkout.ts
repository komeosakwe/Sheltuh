import type { Deps } from "../../deps";
import { MAX_SEATS_PER_ORDER } from "@/lib/seating/template";
import { checkoutFingerprint, hasIdempotencyKey, peekCheckoutAttempt, requestClientKey, runPaidCheckout } from "../../checkout-attempts";
import { HttpError, tooManyRequests, windowSeconds } from "../../http";
import {
  parseBuyerName,
  parseCheckoutLineItems,
  parsePaymentUi,
  parseSupportCents,
  refuseSupportOnFreeOrder,
  requirePaymentSheetDetails,
} from "../../order-input";
import { parseCheckoutPromoCode, promoCodeInvalid } from "../../promo-codes";
import { parseCheckoutSeats } from "../../seat-map-input";
import { orBeforeTicketHolds } from "../../ticket-holds";
import { parseTrackingCode } from "../../tracking-codes";
import type { EventRecord, OrderLineItem, SeatErrorDetails, TicketSeat } from "../../types";
import { fail } from "../../validation";
import { recordOrderAccountSoon } from "../../order-account";
import { answerFromAttempt, assertFreeTicketsPerOrder, createFreeOrder, optionalCaller, orTwinsAnswer } from "../free-orders";
import { findOrganiserById } from "../organiser-guard";
import { type AppBuyer, closeOtherAppCheckouts, countAppCheckout, refuseLimitedAppBuyer, requireAppBuyer } from "./app-checkout";
import { assertAvailable, orderTotals, ticketsRefused } from "./availability";
import { holdLimits, SEAT_HOLD_LIMITS } from "./checkout-limits";
import {
  checkBuyerEmail,
  CLIENT_BUSY,
  logUnheld,
  parseBuyerEmail,
  PLATFORM_PAID_CHECKOUT_REFUSED,
  refuseIfClosed,
  refuseWithoutCardPayments,
} from "./checkout-shared";

// ---------------------------------------------------------------------------
// Reserved seating (docs/architecture.md, "Reserved seating")
// ---------------------------------------------------------------------------

const SEATS_TAKEN = "Some seats were taken while you were choosing. Choose other seats, then press Checkout again.";
const SEAT_MAP_CHANGED = "The seat map has changed. Reload it and choose your seats again.";
const BUSY = "A lot of people are checking out for this event right now. Try again in a minute.";

function seatError(status: number, message: string, field: string, details: SeatErrorDetails): HttpError {
  return new HttpError(status, message, { [field]: message }, { ...details });
}

/** A seated checkout's 429 (fieldErrors.seats, SeatErrorDetails), with Retry-After `retryAfterSeconds`. */
function seatLimitError(message: string, retryAfterSeconds: number, details: SeatErrorDetails): HttpError {
  return tooManyRequests(message, retryAfterSeconds, { seats: message }, { ...details });
}

/** A tier with seats is sold only by choosing seats: never as a quantity (400). */
export function refuseSeatedLines(event: EventRecord, lineItems: OrderLineItem[]) {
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
export async function createSeatedCheckout(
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
