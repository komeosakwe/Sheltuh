import { calculateBookingFeeCents, calculateOrderSummary } from "@/lib/fees";
import { type Db } from "../../db";
import { remainingShownAtMost } from "@/lib/api/public-events";
import { HttpError } from "../../http";
import { orBeforeTicketHolds, TICKETS_HELD_CODE } from "../../ticket-holds";
import type { OrderLineItem } from "../../types";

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

/** The error code of a 409 for a ticket type that isn't on sale yet (sequential release). */
export const TICKET_LOCKED_CODE = "ticket_locked";

export const TICKET_NOT_ON_SALE = "A ticket in your order isn't on sale yet. Reload and choose again.";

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
export async function assertAvailable(db: Db, eventId: string, lineItems: OrderLineItem[], exceptOrderId: string | null = null) {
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
export async function ticketsRefused(db: Db, eventId: string, lineItems: OrderLineItem[], ticketTypeId: string | null): Promise<HttpError> {
  try {
    await assertAvailable(db, eventId, lineItems);
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  const line = lineItems.find((l) => l.ticketTypeId === ticketTypeId) ?? lineItems[0];
  return ticketsHeld(line, 0, 0);
}
