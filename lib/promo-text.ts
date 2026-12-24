/**
 * What the promo code box says (docs/architecture.md, "Promo codes"), for the web's ticket panel
 * (components/checkout/usePromoCode.ts) and the app's (mobile/src/fan/checkout/usePromoCode.ts). No React, Next or
 * server imports.
 */
import { promoDiscountCents, promoFreesOnlySome } from "./promo-basket";
import type { Quantities } from "./ticket-limits";
import type { TicketType } from "./types";

/** What the box says when a code can't be used, or couldn't be checked. */
export const PROMO_TEXT = {
  empty: "Enter a code.",
  invalid: "This code isn’t valid. It may have ended or been used up.",
  tooMany: "Too many tries. Wait a few minutes, then try again.",
  failed: "Couldn’t check the code. Try again.",
  notApplied: "Press Apply to use this code, or clear it.",
  removed: "This code can’t be used any more, so it’s been removed. Check the new total, then try again.",
  freeOnTheirOwn: "This code makes some of these tickets free. Book the free tickets on their own.",
  /** After the server's own words, when the checkout can't take the code just now. */
  goWithout: "Or remove the code to book at full price.",
} as const;

/** "EARLY20 doesn’t cover the tickets you’ve chosen.": the code is fine, but takes nothing off this basket. */
export const promoNotCovered = (code: string) => `${code} doesn’t cover the tickets you’ve chosen.`;

/** What the code in use can't do for this selection, in words; null when nothing's wrong or nothing's chosen. */
export function promoNote(code: string, fullPrice: TicketType[], withPromo: TicketType[], quantities: Quantities): string | null {
  if (!withPromo.some((ticket) => (quantities[ticket.id] ?? 0) > 0)) return null;
  if (promoDiscountCents(fullPrice, withPromo, quantities) <= 0) return promoNotCovered(code);
  return promoFreesOnlySome(fullPrice, withPromo, quantities) ? PROMO_TEXT.freeOnTheirOwn : null;
}
