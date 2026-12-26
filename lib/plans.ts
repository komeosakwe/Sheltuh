import { formatAud } from "./format";

/**
 * The host plans shown on /pricing. Pro and Enterprise are announced there as not available yet: Pro's reports exist
 * behind the plan check (lib/server/host-plan.ts; docs/architecture.md, "Pro plan"), but it isn't on sale until
 * PRO_BILLING is on. The ticket fee isn't here: it's lib/fees.ts, the same on every plan.
 */

/** The public page of the host plans. */
export const PRICING_HREF = "/pricing";

/**
 * Pro's monthly price, in integer cents: the one place to change it. The Stripe price Pro is sold at has to be the same
 * (checked before every checkout, lib/server/pro-billing.ts), so nobody is charged anything but what's shown.
 */
export const PRO_PRICE_CENTS = 3500;

/** How long a host keeps Pro after a payment fails, in days. */
export const PRO_GRACE_DAYS = 14;

/** "A$35 a month". */
export function monthlyPrice(cents: number): string {
  return `${formatAud(cents)} a month`;
}
