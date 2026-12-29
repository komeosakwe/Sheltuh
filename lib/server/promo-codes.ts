import type { TicketTypeInput } from "@/lib/api/types";
import { normalisePromoCode, PROMO_CODE_INVALID, promoPriceCents, type PromoDiscount } from "@/lib/promo-codes";
import { admitsOf } from "@/lib/ticket-groups";
import {
  giveBackOneHit,
  type KeyedLimit,
  rateLimitSecretOf,
  requiredClientKey,
  takeKeyedLimit,
  takeRequiredClientLimit,
} from "./client-limits";
import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";
import { HttpError, type RateWindow, tooManyRequests, windowSeconds } from "./http";
import { raiseOpsNotice } from "./ops-notice";
import type { EventRecord, OrderLineItem } from "./types";
import { fail } from "./validation";

/**
 * Promo codes on the buyer's side (docs/architecture.md, "Promo codes"): the
 * checkout's (./handlers/orders.ts) and the lookup's (./handlers/promo-codes.ts)
 * shared parts. The price maths is lib/promo-codes.ts. A code is never logged.
 */

/**
 * Wrong tries of a code per client (its keyed IP address), lookups and
 * checkouts together: what bounds guessing. Every try takes a hit before the
 * code is looked at, so tries at once can't get past it, and a code that can
 * be used gives its own hit back, so buyers sharing one address don't use the
 * limit up. Without a client IP or the secret it can't be applied, so a try
 * is refused (503 `client_limits_unavailable`, ./client-limits.ts
 * requiredClientKey), as paid checkout is. A booking without a code never
 * takes it.
 */
export const PROMO_CODE_LIMIT = { bucket: "promo_codes", hits: 60, window: "10 minutes" } as const satisfies KeyedLimit;

/** Every lookup per client, right or wrong: only so that they aren't unlimited. Many buyers can share one address. */
export const PROMO_LOOKUP_LIMIT = { bucket: "promo_code_lookups", hits: 600, window: "10 minutes" } as const satisfies KeyedLimit;

/**
 * Wrong codes for one event, from every client together, before the admins are
 * told. It never refuses anyone (as CHECKOUT_LIMITS.perEventAlert,
 * ./checkout-attempts.ts): as a limit, a few addresses could use it up and
 * block real buyers.
 */
export const WRONG_CODE_ALERT = { perEvent: 300, window: "10 minutes", emailEvery: "1 hour" } as const;

const TOO_MANY_TRIES = "Too many tries. Wait a few minutes, then try again.";

function tooManyTries(window: RateWindow): HttpError {
  return tooManyRequests(TOO_MANY_TRIES, windowSeconds(window), undefined, { code: "client_rate_limited" });
}

/**
 * One lookup: 429 `client_rate_limited` over PROMO_LOOKUP_LIMIT; 503
 * `client_limits_unavailable` when it can't be applied (requiredClientKey).
 */
export async function takePromoLookup(req: Request, deps: Deps): Promise<void> {
  const secret = rateLimitSecretOf(deps);
  if (!(await takeRequiredClientLimit(req, deps, secret, PROMO_LOOKUP_LIMIT, "A promo code lookup"))) {
    throw tooManyTries(PROMO_LOOKUP_LIMIT.window);
  }
}

/**
 * Counts a wrong code for the event, after the response, and tells the admins
 * once there are more than WRONG_CODE_ALERT in its window. Never the code, nor
 * who tried it.
 */
export function countWrongCode(deps: Deps, event: Pick<EventRecord, "eventId" | "title">): void {
  deps.defer(async () => {
    try {
      const take = async (bucket: string, hits: number) => {
        const [row] = await deps.db.query<{ ok: boolean }>(
          `select private.take_event_rate_limit($1, $2, $3, $4::interval) as ok`,
          [event.eventId, bucket, hits, WRONG_CODE_ALERT.window],
        );
        return row.ok;
      };
      // Over the threshold, only the first one in the window says so.
      if ((await take("promo_code_wrong", WRONG_CODE_ALERT.perEvent)) || !(await take("promo_code_alert", 1))) return;
      await raiseOpsNotice(deps, `promo-codes:${event.eventId}`, WRONG_CODE_ALERT.emailEvery, {
        title: "A lot of wrong promo codes for one event",
        lead: `More than ${WRONG_CODE_ALERT.perEvent} promo codes that don't work were tried for one event in ${WRONG_CODE_ALERT.window}.`,
        facts: [`Event: ${event.title}`, `Event id: ${event.eventId}`, "Not affected: checkout, and codes that work"],
        todo: [
          "It may be someone guessing codes, or a code that was shared with a typo or after it ended. Nobody is blocked by this alert.",
          "Ask the event's organiser whether a code was shared. If it wasn't, they can turn off short or easily guessed codes.",
        ],
        raisedAt: new Date(),
      });
    } catch (err) {
      console.error(`Wrong promo codes couldn't be counted (${pgErrorCode(err) ?? "unknown"}).`);
    }
  });
}

