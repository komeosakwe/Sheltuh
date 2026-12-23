import { aesGcm, folderBlobs, keychainItem } from "~/auth/device-storage";
import { createEncryptedStorage, type EncryptedStorage } from "~/auth/encrypted-storage";
import { createLostBookings, type LostBookings } from "./lost-bookings";
import { createPendingPayments, type PendingPayments } from "./pending-payments";

/** Its own key in the keychain (never the session's or the tickets'). */
const KEY_NAME = "sheltuh.checkout-key.v1";

let storage: EncryptedStorage | undefined;
let payments: PendingPayments | undefined;
let bookings: LostBookings | undefined;

/** One for both, so their reads and writes (and the key's making) run in turn: AES-256-GCM, folder "checkout". */
function checkoutStorage(): EncryptedStorage {
  storage ??= createEncryptedStorage({ blobs: folderBlobs("checkout"), keys: keychainItem(KEY_NAME), cipher: aesGcm });
  return storage;
}

/** The phone's unsettled orders (one per app run). */
export function devicePendingPayments(): PendingPayments {
  payments ??= createPendingPayments(checkoutStorage());
  return payments;
}

/** The phone's free bookings whose answer was lost (one per app run). */
export function deviceLostBookings(): LostBookings {
  bookings ??= createLostBookings(checkoutStorage());
  return bookings;
}
