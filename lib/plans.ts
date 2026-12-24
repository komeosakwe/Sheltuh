import { formatAud } from "./format";

/**
 * The host plans shown on /pricing. Only Free exists today: Pro and Enterprise are announced there as not available
 * yet, and nothing in the app reads a host's plan. The ticket fee isn't here: it's lib/fees.ts, the same on every plan.
 */

/** The public page of the host plans. */
export const PRICING_HREF = "/pricing";

/** Pro's planned monthly price, in integer cents: the one place to change it. */
export const PRO_PRICE_CENTS = 1900;

/** "A$19 a month". */
export function monthlyPrice(cents: number): string {
  return `${formatAud(cents)} a month`;
}
