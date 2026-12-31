import { MIN_PAID_TICKET_CENTS } from "./fees";

/**
 * Promo codes (docs/architecture.md, "Promo codes"): a code's text and what
 * it does to a ticket's price. The one place for both: the server prices
 * orders with it, and the host's form previews with it. No React, Next or
 * server imports.
 */

export const PROMO_CODE_MIN_LENGTH = 3;
export const PROMO_CODE_MAX_LENGTH = 20;

/** Most a code can take off one ticket, in cents (event_promo_codes.amount_off_cents). */
export const MAX_PROMO_AMOUNT_OFF_CENTS = 1_000_000;
/** Most orders a code's limit can allow (event_promo_codes.max_uses). */
export const MAX_PROMO_CODE_USES = 100_000;

/**
 * The one answer for a code that can't be used, whatever the reason (no such
 * code, off, ended, used up, or not for the tickets chosen): saying which
 * would tell a guesser that a code exists.
 */
export const PROMO_CODE_INVALID = "This code isn't valid. It may have ended or been used up.";

/** As typed: ASCII only, checked before upper-casing (which turns some other letters into A to Z). */
const TYPED_CODE = /^[A-Za-z0-9]{3,20}$/;

/** A typed code as it's stored and compared (trimmed, upper case), or null if it can't be one. */
export function normalisePromoCode(typed: string): string | null {
  const trimmed = typed.trim();
  return TYPED_CODE.test(trimmed) ? trimmed.toUpperCase() : null;
}

/** A code's discount, off each ticket (each group, for a group ticket): exactly one is set. */
export interface PromoDiscount {
  percentOff: number | null;
  amountOffCents: number | null;
}

/**
 * What one ticket costs with the code, before the booking fee, or null when
 * the code doesn't make it cheaper (it then isn't covered).
 * - Only 100% off makes a ticket free. A group ticket (`admits` above 1) can't
 *   be free, so 100% off doesn't cover it.
 * - Anything else stops at A$1.00, the least a paid ticket can cost
 *   (lib/fees.ts), a dollar amount above the ticket's price included.
 * - A percentage is worked out as a discount rounded half up to the cent.
 */
export function promoPriceCents(
  ticket: { priceCents: number; admits?: number },
  discount: PromoDiscount,
): number | null {
  const full = ticket.priceCents;
  if (full <= 0) return null;
  if (discount.percentOff === 100) return (ticket.admits ?? 1) > 1 ? null : 0;
  const off =
    discount.percentOff !== null ? Math.round((full * discount.percentOff) / 100) : (discount.amountOffCents ?? 0);
  if (off <= 0) return null;
  const price = Math.max(MIN_PAID_TICKET_CENTS, full - off);
  return price < full ? price : null;
}
