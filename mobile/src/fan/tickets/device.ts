import { aesGcm, folderBlobs, keychainItem } from "~/auth/device-storage";
import { createEncryptedStorage } from "~/auth/encrypted-storage";
import { createTicketsCache, type TicketsCache } from "./tickets-cache";

/** The Tickets cache's own key in the keychain (never the session's). */
const KEY_NAME = "sheltuh.tickets-key.v1";

let cache: TicketsCache | undefined;

/**
 * The phone's Tickets cache (one per app run): AES-256-GCM through expo-crypto, its own keychain key
 * (AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY) and its own folder ("tickets"), so its wipe touches nothing else.
 */
export function deviceTicketsCache(): TicketsCache {
  cache ??= createTicketsCache(createEncryptedStorage({ blobs: folderBlobs("tickets"), keys: keychainItem(KEY_NAME), cipher: aesGcm }));
  return cache;
}
