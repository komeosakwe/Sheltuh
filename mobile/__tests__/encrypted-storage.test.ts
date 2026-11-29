import { webcrypto } from "node:crypto";
import { createEncryptedStorage, type BlobStore, type Cipher, type KeyStore } from "~/auth/encrypted-storage";

/** A copy on a plain ArrayBuffer, as WebCrypto's types want. */
const plain = (bytes: Uint8Array) => new Uint8Array(bytes);

/** Real AES-256-GCM (Node's WebCrypto), in expo-crypto's combined layout: 12-byte nonce, ciphertext, 16-byte tag. */
const subtle = webcrypto.subtle;
const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const fromB64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));
const importKey = (key: string) => subtle.importKey("raw", fromB64(key), "AES-GCM", false, ["encrypt", "decrypt"]);

const nodeCipher: Cipher = {
  async generateKey() {
    return toB64(webcrypto.getRandomValues(new Uint8Array(32)));
  },
  async seal(plaintext, key, additionalData) {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(
      await subtle.encrypt({ name: "AES-GCM", iv, additionalData: plain(additionalData) }, await importKey(key), plain(plaintext)),
    );
    return toB64(new Uint8Array([...iv, ...sealed]));
  },
  async open(sealed, key, additionalData) {
    const bytes = fromB64(sealed);
    const opened = await subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: plain(additionalData) }, await importKey(key), bytes.slice(12));
    return new Uint8Array(opened);
  },
};

function memoryBlobs(): BlobStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    read: async (name) => data.get(name) ?? null,
    write: async (name, value) => void data.set(name, value),
    remove: async (name) => void data.delete(name),
    clear: async () => data.clear(),
  };
}

function memoryKeys(): KeyStore & { value: string | null; sets: number } {
  const store = {
    value: null as string | null,
    sets: 0,
    get: async () => store.value,
    set: async (key: string) => {
      store.sets += 1;
      store.value = key;
    },
    remove: async () => {
      store.value = null;
    },
  };
  return store;
}

const NAME = "sb-project-auth-token";
const SESSION = JSON.stringify({ access_token: "eyJ.access.token", refresh_token: "refresh-secret", user: { email: "door@example.com" } });

function setup() {
  const blobs = memoryBlobs();
  const keys = memoryKeys();
  /** The same stores in a later run of the app (the key is read once per run). */
  const nextRun = () => createEncryptedStorage({ blobs, keys, cipher: nodeCipher });
  return { blobs, keys, nextRun, storage: nextRun() };
}

