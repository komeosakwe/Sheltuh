/**
 * Supabase's session storage on the phone (mobile/README.md, "Accepted risks"). A session is several kilobytes, more
 * than the keychain item limit, so the session itself is a file and only its key is in the keychain:
 *
 * - one random AES-256 key per install, in SecureStore with AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY (never in a
 *   backup, never on another phone);
 * - each stored value is AES-GCM encrypted with a fresh nonce, with its storage name as additional data, so a
 *   value can't be moved to another name, and any change to it fails to decrypt;
 * - a value that won't decrypt (a different key, a damaged file) is deleted and read as signed out;
 * - `wipe` (sign-out) deletes the key first (so every value is unreadable even if deleting the files fails),
 *   then every value;
 * - every operation (read, write, remove, wipe) runs in turn, in the order it was called, so none interleaves
 *   with another: a wipe sees every earlier write land and none after it, and a read never acts on a value or a
 *   key that changed under it.
 *
 * The pieces are injected so the logic is tested with real AES-GCM (Node's WebCrypto) and in-memory stores;
 * src/auth/device-storage.ts binds them to expo-crypto, expo-secure-store and expo-file-system.
 */

/** Where the ciphertext lives (files in the app's sandbox on a phone). */
export interface BlobStore {
  read(name: string): Promise<string | null>;
  write(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
  /** Removes every value this store holds. */
  clear(): Promise<void>;
}

/** Where the key lives (the keychain on a phone). */
export interface KeyStore {
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
  remove(): Promise<void>;
}

/** AES-GCM with a base64 key; `seal` returns one base64 string holding the nonce, the ciphertext and the tag. */
export interface Cipher {
  generateKey(): Promise<string>;
  seal(plaintext: Uint8Array, key: string, additionalData: Uint8Array): Promise<string>;
  /** Rejects when the key, the additional data or the sealed value doesn't match. */
  open(sealed: string, key: string, additionalData: Uint8Array): Promise<Uint8Array>;
}

/** The shape Supabase's `auth.storage` takes. */
export interface SessionStorage {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
  removeItem(name: string): Promise<void>;
}

export interface EncryptedStorage extends SessionStorage {
  /** Deletes every stored value and the key: nothing stored before can be read again. */
  wipe(): Promise<void>;
}

/** Marks the format, so a later change can read (or drop) what an older build wrote. */
const FORMAT = "v1.";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function createEncryptedStorage({ blobs, keys, cipher }: { blobs: BlobStore; keys: KeyStore; cipher: Cipher }): EncryptedStorage {
  // The operations still to run, one after another in the order called.
  let tail: Promise<unknown> = Promise.resolve();
  function inTurn<T>(operation: () => Promise<T>): Promise<T> {
    const run = tail.then(operation);
    // The next operation runs whatever this one did; this one's failure is its own caller's.
    tail = run.catch(() => undefined);
    return run;
  }

  // The key, once read or made, for the rest of the run (Supabase reads the session for every request). Only
  // `wipe` forgets it. Operations run in turn, so two first writes can't each make a key.
  let cachedKey: string | null = null;

  async function existingKey(): Promise<string | null> {
    cachedKey ??= await keys.get();
    return cachedKey;
  }

  async function keyForWriting(): Promise<string> {
    const stored = await existingKey();
    if (stored) return stored;
    const created = await cipher.generateKey();
    await keys.set(created);
    cachedKey = created;
    return created;
  }

  /** Deletes the key, then every value; throws the first failure after trying both. */
  async function wipeNow(): Promise<void> {
    cachedKey = null;
    const failures: unknown[] = [];
    // The key first: once it's gone nothing stored can be read, even if deleting the files fails.
    try {
      await keys.remove();
    } catch (error) {
      failures.push(error);
    }
    try {
      await blobs.clear();
    } catch (error) {
      failures.push(error);
    }
    if (failures.length > 0) throw failures[0];
  }

  async function read(name: string): Promise<string | null> {
    const stored = await blobs.read(name);
    if (stored === null) return null;
    const key = await existingKey();
    if (!stored.startsWith(FORMAT) || !key) {
      await blobs.remove(name);
      return null;
    }
    try {
      const plaintext = await cipher.open(stored.slice(FORMAT.length), key, encoder.encode(name));
      return decoder.decode(plaintext);
    } catch {
      // Another key or a damaged value: unreadable for good, so it's dropped and the person signs in again.
      await blobs.remove(name);
      return null;
    }
  }

  async function write(name: string, value: string): Promise<void> {
    const key = await keyForWriting();
    const sealed = await cipher.seal(encoder.encode(value), key, encoder.encode(name));
    await blobs.write(name, FORMAT + sealed);
  }

  return {
    getItem: (name) => inTurn(() => read(name)),
    setItem: (name, value) => inTurn(() => write(name, value)),
    removeItem: (name) => inTurn(() => blobs.remove(name)),
    wipe: () => inTurn(wipeNow),
  };
}
