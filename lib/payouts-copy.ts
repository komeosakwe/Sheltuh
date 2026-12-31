/**
 * The payout timing with delayed payouts on (DELAYED_PAYOUTS=1): the
 * dashboard's Payouts tab (components/dashboard/PayoutsEarnings.tsx) and the
 * A5 "After your event" email (lib/server/onboarding-email.ts) say it in the
 * same words. A plain module so both a client component and server code can
 * import it.
 */
export const DELAYED_PAYOUTS_COPY =
  "We send your share about 2 days after your event ends. Stripe then pays your bank, usually in 1–3 business days.";

/** Payouts and the yearly statement CSV: a partly refunded order's share is shown whole there, unlike the event reports. */
export const PARTIAL_REFUNDS_COPY = "Partial refunds aren’t taken off these amounts.";