describe("encrypted session storage", () => {
  it("reads back what it wrote", async () => {
    const { storage } = setup();
    await storage.setItem(NAME, SESSION);
    expect(await storage.getItem(NAME)).toBe(SESSION);
    expect(await storage.getItem("never-written")).toBeNull();
  });

  it("stores only ciphertext, with a fresh nonce each time, and one key", async () => {
    const { storage, blobs, keys } = setup();
    await storage.setItem(NAME, SESSION);
    const first = blobs.data.get(NAME) ?? "";
    expect(first.startsWith("v1.")).toBe(true);
    expect(first).not.toContain("refresh-secret");
    expect(Buffer.from(first.slice(3), "base64").toString("latin1")).not.toContain("refresh-secret");
    await storage.setItem(NAME, SESSION);
    expect(blobs.data.get(NAME)).not.toBe(first);
    expect(keys.sets).toBe(1);
  });

  it("makes one key when two writes come at once", async () => {
    const { storage, keys } = setup();
    await Promise.all([storage.setItem(NAME, SESSION), storage.setItem(`${NAME}-code-verifier`, "verifier")]);
    expect(keys.sets).toBe(1);
    expect(await storage.getItem(`${NAME}-code-verifier`)).toBe("verifier");
  });

  it("reads it back in a later run", async () => {
    const { storage, nextRun } = setup();
    await storage.setItem(NAME, SESSION);
    expect(await nextRun().getItem(NAME)).toBe(SESSION);
  });

  it("drops a value that was changed, moved to another name, or sealed with another key", async () => {
    const { storage, blobs, keys, nextRun } = setup();
    await storage.setItem(NAME, SESSION);
    const sealed = blobs.data.get(NAME) ?? "";

    const bytes = Buffer.from(sealed.slice(3), "base64");
    bytes[20] ^= 1;
    blobs.data.set(NAME, `v1.${bytes.toString("base64")}`);
    expect(await storage.getItem(NAME)).toBeNull();
    expect(blobs.data.has(NAME)).toBe(false);

    blobs.data.set("another-name", sealed);
    expect(await storage.getItem("another-name")).toBeNull();

    // A later run with a different key (say, the keychain was reset but the files came back from somewhere).
    blobs.data.set(NAME, sealed);
    keys.value = await nodeCipher.generateKey();
    expect(await nextRun().getItem(NAME)).toBeNull();
    expect(blobs.data.has(NAME)).toBe(false);
  });

  it("reads nothing when the key is gone, or the value isn't in its format", async () => {
    const { storage, blobs, keys, nextRun } = setup();
    await storage.setItem(NAME, SESSION);
    keys.value = null;
    expect(await nextRun().getItem(NAME)).toBeNull();
    expect(blobs.data.has(NAME)).toBe(false);
    blobs.data.set(NAME, SESSION);
    expect(await storage.getItem(NAME)).toBeNull();
    expect(blobs.data.has(NAME)).toBe(false);
  });

  it("removes one value", async () => {
    const { storage } = setup();
    await storage.setItem(NAME, SESSION);
    await storage.setItem("other", "kept");
    await storage.removeItem(NAME);
    expect(await storage.getItem(NAME)).toBeNull();
    expect(await storage.getItem("other")).toBe("kept");
  });

  it("wipes every value and the key, so nothing written before can be read", async () => {
    const { storage, blobs, keys } = setup();
    await storage.setItem(NAME, SESSION);
    const sealed = blobs.data.get(NAME) ?? "";
    const oldKey = keys.value;
    await storage.wipe();
    expect(blobs.data.size).toBe(0);
    expect(keys.value).toBeNull();
    // Even restored, the old ciphertext is unreadable: the key it needs is gone.
    blobs.data.set(NAME, sealed);
    expect(await storage.getItem(NAME)).toBeNull();
    // The next write makes a new key.
    await storage.setItem(NAME, SESSION);
    expect(keys.value).not.toBeNull();
    expect(keys.value).not.toBe(oldKey);
    expect(await storage.getItem(NAME)).toBe(SESSION);
  });

  it("removes the key before the values, and still removes the values when removing the key fails", async () => {
    const { storage, blobs, keys } = setup();
    await storage.setItem(NAME, SESSION);
    const order: string[] = [];
    const realRemove = keys.remove;
    keys.remove = async () => {
      order.push("key");
      throw new Error("keychain busy");
    };
    const realClear = blobs.clear;
    blobs.clear = async () => {
      order.push("values");
      await realClear();
    };
    await expect(storage.wipe()).rejects.toThrow("keychain busy");
    expect(order).toEqual(["key", "values"]);
    expect(blobs.data.size).toBe(0);
    keys.remove = realRemove;
  });

  it("removes the key even when removing the values fails", async () => {
    const { storage, blobs, keys } = setup();
    await storage.setItem(NAME, SESSION);
    blobs.clear = async () => {
      throw new Error("disk busy");
    };
    await expect(storage.wipe()).rejects.toThrow("disk busy");
    expect(keys.value).toBeNull();
    // The value left behind can't be read: its key is gone.
    expect(await storage.getItem(NAME)).toBeNull();
  });

  it("never lets a write that started before a wipe be read after it", async () => {
    const { storage, blobs, keys } = setup();
    await storage.setItem(NAME, SESSION);
    const later = createEncryptedStorage({ blobs, keys, cipher: nodeCipher });
    // The write's key lookup is slow, and a wipe starts in the middle of it.
    let release: () => void = () => undefined;
    let lookupStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (lookupStarted = resolve));
    const realGet = keys.get;
    const oldKey = keys.value;
    keys.get = () =>
      new Promise<string | null>((resolve) => {
        release = () => resolve(oldKey);
        lookupStarted();
      });
    const writing = later.setItem(NAME, "the old session, written late");
    await started;
    const wiping = later.wipe();
    keys.get = realGet;
    release();
    await writing;
    await wiping;
    expect(keys.value).toBeNull();
    expect(blobs.data.size).toBe(0);
    expect(await later.getItem(NAME)).toBeNull();
    // A write after the wipe is read back, under a new key.
    await later.setItem(NAME, SESSION);
    expect(await later.getItem(NAME)).toBe(SESSION);
  });

  it("makes a write that starts during a wipe wait for it", async () => {
    const { storage, blobs, keys } = setup();
    await storage.setItem(NAME, SESSION);
    let finishClear: () => void = () => undefined;
    let clearStarted: () => void = () => undefined;
    const clearing = new Promise<void>((resolve) => (clearStarted = resolve));
    const realClear = blobs.clear;
    blobs.clear = () =>
      new Promise<void>((resolve) => {
        finishClear = () => void realClear().then(resolve);
        clearStarted();
      });
    const wiping = storage.wipe();
    await clearing;
    // The wipe is deleting the values when the write starts: the write lands after, not before, the delete.
    const writing = storage.setItem(NAME, "new session");
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishClear();
    await wiping;
    await writing;
    expect(keys.value).not.toBeNull();
    expect(await storage.getItem(NAME)).toBe("new session");
  });

  it("never keeps a key a wipe deleted, when a read was looking it up at the time", async () => {
    const { storage, blobs, keys, nextRun } = setup();
    await storage.setItem(NAME, SESSION);
    const sealed = blobs.data.get(NAME) ?? "";
    const later = nextRun();
    // The read's key lookup is slow, and a wipe lands in the middle of it.
    let release: () => void = () => undefined;
    let lookupStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (lookupStarted = resolve));
    const realGet = keys.get;
    const oldKey = keys.value;
    keys.get = () =>
      new Promise<string | null>((resolve) => {
        release = () => resolve(oldKey);
        lookupStarted();
      });
    const reading = later.getItem(NAME);
    await started;
    await later.wipe();
    release();
    expect(await reading).toBeNull();
    keys.get = realGet;
    // The old ciphertext, restored, stays unreadable: the old key wasn't cached.
    blobs.data.set(NAME, sealed);
    expect(await later.getItem(NAME)).toBeNull();
  });
});
