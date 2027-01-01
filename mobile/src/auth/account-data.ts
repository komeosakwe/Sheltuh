import { checkoutAttempts } from "~/api/checkout";
import { forgetAlbumFeeds } from "~/fan/album/album-feed";
import { clearSharedPhotos } from "~/fan/album/share-photo";
import { forgetUploadQueues } from "~/fan/album/upload-queue";
import { checkoutDraft } from "~/fan/checkout/checkout-draft";
import { deviceLostBookings, devicePendingPayments } from "~/fan/checkout/pending-device";
import { seatCheckout } from "~/fan/seats/handoff";
import { clearTicketsStore } from "~/fan/tickets/tickets-store";
import { deviceTicketsCache } from "~/fan/tickets/device";
import { deviceRecentSearches } from "~/fan/recent-searches-file";
import type { AccountData } from "./AuthProvider";

/**
 * The signed-in account's own data on this phone beyond the session: Me → Tickets' memory and its encrypted cache
 * (ticket codes), the open checkout attempts' Idempotency-Keys (so the next account never reuses one), the checkout's
 * draft, the orders still being paid (pending-payments.ts), the free
 * bookings whose answer was lost (lost-bookings.ts), its recent searches, the seat picker's hand-off (held seats, how a checkout ended),
 * and its event albums: the photos on screen, the uploads under way (stopped; their shrunk and picked copies deleted)
 * and photos downloaded to share.
 * AuthProvider wipes it with the session whenever the session ends, so it never outlives the account it belongs to.
 */
export function deviceAccountData(): AccountData {
  return {
    async wipe() {
      clearTicketsStore();
      checkoutAttempts.reset();
      checkoutDraft.clear();
      seatCheckout.clearAll();
      forgetUploadQueues();
      forgetAlbumFeeds();
      clearSharedPhotos();
      // Each is tried whatever the others do.
      await Promise.all([deviceTicketsCache().wipe(), devicePendingPayments().wipe(), deviceLostBookings().wipe(), deviceRecentSearches().clear()]);
    },
  };
}
