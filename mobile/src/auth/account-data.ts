import { checkoutAttempts } from "~/api/checkout";
import { clearTicketsStore } from "~/fan/tickets/tickets-store";
import { deviceTicketsCache } from "~/fan/tickets/device";
import type { AccountData } from "./AuthProvider";

/**
 * The signed-in account's own data on this phone beyond the session: Me → Tickets' memory and its encrypted cache
 * (ticket codes), and the open checkout attempts' Idempotency-Keys (so the next account never reuses one).
 * AuthProvider wipes it with the session whenever the session ends, so it never outlives the account it belongs to.
 */
export function deviceAccountData(): AccountData {
  return {
    async wipe() {
      clearTicketsStore();
      checkoutAttempts.reset();
      await deviceTicketsCache().wipe();
    },
  };
}