/**
 * One try of a code: 429 `client_rate_limited` over PROMO_CODE_LIMIT; 503
 * `client_limits_unavailable` when it can't be applied (requiredClientKey).
 * Returns what to call once the code turns out to be usable, to give this try
 * back.
 */
export async function takePromoCodeTry(req: Request, deps: Deps): Promise<() => Promise<void>> {
  const key = requiredClientKey(req, rateLimitSecretOf(deps), "A promo code try");
  if (await takeKeyedLimit(deps.db, key, PROMO_CODE_LIMIT)) {
    return async () => {
      try {
        await giveBackOneHit(deps.db, key, PROMO_CODE_LIMIT);
      } catch (err) {
        // The buyer's code is good: not worth failing them for. The hit goes with its window.
        console.error(`A promo code try couldn't be given back (${pgErrorCode(err) ?? "unknown"}).`);
      }
    };
  }
  throw tooManyTries(PROMO_CODE_LIMIT.window);
}

/** The one answer for every code that can't be used, so it never says whether a code exists. */
export function promoCodeInvalid(): HttpError {
  return new HttpError(409, PROMO_CODE_INVALID, { promoCode: PROMO_CODE_INVALID }, { code: "promo_code_invalid" });
}

/**
 * A code that makes some of the tickets free while others still have to be
 * paid for. Free tickets are limited per person only in orders that are free
 * as a whole (assertFreeTicketsPerOrder, ./handlers/free-orders.ts), so such
 * an order would get past that. 400: the basket has to change.
 */
export function refuseFreeBesidePaid(lineItems: OrderLineItem[], totalCents: number): void {
  if (totalCents === 0 || !lineItems.some((line) => line.promo && line.unitPriceCents === 0)) return;
  const message = "This code makes some of these tickets free. Book the free tickets on their own.";
  throw new HttpError(400, message, { promoCode: message }, { code: "promo_code_free_tickets_alone" });
}

/** The code of the two refusals that a wait can lift: the code itself is good. */
const PROMO_CODE_BUSY_CODE = "promo_code_busy";

/**
 * This client's unpaid checkouts already hold as many of a limited code's
 * uses as one client can (the orders_promo_code trigger): they come back as
 * those are paid, cancelled or closed.
 */
export function promoCodeBusy(): HttpError {
  const message =
    "Too many unpaid checkouts from this connection are using this code. Finish one, or try again in a few minutes.";
  return new HttpError(409, message, { promoCode: message }, { code: PROMO_CODE_BUSY_CODE });
}

/** A guest's link while its code has no use left: the booking is kept, as a use may come back. */
export function promoCodeBusyAtConfirm(): HttpError {
  return new HttpError(
    409,
    "This promo code has no uses left right now, so nothing was booked. You can try this link again later.",
    undefined,
    { code: PROMO_CODE_BUSY_CODE },
  );
}

/**
 * A checkout's optional `promoCode`: null for none (left out, null or blank);
 * 400 if it isn't a string. One that can't be a code at all is returned as
 * typed: it's part of the attempt's fingerprint, and findPromoCode refuses it
 * like any other.
 */
export function parseCheckoutPromoCode(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail({ promoCode: "Enter a code." });
  return normalisePromoCode(value) ?? (value.trim() || null);
}

/** A code that can be used now. */
export interface UsablePromoCode extends PromoDiscount {
  codeId: string;
  code: string;
  /** Null: every paid ticket type. */
  ticketTypeIds: string[] | null;
}

/**
 * The event's code, if it can be used now (private.promo_code_state), leaving
 * `ownOrderId` (a retried checkout's own order) out of its uses. Not binding:
 * the orders_promo_code trigger decides again, under the code's lock, when the
 * order is made. Undefined too before the migration is applied.
 */
