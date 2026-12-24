import type { TicketTypeInput } from "@/lib/api/types";
import { normalisePromoCode, PROMO_CODE_INVALID, promoPriceCents, type PromoDiscount } from "@/lib/promo-codes";
import { admitsOf } from "@/lib/ticket-groups";
import { type KeyedLimit, rateLimitSecret, takeClientLimit } from "./client-limits";
import { PG_UNDEFINED_COLUMN, PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";
import { HttpError, tooManyRequests, windowSeconds } from "./http";
import type { EventRecord, OrderLineItem } from "./types";
import { fail } from "./validation";

/**
 * Promo codes on the buyer's side (docs/architecture.md, "Promo codes"): the
 * checkout's (./handlers/orders.ts) and the lookup's (./handlers/promo-codes.ts)
 * shared parts. The price maths is lib/promo-codes.ts. A code is never logged.
 */

/**
 * Tries of a code per client (its keyed IP address), lookups and checkouts
 * together, right or wrong alike: what bounds guessing. Fails open, logged,
 * without a client IP or the secret, as the checkout's other limits.
 */
export const PROMO_CODE_LIMIT = { bucket: "promo_codes", hits: 60, window: "10 minutes" } as const satisfies KeyedLimit;

const TOO_MANY_TRIES = "Too many tries. Wait a few minutes, then try again.";

/** One try of a code: 429 `client_rate_limited` over PROMO_CODE_LIMIT. */
export async function takePromoCodeTry(req: Request, deps: Deps): Promise<void> {
  const secret = rateLimitSecret(deps, "the promo code limit was skipped");
  if (await takeClientLimit(req, deps, secret, PROMO_CODE_LIMIT, "A promo code")) return;
  throw tooManyRequests(TOO_MANY_TRIES, windowSeconds(PROMO_CODE_LIMIT.window), undefined, { code: "client_rate_limited" });
}

/** The one answer for every code that can't be used, so it never says whether a code exists. */
export function promoCodeInvalid(): HttpError {
  return new HttpError(409, PROMO_CODE_INVALID, { promoCode: PROMO_CODE_INVALID }, { code: "promo_code_invalid" });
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
