import { AESEncryptionKey, AESKeySize, AESSealedData, aesDecryptAsync, aesEncryptAsync } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { createEncryptedStorage, type BlobStore, type Cipher, type EncryptedStorage, type KeyStore } from "./encrypted-storage";

/** The keychain item holding the session key. */
const KEY_NAME = "sheltuh.session-key.v1";

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** A keychain item holding one key: never in a backup, never on another phone. Also the Offline door's key. */
export function keychainItem(name: string): KeyStore {
  return {
    get: () => SecureStore.getItemAsync(name, SECURE_OPTIONS),
    set: (key) => SecureStore.setItemAsync(name, key, SECURE_OPTIONS),
    async remove() {
      // No keychain here (the web preview, `expo start --web`): nothing can be in one, as `set` fails too, so there's
      // nothing to delete. On a phone a failed delete is a failed wipe (CleanupFailedError, "Restart the app").
      if (!(await SecureStore.isAvailableAsync())) return;
      await SecureStore.deleteItemAsync(name, SECURE_OPTIONS);
    },
  };
}

const keychain: KeyStore = keychainItem(KEY_NAME);

/** AES-256-GCM through expo-crypto (also the Offline door's rows, src/door/offline/device.ts). */
export const aesGcm: Cipher = {
  async generateKey() {
    const key = await AESEncryptionKey.generate(AESKeySize.AES256);
    return key.encoded("base64");
  },
  async seal(plaintext, key, additionalData) {
    const sealed = await aesEncryptAsync(plaintext, await AESEncryptionKey.import(key, "base64"), { additionalData });
    return sealed.combined("base64");
  },
  async open(sealed, key, additionalData) {
    return aesDecryptAsync(AESSealedData.fromCombined(sealed), await AESEncryptionKey.import(key, "base64"), {
      output: "bytes",
      additionalData,
    });
  },
};

/** The session's own folder in the app's sandbox, so sign-out can clear exactly it. */
function sessionDirectory(): Directory {
  return new Directory(Paths.document, "session");
}

/** A storage name ("sb-<ref>-auth-token") as a file name: letters, digits, dot, dash and underscore only. */
function fileFor(name: string): File {
  return new File(sessionDirectory(), `${name.replace(/[^A-Za-z0-9._-]/g, "_")}.enc`);
}

const files: BlobStore = {
  async read(name) {
    const file = fileFor(name);
    return file.exists ? file.text() : null;
  },
  async write(name, value) {
    const dir = sessionDirectory();
    if (!dir.exists) dir.create({ intermediates: true });
    await fileFor(name).write(value);
  },
  async remove(name) {
    const file = fileFor(name);
    if (file.exists) file.delete();
  },
  async clear() {
    const dir = sessionDirectory();
    if (dir.exists) dir.delete();
  },
};

let storage: EncryptedStorage | undefined;

/** The phone's encrypted session storage (one per app run). */
export function deviceSessionStorage(): EncryptedStorage {
  storage ??= createEncryptedStorage({ blobs: files, keys: keychain, cipher: aesGcm });
  return storage;
}