export async function findPromoCode(
  db: Db,
  eventId: string,
  typed: string,
  ownOrderId: string | null = null,
): Promise<UsablePromoCode | undefined> {
  const code = normalisePromoCode(typed);
  if (code === null) return undefined;
  try {
    const [row] = await db.query<UsablePromoCode>(
      `select c.id as "codeId", c.code, c.percent_off as "percentOff", c.amount_off_cents as "amountOffCents",
              c.ticket_type_ids as "ticketTypeIds"
         from private.event_promo_codes c
        where c.event_id = $1 and c.code = $2 and private.promo_code_state(c.id, $3, now()) = 'active'`,
      [eventId, code, ownOrderId],
    );
    return row;
  } catch (err) {
    if (await promoCodesMissing(db, err)) return undefined;
    throw err;
  }
}

/**
 * Whether this client's unpaid card checkouts already hold its share of a
 * limited code: the orders_promo_code trigger's rule, looked at before the
 * checkout's limits are taken, so being told to wait doesn't use them up. Not
 * binding: the trigger decides again, under the code's lock. `ownOrderId`: as
 * findPromoCode. False without a client IP, or for a code with no limit.
 */
export async function clientHoldsItsShare(
  db: Db,
  codeId: string,
  clientKey: string | null,
  ownOrderId: string | null,
): Promise<boolean> {
  if (clientKey === null) return false;
  const [row] = await db.query<{ full: boolean }>(
    `select (select count(*) from public.orders o
              where o.promo_code_id = c.id and o.status = 'pending' and o.total_cents > 0 and o.id is distinct from $3
                and exists (select 1 from private.checkout_attempts a where a.order_id = o.id and a.client_key = $2)
            ) >= least(5, greatest(1, c.max_uses / 2)) as full
       from private.event_promo_codes c
      where c.id = $1 and c.max_uses is not null`,
    [codeId, clientKey, ownOrderId],
  );
  return row?.full === true;
}

/**
 * What a ticket type costs with the code (before the booking fee), or null
 * when the code isn't for it or doesn't make it cheaper. Never a seated one:
 * codes don't work with reserved seating.
 */
export function promoTicketPrice(
  ticketType: Pick<TicketTypeInput, "id" | "priceCents" | "admits" | "seated">,
  promo: PromoDiscount & { ticketTypeIds: string[] | null },
): number | null {
  if (ticketType.seated || (promo.ticketTypeIds !== null && !promo.ticketTypeIds.includes(ticketType.id))) return null;
  return promoPriceCents({ priceCents: ticketType.priceCents, admits: admitsOf(ticketType) }, promo);
}

/**
 * The checkout's lines (priced in full from the database: parseCheckoutLineItems)
 * with the code's prices, each line it makes cheaper carrying a snapshot of
 * the code. Undefined when it makes none cheaper.
 */
export function applyPromoCode(
  event: EventRecord,
  lineItems: OrderLineItem[],
  promo: UsablePromoCode,
): OrderLineItem[] | undefined {
  const types = new Map(event.ticketTypes.map((t) => [t.id, t]));
  let applied = false;
  const lines = lineItems.map((line) => {
    const ticketType = types.get(line.ticketTypeId);
    const price = ticketType ? promoTicketPrice({ ...ticketType, priceCents: line.unitPriceCents }, promo) : null;
    if (price === null) return line;
    applied = true;
    return {
      ...line,
      unitPriceCents: price,
      promo: { codeId: promo.codeId, code: promo.code, fullPriceCents: line.unitPriceCents },
    };
  });
  return applied ? lines : undefined;
}

/** The code an order used, from its priced lines (one per order), or undefined. */
export function promoCodeOf(lineItems: OrderLineItem[]): string | undefined {
  return lineItems.find((line) => line.promo)?.promo?.code;
}

/** Logged once per process while the database lacks the migration. */
let missingWarned = false;

/**
 * True when `err` is an undefined table, column or function error AND the
 * catalogue confirms 20261228000000_promo_codes.sql isn't applied (as
 * payoutsSchemaMissing, ./payout-schema.ts): the app works without it, with
 * no code valid.
 */
export async function promoCodesMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_COLUMN && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(`select to_regclass('private.event_promo_codes') is null as missing`);
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!missingWarned) {
    missingWarned = true;
    console.warn("Promo codes: migration 20261228000000_promo_codes.sql isn't applied; no code works until it is.");
  }
  return true;
}
