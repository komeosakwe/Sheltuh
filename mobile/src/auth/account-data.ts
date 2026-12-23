import { checkoutAttempts } from "~/api/checkout";
import { checkoutDraft } from "~/fan/checkout/checkout-draft";
import { devicePendingPayments } from "~/fan/checkout/pending-device";
import { seatCheckout } from "~/fan/seats/handoff";
import { clearTicketsStore } from "~/fan/tickets/tickets-store";
import { deviceTicketsCache } from "~/fan/tickets/device";
import type { AccountData } from "./AuthProvider";

/**
 * The signed-in account's own data on this phone beyond the session: Me → Tickets' memory and its encrypted cache
 * (ticket codes), the open checkout attempts' Idempotency-Keys (so the next account never reuses one), the checkout's
 * draft, the orders still being paid (pending-payments.ts) and the seat picker's hand-off (held seats, how a checkout ended).
 * AuthProvider wipes it with the session whenever the session ends, so it never outlives the account it belongs to.
 */
export function deviceAccountData(): AccountData {
  return {
    async wipe() {
      clearTicketsStore();
      checkoutAttempts.reset();
      checkoutDraft.clear();
      seatCheckout.clearAll();
      // Both are tried whatever the other does.
      await Promise.all([deviceTicketsCache().wipe(), devicePendingPayments().wipe()]);
    },
  };
}
