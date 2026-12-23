import { aesGcm, folderBlobs, keychainItem } from "~/auth/device-storage";
import { createEncryptedStorage } from "~/auth/encrypted-storage";
import { createPendingPayments, type PendingPayments } from "./pending-payments";

/** Its own key in the keychain (never the session's or the tickets'). */
const KEY_NAME = "sheltuh.checkout-key.v1";

let payments: PendingPayments | undefined;

/** The phone's unsettled orders (one per app run): AES-256-GCM, with their own keychain key and folder ("checkout"). */
export function devicePendingPayments(): PendingPayments {
  payments ??= createPendingPayments(createEncryptedStorage({ blobs: folderBlobs("checkout"), keys: keychainItem(KEY_NAME), cipher: aesGcm }));
  return payments;
}
